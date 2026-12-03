import { describe, expect, it } from "vitest";
import { getAircraft } from "../data/aircraft.js";
import type { Airport, Region } from "../types.js";
import { cruiseLevelFor, magneticTrackDeg, snapCruiseFt } from "./cruiseLevel.js";
import { greatCircleNm } from "./geo.js";

const apt = (
  ident: string,
  lat: number,
  lon: number,
  extra: { elev_ft?: number; mag_var_deg?: number; region?: Region } = {},
): Airport => ({
  ident,
  name: ident,
  type: "medium_airport",
  iso_country: "XX",
  region: extra.region ?? "north_america",
  lat,
  lon,
  elev_ft: extra.elev_ft ?? 0,
  longest_rwy_ft: 8000,
  longest_paved_rwy_ft: 8000,
  ifr_capable: true,
  rwy_headings: [],
  rwy_lighted: true,
  rwy_surface: "asphalt",
  freqs: [],
  relief_ft: 0,
  mag_var_deg: extra.mag_var_deg ?? 0,
  vibe_tags: [],
});

const level = (
  rules: "VFR" | "IFR",
  category: Parameters<typeof getAircraft>[0],
  o: Airport,
  d: Airport,
): string =>
  cruiseLevelFor({
    rules,
    aircraft: getAircraft(category),
    origin: o,
    destination: d,
    distNm: Math.round(greatCircleNm(o, d)),
  });

describe("magneticTrackDeg", () => {
  it("subtracts east variation and adds west variation, wrapping to [0, 360)", () => {
    expect(magneticTrackDeg(100, 10)).toBe(90);
    expect(magneticTrackDeg(170, -20)).toBe(190);
    expect(magneticTrackDeg(5, 10)).toBe(355);
  });
});

describe("snapCruiseFt", () => {
  it("keeps the nearest legal level when it clears the floor", () => {
    expect(
      snapCruiseFt({ rules: "VFR", magTrackDeg: 90, targetFt: 5400, floorFt: 3000, ceilingFt: 10000 }),
    ).toBe(5500);
  });

  it("rounds UP to the first legal level above the floor", () => {
    // Eastbound VFR: 7500 is under a 8680 ft floor, so 9500.
    expect(
      snapCruiseFt({ rules: "VFR", magTrackDeg: 90, targetFt: 5400, floorFt: 8680, ceilingFt: 10000 }),
    ).toBe(9500);
  });

  it("caps at the last legal level under the ceiling, even below the floor", () => {
    // Westbound VFR wants 10500 for the floor; a 10,000 ft ceiling allows 8500.
    expect(
      snapCruiseFt({ rules: "VFR", magTrackDeg: 270, targetFt: 5400, floorFt: 8680, ceilingFt: 10000 }),
    ).toBe(8500);
  });

  it("IFR uses odd thousands eastbound and even westbound, through the RVSM band", () => {
    expect(
      snapCruiseFt({ rules: "IFR", magTrackDeg: 90, targetFt: 45000, floorFt: 3000, ceilingFt: 41000 }),
    ).toBe(41000);
    expect(
      snapCruiseFt({ rules: "IFR", magTrackDeg: 270, targetFt: 45000, floorFt: 3000, ceilingFt: 41000 }),
    ).toBe(40000);
    expect(
      snapCruiseFt({ rules: "IFR", magTrackDeg: 90, targetFt: 30000, floorFt: 3000, ceilingFt: 41000 }),
    ).toBe(31000);
  });
});

describe("cruiseLevelFor — VFR", () => {
  it("never cruises below a high-elevation field (KEGE → KGUC)", () => {
    const kege = apt("KEGE", 39.6426, -106.918, { elev_ft: 6548, mag_var_deg: 10.3 });
    const kgucc = apt("KGUC", 38.5347, -106.9346, { elev_ft: 7680, mag_var_deg: 10.3 });
    // Was 4500 ft MSL — 3,180 ft below Gunnison. Magnetic track ≈ 170° (east).
    expect(level("VFR", "small_prop", kege, kgucc)).toBe("9500");
  });

  it("leaves sea-level legs on the long-standing default", () => {
    const a = apt("AAAA", 50, 0);
    const b = apt("BBBB", 50, 2); // ~77 NM due east → 3000 + 77·25 ≈ 4925 → 5500
    expect(level("VFR", "small_prop", a, b)).toBe("5500");
  });

  it("picks the hemisphere from magnetic, not true, track", () => {
    // True track ≈ 170° (eastbound), but with 20° W variation the magnetic
    // track is ≈ 190° — westbound, so an even-thousands level.
    const a = apt("AAAA", 53, -60, { mag_var_deg: -20 });
    const b = apt("BBBB", 52, -59.75, { mag_var_deg: -20 });
    const ft = Number(level("VFR", "small_prop", a, b));
    expect(Math.floor(ft / 1000) % 2).toBe(0);
    const trueOnly = Number(level("VFR", "small_prop", { ...a, mag_var_deg: 0 }, b));
    expect(Math.floor(trueOnly / 1000) % 2).toBe(1);
  });
});

describe("cruiseLevelFor — IFR", () => {
  it("puts a ~290 NM airliner sector near the optimum with westbound parity (EGLL → EGPH)", () => {
    const egll = apt("EGLL", 51.4707, -0.4599, { elev_ft: 83, mag_var_deg: -2.2, region: "europe" });
    const egph = apt("EGPH", 55.9501, -3.3723, { elev_ft: 135, mag_var_deg: -4.2, region: "europe" });
    expect(level("IFR", "airliner", egll, egph)).toBe("FL360"); // was FL170
  });

  it("climbs lower on short legs", () => {
    const a = apt("AAAA", 50, 0, { region: "europe" });
    const b = apt("BBBB", 50, 2.6); // ~100 NM east: 37000 × 100/300 ≈ 12,300 → FL130
    expect(level("IFR", "airliner", a, b)).toBe("FL130");
  });

  it("renders levels at or below the transition altitude as feet", () => {
    const kbos = apt("KBOS", 42.362, -71.008, { mag_var_deg: -15.2 });
    const kjfk = apt("KJFK", 40.6394, -73.7793, { mag_var_deg: -13.2 });
    // Small prop IFR, southwest-bound (even): 8000 ft, under the US 18,000 ft TA.
    expect(level("IFR", "small_prop", kbos, kjfk)).toBe("8000");
    // The same altitude in Europe (6,000 ft TA) is a flight level.
    const eu = (x: Airport): Airport => ({ ...x, region: "europe" });
    expect(level("IFR", "small_prop", eu(kbos), eu(kjfk))).toBe("FL080");
  });

  it("keeps 2,000 ft above the higher field on a short IFR hop", () => {
    const a = apt("AAAA", 39.6, -106.9, { elev_ft: 6500 });
    const b = apt("BBBB", 39.6, -106.5, { elev_ft: 7700 }); // ~18 NM east
    const ft = Number(level("IFR", "turboprop", a, b));
    expect(ft).toBeGreaterThanOrEqual(9700);
  });
});
