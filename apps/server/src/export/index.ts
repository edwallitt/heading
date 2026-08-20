import type { Flight } from "../types.js";
import { buildTourMarkdown } from "./markdown.js";
import { buildVfrPln } from "./pln.js";
import { buildSimbriefUrl } from "./simbrief.js";

export { buildSimbriefUrl } from "./simbrief.js";
export { buildVfrPln } from "./pln.js";
export { buildTourMarkdown } from "./markdown.js";

/** Suggested .pln download filename, e.g. "LSZG-LSZS.pln" or "LSZG-LSZS-LIRF.pln". */
export function plnFilename(flight: Flight): string {
  const first = flight.legs[0]!;
  const idents = [first.from_icao, ...flight.legs.map((l) => l.to_icao)];
  return `${idents.join("-")}.pln`;
}

/**
 * Attach the export artifacts to a Flight: the SimBrief URL (always), for VFR
 * the self-generated .pln plus a suggested filename, and for tours the
 * downloadable Markdown tour log. Pure and stateless — everything is returned
 * inline (it's small); nothing is persisted.
 */
export function withExports(flight: Flight, now: Date = new Date()): Flight {
  const simbrief_url = buildSimbriefUrl(flight);
  const tour = buildTourMarkdown(flight, now); // null for non-tour flights
  const tourFields = tour
    ? { tour_md: tour.markdown, tour_md_filename: tour.filename }
    : {};
  if (flight.rules !== "VFR") {
    return { ...flight, simbrief_url, ...tourFields };
  }
  const pln = buildVfrPln(flight) ?? undefined;
  return {
    ...flight,
    simbrief_url,
    pln,
    pln_filename: plnFilename(flight),
    ...tourFields,
  };
}
