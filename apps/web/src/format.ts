import type { Flight } from "./trpc.js";

/**
 * Pure display formatters for flight data — the domain rules the result card
 * renders (VRB wind, gust suffixes, noteworthy runway surfaces, trailing-zero
 * trimming). Plain functions so they're testable away from the component tree.
 */

export type StopWeather = NonNullable<Flight["weather"]>[number];
export type StopFacility = NonNullable<Flight["facilities"]>[number];

/** "FL120" passes through uppercased; plain feet get grouped: "7,500 ft". */
export function formatCruise(level: string): string {
  if (/^fl/i.test(level)) return level.toUpperCase();
  const n = Number(level);
  return Number.isFinite(n) ? `${n.toLocaleString()} ft` : level;
}

/** Compact decoded METAR line: wind · visibility · ceiling · temperature. */
export function weatherSummary(w: StopWeather): string {
  const parts: string[] = [];
  if (w.wind_kt !== null) {
    if (w.wind_kt === 0) {
      parts.push("calm");
    } else {
      const dir =
        w.wind_dir_deg !== null
          ? `${String(w.wind_dir_deg).padStart(3, "0")}°`
          : "VRB";
      parts.push(`${dir} ${w.wind_kt}${w.gust_kt ? `G${w.gust_kt}` : ""} kt`);
    }
  }
  if (w.visibility_sm !== null) parts.push(`${w.visibility_sm} SM`);
  if (w.ceiling_ft !== null) parts.push(`ceil ${w.ceiling_ft.toLocaleString()} ft`);
  if (w.temp_c !== null) parts.push(`${w.temp_c}°C`);
  return parts.join(" · ");
}

/** Surfaces worth naming on the card; "asphalt"/"concrete" are the unremarkable default. */
const NOTEWORTHY_SURFACE = new Set([
  "grass",
  "gravel",
  "dirt",
  "sand",
  "snow",
  "water",
]);

/**
 * Runway line for a stop: length, plus the surface only when it's interesting.
 * Lighting is reported only as a POSITIVE — OurAirports' `lighted` column is
 * unreliable (every Honolulu runway reads unlit), so a missing flag means
 * "unknown", not "unlit", and the card must never imply otherwise.
 */
export function runwaySummary(f: StopFacility): string {
  const parts = [`${f.longest_rwy_ft.toLocaleString()} ft`];
  if (NOTEWORTHY_SURFACE.has(f.rwy_surface)) parts.push(f.rwy_surface);
  if (f.rwy_lighted) parts.push("lit");
  return parts.join(" · ");
}

/** Frequencies are printed to 3 dp only when they need it: 118.5, 121.975. */
export const formatMhz = (mhz: number): string =>
  mhz.toFixed(3).replace(/0+$/, "").replace(/\.$/, ".0");

/** "2026-06-21T19:27:00.000Z" → "19:27Z" (ISO timestamps are always UTC here). */
export const zulu = (iso: string): string => `${iso.slice(11, 16)}Z`;

/** "40 min", "2 hr", "4h 6m". */
export function formatBlock(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h}h ${m}m`;
}
