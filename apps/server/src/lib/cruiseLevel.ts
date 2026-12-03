import type { AircraftProfile } from "../data/aircraft.js";
import type { Airport, Region, Rules } from "../types.js";
import { initialBearingDeg } from "./geo.js";
import { legalVfrAltitude } from "./vfrAltitude.js";

/**
 * Per-leg default cruise level — the number on the card, in the markdown, and
 * (VFR) in the .pln. Three rules, applied in order:
 *
 *   1. A target from the leg: VFR climbs a little higher on longer legs; IFR
 *      climbs toward the type's optimum, reaching it once the leg is long
 *      enough to spend real time in cruise (twice the climb + descent distance).
 *   2. The semicircular rule on MAGNETIC track (FAA 91.159/91.179, ICAO
 *      SERA): VFR eastbound odd thousands + 500, westbound even + 500; IFR
 *      eastbound odd thousands, westbound even (RVSM FL290–FL410 is the same
 *      pattern: 290, 310 … 410 east; 300, 320 … 400 west).
 *   3. A floor above the higher of the two fields (1,000 ft VFR, 2,000 ft IFR)
 *      — the level never sits at or below an airport — capped by the
 *      aircraft's ceiling (where a capped level may still be below the floor:
 *      a C172 can't cruise above an Andean strip, and saying so is the card's
 *      job, not this function's).
 *
 * En-route terrain isn't baked, so the floor covers the endpoints only.
 */

/** Clearance above the higher field, feet. */
const VFR_FIELD_CLEARANCE_FT = 1000;
const IFR_FIELD_CLEARANCE_FT = 2000;
/** The semicircular VFR rule starts above 3,000 ft — its lowest level is 3,500. */
const VFR_MIN_FT = 3000;
/** Lowest IFR cruise this ever proposes, feet. */
const IFR_MIN_FT = 3000;

/**
 * Transition altitude by region, feet: IFR levels at or below it are
 * altitudes (feet), above it flight levels. North America is a uniform
 * 18,000 ft; Australia uses 10,000 ft; elsewhere it varies by country
 * (roughly 3,000–7,000 ft across Europe, Africa, Asia and South America), so
 * a representative 6,000 ft stands in.
 */
const TRANSITION_ALTITUDE_FT: Record<Region, number> = {
  north_america: 18000,
  caribbean: 18000,
  oceania: 10000,
  europe: 6000,
  africa: 6000,
  asia: 6000,
  south_america: 6000,
};

/** True track → magnetic track (variation east positive), in [0, 360). */
export function magneticTrackDeg(trueTrackDeg: number, magVarDeg: number): number {
  return (((trueTrackDeg - magVarDeg) % 360) + 360) % 360;
}

/**
 * The legal cruising levels for a direction, ascending: VFR (k·1000 + 500)
 * or IFR (k·1000), odd k eastbound (magnetic 0–179°), even k westbound.
 * Generated up to `maxFt`.
 */
function legalLevels(rules: Rules, magTrackDeg: number, maxFt: number): number[] {
  const wantOdd = magTrackDeg < 180;
  const offset = rules === "VFR" ? 500 : 0;
  const levels: number[] = [];
  for (let k = 1; k * 1000 + offset <= maxFt; k++) {
    if ((k % 2 === 1) === wantOdd) levels.push(k * 1000 + offset);
  }
  return levels;
}

/**
 * Default cruise altitude in feet for a leg (pure). `floorFt` is the clearance
 * floor; the result is the level nearest `targetFt`, raised to the first legal
 * level at or above the floor, then lowered to the last legal level at or
 * below `ceilingFt`.
 */
export function snapCruiseFt(input: {
  rules: Rules;
  magTrackDeg: number;
  targetFt: number;
  floorFt: number;
  ceilingFt: number;
}): number {
  const { rules, magTrackDeg, targetFt, floorFt, ceilingFt } = input;
  // Generate levels past the ceiling so "first level ≥ floor" always exists.
  const levels = legalLevels(rules, magTrackDeg, Math.max(ceilingFt, floorFt) + 2000);
  let ft =
    rules === "VFR"
      ? legalVfrAltitude(magTrackDeg, targetFt) // nearest, ties up (unchanged)
      : nearest(levels, targetFt);
  if (ft < floorFt) ft = levels.find((l) => l >= floorFt) ?? ft;
  if (ft > ceilingFt) {
    const under = levels.filter((l) => l <= ceilingFt);
    ft = under[under.length - 1] ?? ft;
  }
  return ft;
}

/** The level closest to `ft`; ties round up. */
function nearest(levels: number[], ft: number): number {
  let best = levels[0]!;
  for (const l of levels) {
    if (Math.abs(l - ft) <= Math.abs(best - ft)) best = l;
  }
  return best;
}

/**
 * The card's cruise level for one leg: VFR as plain feet ("5500"), IFR as
 * feet at or below the departure region's transition altitude ("8000"), a
 * flight level above it ("FL350").
 */
export function cruiseLevelFor(input: {
  rules: Rules;
  aircraft: AircraftProfile;
  origin: Airport;
  destination: Airport;
  distNm: number;
}): string {
  const { rules, aircraft, origin, destination, distNm } = input;
  const magTrackDeg = magneticTrackDeg(
    initialBearingDeg(origin, destination),
    origin.mag_var_deg,
  );
  const fieldFt = Math.max(origin.elev_ft, destination.elev_ft);

  if (rules === "VFR") {
    const ft = snapCruiseFt({
      rules,
      magTrackDeg,
      // Higher for longer legs (the long-standing default), with 1,000 ft of
      // margin under the ceiling — margin the floor may spend over high fields.
      targetFt: Math.min(3000 + Math.min(distNm, 200) * 25, aircraft.ceiling_ft - 1000),
      floorFt: Math.max(fieldFt + VFR_FIELD_CLEARANCE_FT, VFR_MIN_FT),
      ceilingFt: aircraft.ceiling_ft,
    });
    return String(ft);
  }

  // IFR: a leg twice the climb + descent distance reaches the optimum; shorter
  // legs top out proportionally lower (a 100 NM airliner hop isn't at FL370).
  const reach = Math.min(1, distNm / (2 * aircraft.climb_descent_nm));
  const ft = snapCruiseFt({
    rules,
    magTrackDeg,
    targetFt: aircraft.ifr_optimum_ft * reach,
    floorFt: Math.max(fieldFt + IFR_FIELD_CLEARANCE_FT, IFR_MIN_FT),
    ceilingFt: aircraft.ceiling_ft,
  });
  return ft <= TRANSITION_ALTITUDE_FT[origin.region]
    ? String(ft)
    : `FL${String(ft / 100).padStart(3, "0")}`;
}
