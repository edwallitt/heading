import { readFileSync } from "node:fs";
import { greatCircleNm } from "../../src/lib/geo.js";
import { headerIndex, parseCsv } from "./csv.js";

/**
 * Magnetic variation per airport, borrowed from the nearest navaid that
 * publishes one (OurAirports navaids.csv `magnetic_variation_deg`, east
 * positive). Navaids are dense wherever people fly, and the values are a few
 * years stale at worst (±1–2°) — plenty for picking a hemispheric cruise level,
 * and no geomagnetic-model dependency.
 */

/** Beyond this, the nearest navaid's variation is no longer a fair proxy. */
const MAX_DISTANCE_NM = 400;
/** Latitude window for the candidate scan (1° ≈ 60 NM, so it covers MAX_DISTANCE_NM). */
const LAT_WINDOW_DEG = MAX_DISTANCE_NM / 60;

interface VarPoint {
  lat: number;
  lon: number;
  varDeg: number;
}

/** Load the navaids that carry a variation, sorted by latitude for the scan. */
export function loadVariationPoints(navaidsCsvPath: string): VarPoint[] {
  const rows = parseCsv(readFileSync(navaidsCsvPath, "utf8"));
  const header = rows.shift();
  if (!header) return [];
  const col = headerIndex(header);
  const get = (row: string[], name: string): string => row[col.get(name) ?? -1] ?? "";
  const points: VarPoint[] = [];
  for (const row of rows) {
    const raw = get(row, "magnetic_variation_deg").trim();
    if (raw === "") continue;
    const lat = Number(get(row, "latitude_deg"));
    const lon = Number(get(row, "longitude_deg"));
    const varDeg = Number(raw);
    if (![lat, lon, varDeg].every(Number.isFinite)) continue;
    points.push({ lat, lon, varDeg });
  }
  return points.sort((a, b) => a.lat - b.lat);
}

/** First index whose latitude is ≥ `lat` (binary search over the sorted list). */
function lowerBound(points: VarPoint[], lat: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.lat < lat) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Variation (degrees, east positive, one decimal) at a point: the nearest
 * navaid's within MAX_DISTANCE_NM, or null when none is that close.
 */
export function variationAt(
  points: VarPoint[],
  p: { lat: number; lon: number },
): number | null {
  let best: VarPoint | null = null;
  let bestNm = MAX_DISTANCE_NM;
  for (let i = lowerBound(points, p.lat - LAT_WINDOW_DEG); i < points.length; i++) {
    const n = points[i]!;
    if (n.lat > p.lat + LAT_WINDOW_DEG) break;
    const d = greatCircleNm(p, n);
    if (d <= bestNm) {
      best = n;
      bestNm = d;
    }
  }
  return best ? Math.round(best.varDeg * 10) / 10 : null;
}
