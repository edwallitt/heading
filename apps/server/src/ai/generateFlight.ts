import { CATEGORY_LABEL, type AircraftProfile } from "../data/aircraft.js";
import type { AirportIndex } from "../data/airportIndex.js";
import {
  airportFilterFailure,
  candidateChains,
  chainIdents,
  diverseSlate,
  type CandidateChain,
} from "../lib/candidatePairs.js";
import { estBlockMin } from "../lib/blockTime.js";
import { cruiseLevelFor } from "../lib/cruiseLevel.js";
import { greatCircleNm } from "../lib/geo.js";
import { resolveBrief, type ResolvedConstraints } from "../lib/resolveBrief.js";
import {
  assignWaypoints,
  routedDistanceNm,
  suggestNavaids,
} from "../lib/scenicWaypoints.js";
import { eveningSun } from "../lib/sun.js";
import type { WeatherProvider } from "../weather/metar.js";
import type {
  Airport,
  AirportFacility,
  AirportWeather,
  Brief,
  Flight,
  FlightLeg,
  GoldenHour,
  Navaid,
  RelaxationStep,
  Rules,
} from "../types.js";
import { buildPrompt } from "./buildPrompt.js";
import type { LlmClient } from "./client.js";
import { modelOutputSchema, type ModelPick } from "./schema.js";

/** Number of model attempts before the algorithmic fallback fires. */
const MAX_LLM_ATTEMPTS = 2;

/** Candidates built and ranked before slate selection. Exported for the eval harness. */
export const POOL_LIMIT = 30;
/** Diverse slate size actually shown to the model. Exported for the eval harness. */
export const SLATE_SIZE = 12;

export type GenerateFlightResult =
  | { status: "ok"; flight: Flight }
  | { status: "no_flight"; reason: string };

export interface GenerateFlightDeps {
  /** Injected in tests/CLI; defaults to the boot-loaded global index. */
  index?: AirportIndex;
  /** The LLM seam; omit to force the algorithmic fallback. */
  client?: LlmClient;
  /** Anti-repeat exclusion list (Phase 5 wires the source). */
  excludeRecent?: string[];
  /**
   * Variety seed for the candidate pipeline (see CandidatePairOptions.seed).
   * The router passes a fresh random one per request; omit for the fully
   * deterministic legacy behaviour (tests, CLI harnesses).
   */
  seed?: number;
  /** Live-weather seam; omit to skip METAR enrichment entirely. */
  weather?: WeatherProvider;
  /** Clock for the golden-hour suggestion; injectable for deterministic tests. */
  now?: Date;
  /** Navaid set for scenic waypoints; defaults to the baked global dataset. */
  navaids?: readonly Navaid[];
}

/**
 * One assembled candidate pool: the diverse slate the model chooses from
 * (top-ranked chain first — it's also the algorithmic fallback), plus the
 * pool-specific context that must travel with whichever chain gets picked.
 */
interface Pool {
  chains: CandidateChain[];
  relaxed: RelaxationStep[];
  weather: Map<string, AirportWeather>;
  navaidsByChain?: string[][];
}

interface Choice {
  chain: CandidateChain;
  overview: string;
  why_this: string;
  waypoints: string[];
  /** Tour title from the model; "" → enrich templates one (tour briefs only). */
  tourName: string;
  /** Per-leg one-liners from the model, clamped to the chain in `enrich`. */
  legNotes: string[];
  source: "llm" | "fallback";
}

/**
 * Resolve a Brief into a validated, flyable Flight (§4 + §6):
 * candidate pool → Opus selection (one retry) → algorithmic fallback on double
 * failure → enrichment with our own distance/block-time/altitude math.
 */
export async function generateFlight(
  brief: Brief,
  deps: GenerateFlightDeps = {},
): Promise<GenerateFlightResult> {
  const constraints = resolveBrief(brief);
  const index = deps.index ?? (await import("../data/index.js")).airportIndex;

  // Pinned endpoints are hard constraints, so check them up front — the pipeline
  // would just return an empty pool, and "nothing matched" is a poor answer to
  // "I asked to start at EGLL". Never calls the model.
  const pinnedProblem = checkPinnedEndpoints(index, constraints);
  if (pinnedProblem) return { status: "no_flight", reason: pinnedProblem };

  const navaids =
    deps.navaids ?? (await import("../data/navaids.js")).allNavaids;
  const excludeRecent = deps.excludeRecent ?? [];

  const pool = await assemblePool({
    brief,
    index,
    constraints,
    deps,
    navaids,
    seed: deps.seed,
    extraExclude: [],
  });
  if (!pool) {
    // Should be rare (e.g. impossible budget, or a leg count too high to chain).
    // Never call the model.
    return {
      status: "no_flight",
      reason:
        constraints.distanceBand === null
          ? brief.tour
            ? "Time per leg is too small for a tour — the aircraft's overhead consumes each leg's budget."
            : `Time budget is too small for ${brief.legCount} ${brief.legCount === 1 ? "leg" : "legs"} — the aircraft's overhead consumes it.`
          : unreachableReason(constraints, brief, index),
    };
  }

  // The model's one-shot escape hatch: a fresh pool under a different seed,
  // with everything it just rejected demoted like recently-shown airports.
  const requestReroll = (rejected: Pool): Promise<Pool | null> =>
    assemblePool({
      brief,
      index,
      constraints,
      deps,
      navaids,
      seed: (deps.seed ?? 0) + 1,
      extraExclude: chainIdents(rejected.chains),
    });

  const { choice, pool: finalPool } = deps.client
    ? await chooseWithLlm({
        brief,
        pool,
        aircraft: constraints.aircraft,
        rules: constraints.rules,
        client: deps.client,
        excludeRecent,
        requestReroll,
      })
    : { choice: fallbackChoice(pool.chains), pool };

  return {
    status: "ok",
    flight: enrich({
      brief,
      aircraft: constraints.aircraft,
      rules: constraints.rules,
      choice,
      // A backfilled chain bent more than the pool's primary rung — report what
      // the picked trip actually relaxed.
      relaxed: choice.chain.relaxed ?? finalPool.relaxed,
      weather: finalPool.weather,
      now: deps.now ?? new Date(),
      navaids,
    }),
  };
}

/**
 * Build one candidate pool end to end: ranked chains (a large pool), weather,
 * VFR demotion, then the diverse slate the model will actually see, with its
 * per-chain navaid suggestions. Null when nothing qualifies — the caller owns
 * the wording of that refusal.
 */
async function assemblePool(input: {
  brief: Brief;
  index: AirportIndex;
  constraints: ResolvedConstraints;
  deps: GenerateFlightDeps;
  navaids: readonly Navaid[];
  /** Variety seed for this pool; the reroll passes a different one. */
  seed: number | undefined;
  /** Idents demoted like recently-shown airports (the rejected slate). */
  extraExclude: string[];
}): Promise<Pool | null> {
  const { brief, index, constraints, deps, navaids, seed, extraExclude } = input;
  const { chains, relaxed } = candidateChains(brief, index, {
    excludeRecent: [...(deps.excludeRecent ?? []), ...extraExclude],
    limit: POOL_LIMIT,
    ...(seed !== undefined ? { seed } : {}),
  });
  if (chains.length === 0) return null;

  const weather = await stationWeather(deps.weather, chains);
  const ranked =
    constraints.rules === "VFR" ? demoteBelowMinima(chains, weather) : chains;
  const slate = diverseSlate(ranked, SLATE_SIZE);

  // Per-chain scenic navaid candidates for the prompt (VFR briefs only) —
  // real, on-corridor idents the model can pick from instead of inventing.
  // Built for the slate, so indices align with what the model sees.
  const navaidsByChain =
    constraints.rules === "VFR"
      ? slate.map((c) =>
          suggestNavaids(c, navaids).map((n) => `${n.ident} (${n.type})`),
        )
      : undefined;

  return {
    chains: slate,
    relaxed,
    weather,
    ...(navaidsByChain ? { navaidsByChain } : {}),
  };
}

/**
 * Why an otherwise-legal brief found nothing, worded around whichever ends were
 * pinned. A both-ends brief only lands here on a multi-leg trip: the single-leg
 * route is dispatched outright, so the missing piece is always an intermediate.
 */
function unreachableReason(
  c: ResolvedConstraints,
  brief: Brief,
  index: AirportIndex,
): string {
  const { originIdent: from, destinationIdent: to } = c;
  if (brief.tour) {
    const anchor = from ? ` from ${from}` : to ? ` ending at ${to}` : "";
    return `No tour could be chained${anchor} on this brief — try more time per leg, a different aircraft, or a wider region.`;
  }
  const legCount = brief.legCount;
  if (from && to) {
    return pinnedRouteReason(c, legCount, from, to, index);
  }
  if (from) {
    return `Nothing is reachable from ${from} on this brief — try more time, a different aircraft, or fewer legs.`;
  }
  if (to) {
    return `Nothing is within reach of ${to} on this brief — try more time, a different aircraft, or fewer legs.`;
  }
  return "No candidate trips matched the brief, even after relaxation.";
}

/**
 * Why a both-ends-pinned multi-leg route found no stops, judged from the
 * direct distance against what the legs can span: every leg must fall inside
 * the per-leg band, so a route shorter than `legs × min` wants LESS time (a
 * shorter band) or fewer legs, and one longer than `legs × max` wants more.
 */
function pinnedRouteReason(
  c: ResolvedConstraints,
  legCount: number,
  from: string,
  to: string,
  index: AirportIndex,
): string {
  const prefix = `No ${legCount}-leg route from ${from} to ${to} fits`;
  const a = index.byIdent(from);
  const b = index.byIdent(to);
  const band = c.distanceBand;
  if (a && b && band) {
    const direct = Math.round(greatCircleNm(a, b));
    if (direct < legCount * band.minNm) {
      return `${prefix} — at ${direct} NM it's too short for ${legCount} legs of ${Math.round(band.minNm)} NM or more. Try less time, fewer legs, or a single hop.`;
    }
    if (direct > legCount * band.maxNm) {
      return `${prefix} — at ${direct} NM it's too far for ${legCount} legs of at most ${Math.round(band.maxNm)} NM. Try more time, more legs, or a faster aircraft.`;
    }
  }
  return `${prefix} — there's no stop along the way inside the per-leg range. Try a different time, or a single hop.`;
}

/** "a small prop" / "an airliner" — the shared category label with its article. */
function categoryPhrase(category: Brief["aircraft"]): string {
  const label = CATEGORY_LABEL[category];
  return `${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;
}

const ft = (n: number): string => `${n.toLocaleString("en-US")} ft`;

/**
 * Why the brief's pinned endpoints can't be flown, or null if they can. Covers
 * each end on its own, then the two together (same field, out of range).
 */
function checkPinnedEndpoints(
  index: AirportIndex,
  c: ResolvedConstraints,
): string | null {
  const { originIdent, destinationIdent } = c;
  const problem =
    (originIdent && checkFixedEndpoint(originIdent, "departure", index, c)) ||
    (destinationIdent && checkFixedEndpoint(destinationIdent, "arrival", index, c));
  if (problem) return problem;
  if (!originIdent || !destinationIdent) return null;

  if (originIdent === destinationIdent) {
    return `${originIdent} is both the departure and the arrival — pick two different fields.`;
  }

  // Both ends pinned: the time dial no longer gates the route (a longer trip is
  // reported, not refused), but the aircraft's range still does.
  const origin = index.byIdent(originIdent)!;
  const destination = index.byIdent(destinationIdent)!;
  const distanceNm = Math.round(greatCircleNm(origin, destination));
  if (distanceNm > c.aircraft.range_nm) {
    return `${originIdent} → ${destinationIdent} is ${distanceNm.toLocaleString("en-US")} NM — beyond ${categoryPhrase(c.aircraft.category)}'s ${c.aircraft.range_nm.toLocaleString("en-US")} NM range.`;
  }
  return null;
}

/**
 * Why one pinned endpoint can't be used, or null if it can. Existence aside,
 * the checks ARE the pipeline's: `airportFilterFailure` decides, and this
 * function only words the failure — so the refusal prose can never claim a
 * field is fine that the pipeline would silently drop, or vice versa.
 */
function checkFixedEndpoint(
  ident: string,
  role: "departure" | "arrival",
  index: AirportIndex,
  c: ResolvedConstraints,
): string | null {
  const airport = index.byIdent(ident);
  if (!airport) {
    return `${ident} isn't in the airport database — pick ${role === "departure" ? "a departure" : "an arrival"} from the list.`;
  }

  const failure = airportFilterFailure(airport, c);
  if (!failure) return null;

  const aircraft = categoryPhrase(c.aircraft.category);
  const where = `${airport.name} (${airport.ident})`;
  switch (failure.kind) {
    case "no_paved_runway":
      return `${where} has no paved runway — ${aircraft} needs ${ft(c.minRunwayFt)} of pavement.`;
    case "short_runway":
      return `The longest ${c.pavedRwyOnly ? "paved " : ""}runway at ${where} is ${ft(failure.rwyFt)} — ${aircraft} needs ${ft(c.minRunwayFt)}.`;
    case "no_instrument_procedures":
      return `${where} has no published instrument procedures — ${aircraft} needs an airport with approaches, SIDs and STARs.`;
  }
}

/**
 * Latest METARs for every airport in the candidate pool, in one provider call.
 * Live weather is an enhancement: a missing provider, a thrown error, or a
 * station with no report all degrade to "no weather", never to a failure.
 */
async function stationWeather(
  provider: WeatherProvider | undefined,
  chains: CandidateChain[],
): Promise<Map<string, AirportWeather>> {
  if (!provider) return new Map();
  const idents = chainIdents(chains);
  try {
    return await provider.metars(idents);
  } catch {
    return new Map();
  }
}

/**
 * For a VFR brief, stable-demote chains with any IFR/LIFR stop to the back of
 * the pool. Weather never *removes* a candidate — METAR coverage is patchy and
 * a below-minima chain may be all that's left — it only re-ranks, so both the
 * model's list and the algorithmic fallback prefer flyable-in-VMC trips.
 */
export function demoteBelowMinima(
  chains: CandidateChain[],
  weather: Map<string, AirportWeather>,
): CandidateChain[] {
  if (weather.size === 0) return chains;
  const belowMinima = (chain: CandidateChain): boolean =>
    chain.airports.some((a) => {
      const category = weather.get(a.ident)?.category;
      return category === "IFR" || category === "LIFR";
    });
  return [
    ...chains.filter((c) => !belowMinima(c)),
    ...chains.filter(belowMinima),
  ];
}

/**
 * Up to two model attempts (a validation failure feeds the error back), plus a
 * one-shot reroll: the model may reject the whole slate once and get a fresh
 * pool — the reroll call is replaced rather than spent, so a dispatch costs at
 * most three model calls. The chosen chain's pool travels back with the choice
 * (its relaxed notes and weather belong to the flight).
 */
async function chooseWithLlm(input: {
  brief: Brief;
  pool: Pool;
  aircraft: AircraftProfile;
  rules: Rules;
  client: LlmClient;
  excludeRecent: string[];
  requestReroll: (rejected: Pool) => Promise<Pool | null>;
}): Promise<{ choice: Choice; pool: Pool }> {
  const { brief, aircraft, rules, client, excludeRecent, requestReroll } = input;
  let { pool } = input;
  let previousError: string | undefined;
  let rerollUsed = false;
  let callsLeft = MAX_LLM_ATTEMPTS;

  while (callsLeft > 0) {
    callsLeft--;
    try {
      const { system, user } = buildPrompt({
        brief,
        chains: pool.chains,
        relaxed: pool.relaxed,
        aircraft,
        rules,
        excludeRecent,
        navaidsByChain: pool.navaidsByChain,
        weather: pool.weather,
        previousError,
        rerollUsed,
      });
      const raw = await client.complete({ system, user });
      const parsed = parseModelOutput(raw, pool.chains.length, !rerollUsed);
      if (parsed.kind === "reroll") {
        rerollUsed = true;
        callsLeft++; // replaced, not spent — the budget is for *picking*
        const fresh = await requestReroll(pool);
        if (fresh) {
          pool = fresh;
          previousError = undefined;
        } else {
          previousError =
            "No fresh candidates were available — pick the best trip from the list by its index.";
        }
        continue;
      }
      const pick = parsed.pick;
      return {
        choice: {
          chain: pool.chains[pick.choiceIndex]!,
          overview: pick.overview.trim(),
          why_this: pick.why_this.trim(),
          waypoints: pick.waypoints ?? [],
          tourName: pick.tour_name?.trim() ?? "",
          legNotes: (pick.leg_notes ?? []).map((n) => n.trim()),
          source: "llm",
        },
        pool,
      };
    } catch (err) {
      previousError = (err as Error).message;
    }
  }

  // Every attempt failed → algorithmic fallback from the current pool.
  return { choice: fallbackChoice(pool.chains), pool };
}

type ParsedReply = { kind: "reroll" } | { kind: "pick"; pick: ModelPick };

/**
 * Parse + validate the model's JSON; throws on bad shape, an out-of-range
 * index, or a reroll after the one-shot budget is spent (the throw feeds the
 * retry prompt, so the model is told to pick instead).
 */
function parseModelOutput(
  raw: string,
  choiceCount: number,
  rerollAllowed: boolean,
): ParsedReply {
  const parsed = modelOutputSchema.parse(JSON.parse(extractJson(raw)));
  if ("reroll" in parsed) {
    if (!rerollAllowed) {
      throw new Error(
        "The reroll was already used — pick a trip from the list by choiceIndex.",
      );
    }
    return { kind: "reroll" };
  }
  if (parsed.choiceIndex >= choiceCount) {
    throw new Error(
      `choiceIndex ${parsed.choiceIndex} is out of range (0..${choiceCount - 1}).`,
    );
  }
  return { kind: "pick", pick: parsed };
}

/**
 * Extract the JSON object from the model's reply. The prompt demands JSON only,
 * but we defensively strip an accidental ```json fence and slice to the outer
 * braces so a stray leading sentence doesn't fail the parse. If no object is
 * present, return the text as-is and let `JSON.parse` throw (→ retry/fallback).
 */
function extractJson(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return stripped;
  return stripped.slice(start, end + 1);
}

/** Algorithmic pick: the top-ranked chain, prose templated in `enrich`. */
function fallbackChoice(chains: CandidateChain[]): Choice {
  return {
    chain: chains[0]!,
    overview: "",
    why_this: "",
    waypoints: [],
    tourName: "",
    legNotes: [],
    source: "fallback",
  };
}

/**
 * One FlightLeg per hop of the chosen chain — the per-leg math. Distance,
 * block time, and cruise level are computed per leg (VFR altitude is
 * track-dependent). Scenic waypoints (VFR only) are resolved against the
 * navaid dataset and each leg's corridor, off-course ones dropped — IFR
 * routing is SimBrief's job, so non-VFR legs carry none. Per-leg tour notes
 * are clamped to the actual legs: extras dropped, gaps left noteless (model
 * prose is decoration here — never worth failing a flight over).
 */
function buildLegs(
  brief: Brief,
  aircraft: AircraftProfile,
  rules: Rules,
  choice: Choice,
  navaids: readonly Navaid[],
): FlightLeg[] {
  const chainLegs = choice.chain.legs;
  const waypointsByLeg =
    rules === "VFR"
      ? assignWaypoints(choice.waypoints, chainLegs, navaids)
      : chainLegs.map(() => []);
  const notes = brief.tour ? choice.legNotes.slice(0, chainLegs.length) : [];

  return chainLegs.map((leg, i) => {
    const o = leg.origin;
    const d = leg.destination;
    const waypoints = waypointsByLeg[i] ?? [];
    // Distance as flown: through the scenic waypoints, which the .pln routes
    // via. Block time, the trip total and golden hour all derive from it.
    const distNm = Math.round(routedDistanceNm(leg, waypoints));
    const note = notes[i];
    return {
      from_icao: o.ident,
      to_icao: d.ident,
      from_name: o.name,
      to_name: d.name,
      from_lat: o.lat,
      from_lon: o.lon,
      to_lat: d.lat,
      to_lon: d.lon,
      from_elev_ft: o.elev_ft,
      to_elev_ft: d.elev_ft,
      dist_nm: distNm,
      cruise_level: cruiseLevelFor({
        rules,
        aircraft,
        origin: o,
        destination: d,
        distNm: Math.round(leg.distanceNm),
      }),
      block_min: Math.round(estBlockMin(distNm, aircraft)),
      ...(note ? { note } : {}),
      waypoints,
    };
  });
}

/** Templated overview/why-this for the algorithmic fallback (no model prose). */
function fallbackProse(
  brief: Brief,
  rules: Rules,
  legs: FlightLeg[],
  totalNm: number,
): { overview: string; why_this: string } {
  const route = [legs[0]!.from_icao, ...legs.map((l) => l.to_icao)].join(" → ");
  const overview =
    legs.length === 1
      ? `A ${totalNm} NM ${rules} hop from ${legs[0]!.from_name} (${legs[0]!.from_icao}) to ${legs[0]!.to_name} (${legs[0]!.to_icao}).`
      : `A ${legs.length}-leg ${rules} ${brief.tour ? "tour" : "trip"} — ${route} — ${totalNm} NM in total.`;
  const why_this = `Best ranked match for a ${brief.timeBand} ${brief.aircraft.replace("_", " ")} brief in ${brief.region.replace("_", " ")}.`;
  return { overview, why_this };
}

/**
 * Authoritative enrichment — all numbers come from our libs, not the model.
 * `buildLegs` does the per-leg math and `fallbackProse` templates the prose
 * when the model wrote none; this assembles the Flight: totals (the flight's
 * `est_block_min` is the sum across legs — each carries the aircraft's
 * overhead; `cruise_level` mirrors the first leg for the single-line readout),
 * the tour title, and the per-stop weather/facilities/golden-hour context.
 */
function enrich(input: {
  brief: Brief;
  aircraft: AircraftProfile;
  rules: Rules;
  choice: Choice;
  relaxed: RelaxationStep[];
  weather: Map<string, AirportWeather>;
  now: Date;
  navaids: readonly Navaid[];
}): Flight {
  const { brief, aircraft, rules, choice, relaxed, weather, now, navaids } = input;

  const legs = buildLegs(brief, aircraft, rules, choice, navaids);
  const blockMin = Math.round(
    legs.reduce((sum, leg) => sum + estBlockMin(leg.dist_nm, aircraft), 0),
  );
  const totalNm = legs.reduce((sum, leg) => sum + leg.dist_nm, 0);

  const { overview, why_this } =
    choice.source === "fallback"
      ? fallbackProse(brief, rules, legs, totalNm)
      : { overview: choice.overview, why_this: choice.why_this };

  // Tour title: the model's, or an honest endpoint-derived template ("Oban to
  // Sumburgh") when the model gave none / the fallback picked.
  const tourName = brief.tour
    ? choice.tourName ||
      `${legs[0]!.from_name} to ${legs[legs.length - 1]!.to_name}`
    : undefined;

  // Live weather in stop order (origin, then each arrival) — stations only.
  const stops = choice.chain.airports;
  const stopWeather = stops
    .map((a) => weather.get(a.ident))
    .filter((w): w is AirportWeather => w !== undefined);
  const golden = goldenHourFor(stops[stops.length - 1]!, blockMin, now);

  // Baked field data per stop — runway and radio detail the card can state as
  // fact. Always complete (it ships in the airport asset), unlike weather.
  const facilities: AirportFacility[] = stops.map((a) => ({
    icao: a.ident,
    longest_rwy_ft: a.longest_rwy_ft,
    rwy_surface: a.rwy_surface,
    rwy_lighted: a.rwy_lighted,
    freqs: a.freqs,
  }));

  return {
    brief,
    aircraft_type: aircraft.simbrief_type,
    cruise_level: legs[0]!.cruise_level,
    est_block_min: blockMin,
    rules,
    overview,
    why_this,
    ...(tourName ? { tour_name: tourName } : {}),
    legs,
    relaxed,
    source: choice.source,
    ...(stopWeather.length > 0 ? { weather: stopWeather } : {}),
    facilities,
    ...(golden ? { golden_hour: golden } : {}),
  };
}

/**
 * Suggest sim timing that touches down at the destination right as the golden
 * hour begins (today's sun, computed locally — the sim clock is the pilot's to
 * set). Departure backs the whole block time off the arrival. Null in polar
 * day/night, where there is no golden hour to aim for.
 */
function goldenHourFor(
  dest: Airport,
  blockMin: number,
  now: Date,
): GoldenHour | null {
  const sun = eveningSun(dest.lat, dest.lon, now);
  if (!sun) return null;
  const depart = new Date(sun.goldenStart.getTime() - blockMin * 60_000);
  return {
    dest_icao: dest.ident,
    depart_utc: depart.toISOString(),
    arrive_utc: sun.goldenStart.toISOString(),
    sunset_utc: sun.sunset.toISOString(),
  };
}

