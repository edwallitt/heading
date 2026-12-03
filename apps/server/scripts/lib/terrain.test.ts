import { describe, expect, it } from "vitest";
import { despike, fromPixel, terrariumMetres, tilesFor, toPixel } from "./terrain.js";

describe("despike", () => {
  it("clamps an isolated spike to its highest neighbour", () => {
    const grid = Float32Array.from([0, 0, 0, 0, 4000, 0, 0, 10, 0]);
    despike(grid, 3);
    expect(grid[4]).toBe(10);
  });

  it("keeps a genuine peak flanked by high ground", () => {
    const grid = Float32Array.from([2000, 2500, 2000, 2400, 3200, 2300, 2000, 2200, 2000]);
    despike(grid, 3);
    expect(grid[4]).toBe(3200);
  });
});

describe("terrariumMetres", () => {
  it("decodes the terrarium encoding", () => {
    expect(terrariumMetres(128, 0, 0)).toBe(0); // sea level
    expect(terrariumMetres(128, 100, 128)).toBe(100.5);
    expect(terrariumMetres(127, 0, 0)).toBe(-256); // bathymetry
  });
});

describe("toPixel / fromPixel", () => {
  it("round-trips a point to its pixel centre", () => {
    for (const p of [{ lat: 47.26, lon: 11.34 }, { lat: -33.9, lon: 18.6 }, { lat: 0, lon: -179.9 }]) {
      const { px, py } = toPixel(p, 7);
      const back = fromPixel(Math.floor(px), Math.floor(py), 7);
      // Within one z7 pixel (~0.0055° of longitude).
      expect(Math.abs(back.lat - p.lat)).toBeLessThan(0.01);
      expect(Math.abs(back.lon - p.lon)).toBeLessThan(0.01);
    }
  });

  it("puts (0,0) at the centre of the world", () => {
    expect(toPixel({ lat: 0, lon: 0 }, 1)).toEqual({ px: 256, py: 256 });
  });
});

describe("tilesFor", () => {
  it("covers a small circle with its own tile", () => {
    // Mid-tile 68/44 (11.25–14.06°E, ~47.0–48.9°N); a point near an edge spills over.
    expect(tilesFor([{ lat: 48.0, lon: 12.6 }], 5)).toEqual(["68/44"]);
    // Innsbruck at 15 NM straddles a tile corner: all four neighbours.
    expect(tilesFor([{ lat: 47.26, lon: 11.34 }], 15)).toEqual(["67/44", "67/45", "68/44", "68/45"]);
  });

  it("wraps across the antimeridian", () => {
    const tiles = tilesFor([{ lat: -17, lon: 179.95 }], 15);
    expect(tiles).toContain("0/70");
    expect(tiles).toContain("127/70");
  });
});
