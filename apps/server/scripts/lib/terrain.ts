import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { boundingBox, greatCircleNm } from "../../src/lib/geo.js";
import type { LatLon } from "../../src/types.js";
import { decodePng } from "./png.js";

/**
 * Build-time terrain relief from the public AWS Terrain Tiles (Tilezen
 * "terrarium" encoding: keyless, global open data). Used only by
 * build-airports.ts to bake `relief_ft` and the "mountain" tag — never at
 * runtime.
 *
 * Tiles are cached under the raw-input directory (gitignored, like the CSVs)
 * and fetched once; a re-bake with the cache present makes no network calls.
 */

/** Zoom 7: ~1.2 km pixels at the equator, ~0.9 km at 45° — fine for peaks within 15 NM. */
export const TERRAIN_ZOOM = 7;
const TILE_PX = 256;
const MAX_LAT = 85.0511; // Web Mercator limit
const TILE_URL = (z: number, x: number, y: number): string =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const M_TO_FT = 3.28084;

/** Terrarium RGB → metres above sea level (negative = bathymetry). */
export function terrariumMetres(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/** Global Web Mercator pixel coordinates (fractional) of a point at zoom `z`. */
export function toPixel(p: LatLon, z: number): { px: number; py: number } {
  const size = TILE_PX * 2 ** z;
  const lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, p.lat));
  const rad = (lat * Math.PI) / 180;
  return {
    px: ((p.lon + 180) / 360) * size,
    py: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size,
  };
}

/** Lat/lon of a global pixel's centre at zoom `z` (inverse of {@link toPixel}). */
export function fromPixel(px: number, py: number, z: number): LatLon {
  const size = TILE_PX * 2 ** z;
  const lon = ((px + 0.5) / size) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * (py + 0.5)) / size;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lon };
}

/** Wrap a global pixel x into [0, size) — the antimeridian is just a seam. */
const wrapX = (px: number, size: number): number => ((px % size) + size) % size;

/**
 * Inclusive global pixel ranges covering a `radiusNm` circle. x may run
 * outside [0, size) across the antimeridian; callers wrap it.
 */
function pixelWindow(center: LatLon, radiusNm: number, z: number) {
  const box = boundingBox(center, radiusNm);
  const top = toPixel({ lat: box.maxLat, lon: 0 }, z).py;
  const bottom = toPixel({ lat: box.minLat, lon: 0 }, z).py;
  const c = toPixel(center, z);
  // Half-width in pixels from the box's longitude span (handles wrap boxes).
  const lonSpan = box.lonWraps
    ? box.maxLon + 360 - box.minLon
    : box.maxLon - box.minLon;
  const half = ((lonSpan / 2 / 360) * TILE_PX * 2 ** z);
  return {
    x0: Math.floor(c.px - half),
    x1: Math.floor(c.px + half),
    y0: Math.max(0, Math.floor(top)),
    y1: Math.min(TILE_PX * 2 ** z - 1, Math.floor(bottom)),
  };
}

/** Every tile ("x/y") intersecting the `radiusNm` circles around `points`. */
export function tilesFor(points: readonly LatLon[], radiusNm: number, z = TERRAIN_ZOOM): string[] {
  const n = 2 ** z;
  const out = new Set<string>();
  for (const p of points) {
    const w = pixelWindow(p, radiusNm, z);
    for (let tx = Math.floor(w.x0 / TILE_PX); tx <= Math.floor(w.x1 / TILE_PX); tx++) {
      for (let ty = Math.floor(w.y0 / TILE_PX); ty <= Math.floor(w.y1 / TILE_PX); ty++) {
        out.add(`${((tx % n) + n) % n}/${ty}`);
      }
    }
  }
  return [...out].sort();
}

/** Download any of `tiles` missing from `cacheDir`, a few at a time. */
export async function fetchTiles(
  tiles: readonly string[],
  cacheDir: string,
  z = TERRAIN_ZOOM,
  concurrency = 12,
): Promise<number> {
  const missing = tiles.filter((t) => !existsSync(tilePath(cacheDir, z, t)));
  let done = 0;
  const queue = [...missing];
  const worker = async (): Promise<void> => {
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) {
      const [x, y] = t.split("/").map(Number) as [number, number];
      const res = await fetch(TILE_URL(z, x, y));
      if (!res.ok) throw new Error(`terrain tile ${z}/${t}: HTTP ${res.status}`);
      const path = tilePath(cacheDir, z, t);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, new Uint8Array(await res.arrayBuffer()));
      if (++done % 200 === 0) console.log(`[terrain] ${done}/${missing.length} tiles`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return missing.length;
}

const tilePath = (dir: string, z: number, t: string): string => `${dir}${z}/${t}.png`;

/**
 * Reads elevations from cached tiles, keeping a bounded LRU of decoded tiles
 * (each 256 KB as Float32). Visit points in spatial order for good hit rates.
 */
export class TerrainSampler {
  private readonly cache = new Map<string, Float32Array>();

  constructor(
    private readonly cacheDir: string,
    private readonly z = TERRAIN_ZOOM,
    private readonly maxTiles = 400,
  ) {}

  /** Elevation (m) at a global pixel; x is wrapped. */
  pixelMetres(px: number, py: number): number {
    const size = TILE_PX * 2 ** this.z;
    const x = wrapX(px, size);
    const tile = this.tile(`${Math.floor(x / TILE_PX)}/${Math.floor(py / TILE_PX)}`);
    return tile[(py % TILE_PX) * TILE_PX + (x % TILE_PX)]!;
  }

  /** Terrain elevation (ft) of the single pixel containing `p`. */
  pointElevationFt(p: LatLon): number {
    const { px, py } = toPixel(p, this.z);
    return this.pixelMetres(Math.floor(px), Math.floor(py)) * M_TO_FT;
  }

  /** Highest terrain (ft) within `radiusNm` of `center`, scanning every pixel in the circle. */
  maxElevationFt(center: LatLon, radiusNm: number): number {
    const w = pixelWindow(center, radiusNm, this.z);
    let max = -Infinity;
    for (let py = w.y0; py <= w.y1; py++) {
      for (let px = w.x0; px <= w.x1; px++) {
        if (greatCircleNm(center, fromPixel(px, py, this.z)) > radiusNm) continue;
        const m = this.pixelMetres(px, py);
        if (m > max) max = m;
      }
    }
    return max * M_TO_FT;
  }

  private tile(key: string): Float32Array {
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key); // refresh LRU position
      this.cache.set(key, hit);
      return hit;
    }
    const png = decodePng(readFileSync(tilePath(this.cacheDir, this.z, key)));
    const elev = new Float32Array(TILE_PX * TILE_PX);
    for (let i = 0; i < elev.length; i++) {
      const o = i * png.channels;
      elev[i] = terrariumMetres(png.data[o]!, png.data[o + 1]!, png.data[o + 2]!);
    }
    despike(elev, TILE_PX);
    this.cache.set(key, elev);
    if (this.cache.size > this.maxTiles) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    return elev;
  }
}

/**
 * The tiles carry rare single-pixel artefacts (a 4,000 m spike in the sea off
 * Roxas, Philippines) that would read as a mountain beside any field within
 * range. Clamp any interior pixel standing more than `thresholdM` above its
 * highest 8-neighbour down to that neighbour. At ~1 km pixels, real terrain
 * never rises 1,000 m above every neighbour — even Himalayan summits are
 * flanked by high pixels. Tile-edge pixels are left as-is. Mutates in place.
 */
export function despike(elev: Float32Array, size: number, thresholdM = 1000): void {
  const src = Float32Array.from(elev); // compare against the originals, not clamped values
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      let maxN = -Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          maxN = Math.max(maxN, src[(y + dy) * size + x + dx]!);
        }
      }
      const i = y * size + x;
      if (src[i]! - maxN > thresholdM) elev[i] = maxN;
    }
  }
}

/** Spatial sort key so consecutive airports share decoded tiles. */
export function tileSortKey(p: LatLon, z = TERRAIN_ZOOM): string {
  const { px, py } = toPixel(p, z);
  const tx = Math.floor(px / TILE_PX);
  const ty = Math.floor(py / TILE_PX);
  return `${String(tx).padStart(4, "0")}/${String(ty).padStart(4, "0")}`;
}
