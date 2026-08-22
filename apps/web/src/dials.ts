import type { Brief, FlightOptions } from "./trpc.js";

/**
 * Presentation metadata for the five dials. The *values* are owned by the server
 * (`flight.options`); here we only attach human labels and a display order. Each
 * dial declares its options in the order they should render — the builder shows
 * only those the server actually accepts, so the two can't silently drift.
 */

type TimeBand = Brief["timeBand"];
type Region = Brief["region"];
type Rules = Brief["rules"];
type Vibe = Brief["vibe"];
type Aircraft = Brief["aircraft"];
type LegCount = NonNullable<Brief["legCount"]>;

export interface DialOption<V extends string> {
  value: V;
  label: string;
  /** Optional one-line gloss for quieter dials. */
  hint?: string;
}

export const TIME_OPTIONS: DialOption<TimeBand>[] = [
  { value: "20min", label: "20 min" },
  { value: "45min", label: "45 min" },
  { value: "1hr", label: "1 hr" },
  { value: "2hr", label: "2 hr" },
  { value: "3-5hr", label: "3–5 hr" },
  { value: "long_haul", label: "Long haul" },
];

export const REGION_OPTIONS: DialOption<Region>[] = [
  { value: "anywhere", label: "Anywhere" },
  { value: "north_america", label: "N. America" },
  { value: "south_america", label: "S. America" },
  { value: "europe", label: "Europe" },
  { value: "africa", label: "Africa" },
  { value: "asia", label: "Asia" },
  { value: "oceania", label: "Oceania" },
  { value: "caribbean", label: "Caribbean" },
];

export const RULES_OPTIONS: DialOption<Rules>[] = [
  { value: "any", label: "Any" },
  { value: "VFR", label: "VFR" },
  { value: "IFR", label: "IFR" },
];

export const VIBE_OPTIONS: DialOption<Vibe>[] = [
  { value: "mountain", label: "Mountains" },
  { value: "coastal", label: "Coastal" },
  { value: "urban", label: "City skylines" },
  { value: "notable", label: "Notable" },
  // Operational vibes — the character of the flying rather than the view. They
  // are what the jet categories get out of this dial, but stay available to
  // every aircraft: vibe is the one soft constraint, never gated (see options.ts).
  { value: "hub", label: "Hub to hub", hint: "Busy instrument fields" },
  { value: "oceanic", label: "Long overwater", hint: "Island and ocean sectors" },
  { value: "any", label: "Surprise me" },
];

export const AIRCRAFT_OPTIONS: DialOption<Aircraft>[] = [
  { value: "small_prop", label: "Small prop" },
  { value: "turboprop", label: "Turboprop" },
  { value: "regional_jet", label: "Regional jet" },
  { value: "airliner", label: "Airliner" },
];

/**
 * Legs dial value: a concrete count, or tour mode. Tour is not a count — it's
 * a longer chain where the time dial sizes each leg instead of the whole trip.
 */
export type LegChoice = `${LegCount}` | "tour";

/** Leg-count dial. Values are strings for the dial; the Draft stores the number. */
export const LEG_OPTIONS: DialOption<LegChoice>[] = [
  { value: "1", label: "Single hop" },
  { value: "2", label: "2 legs" },
  { value: "3", label: "3 legs" },
  { value: "tour", label: "Tour", hint: "A whole itinerary — the time you pick sizes each leg" },
];

const TIME_LABEL: Record<TimeBand, string> = Object.fromEntries(
  TIME_OPTIONS.map((o) => [o.value, o.label]),
) as Record<TimeBand, string>;

const AIRCRAFT_LABEL: Record<Aircraft, string> = Object.fromEntries(
  AIRCRAFT_OPTIONS.map((o) => [o.value, o.label]),
) as Record<Aircraft, string>;

/** Why a time band is greyed out, given the chosen aircraft. */
export function timeDisabledReason(time: TimeBand, aircraft: Aircraft): string {
  return `${AIRCRAFT_LABEL[aircraft]} can’t fit a ${TIME_LABEL[time]} flight — taxi, climb and descent use the whole budget.`;
}

/** Why an aircraft is greyed out, given the chosen time band. */
export function aircraftDisabledReason(aircraft: Aircraft, time: TimeBand): string {
  return `A ${TIME_LABEL[time]} flight is too short for the ${AIRCRAFT_LABEL[aircraft].toLowerCase()}.`;
}

/** Why a leg count is greyed out, given the chosen time band and aircraft. */
export function legsDisabledReason(
  legs: number,
  time: TimeBand,
  aircraft: Aircraft,
): string {
  return `${legs} legs won’t fit a ${TIME_LABEL[time]} ${AIRCRAFT_LABEL[aircraft].toLowerCase()} trip — each leg needs its own taxi, climb and descent, and they share the one time budget.`;
}

/** Friendly aircraft-category label for the result card. */
export function aircraftLabel(aircraft: Aircraft): string {
  return AIRCRAFT_LABEL[aircraft];
}

/*
 * Viability, in ONE place. The server's `flight.options` matrices decide what
 * fits; everything below is the single client-side reading of them, shared by
 * the builder's greyed-out dials and the surprise-me generator so the two can
 * never disagree about which combinations exist.
 */

/** Time bands the aircraft can actually fly (the server's viability matrix). */
export function viableTimeBands(
  options: FlightOptions,
  aircraft: Aircraft,
): TimeBand[] {
  return options.dials.timeBand.filter((tb) => options.viability[aircraft][tb]);
}

/** How many legs fit the time×aircraft cell (the server's matrix, verbatim). */
export function legCap(
  options: FlightOptions,
  aircraft: Aircraft,
  time: TimeBand,
): number {
  return options.maxLegs[aircraft][time];
}

/**
 * Why a time band can't be picked, or undefined when it can — including when
 * no aircraft is chosen yet, since nothing narrows the dial until then.
 */
export function timeUnavailableReason(
  options: FlightOptions,
  time: TimeBand,
  aircraft: Aircraft | undefined,
): string | undefined {
  if (!aircraft || options.viability[aircraft][time]) return undefined;
  return timeDisabledReason(time, aircraft);
}

/** Why an aircraft can't be picked, or undefined when it can. */
export function aircraftUnavailableReason(
  options: FlightOptions,
  aircraft: Aircraft,
  time: TimeBand | undefined,
): string | undefined {
  if (!time || options.viability[aircraft][time]) return undefined;
  return aircraftDisabledReason(aircraft, time);
}

/**
 * Why a leg count can't be picked, or undefined when it can. Max legs depends
 * on both time AND aircraft, so the dial only greys out once both are chosen;
 * the server's no-flight path catches any combination that still can't be
 * filled.
 */
export function legsUnavailableReason(
  options: FlightOptions,
  legs: number,
  time: TimeBand | undefined,
  aircraft: Aircraft | undefined,
): string | undefined {
  if (!time || !aircraft) return undefined;
  if (legs <= legCap(options, aircraft, time)) return undefined;
  return legsDisabledReason(legs, time, aircraft);
}

const pick = <T,>(arr: readonly T[], rng: () => number): T =>
  arr[Math.floor(rng() * arr.length)]!;

/**
 * A random but viable brief — never an impossible time×aircraft×legs combo,
 * because it reads the same matrices the dial greying does. `rng` is
 * injectable for deterministic tests; it must return values in [0, 1).
 */
export function randomBrief(
  options: FlightOptions,
  rng: () => number = Math.random,
): Brief & { legCount: LegCount; tour: boolean } {
  const { dials } = options;
  const aircraft = pick(dials.aircraft, rng);
  const timeBand = pick(viableTimeBands(options, aircraft), rng);
  const cap = legCap(options, aircraft, timeBand) || 1;
  const legCount = pick(dials.legCount.filter((n) => n <= cap), rng) as LegCount;
  return {
    timeBand,
    aircraft,
    region: pick(dials.region, rng),
    rules: pick(dials.rules, rng),
    vibe: pick(dials.vibe, rng),
    legCount,
    // A surprise is one sitting, never a whole itinerary — tours are a choice.
    tour: false,
  };
}
