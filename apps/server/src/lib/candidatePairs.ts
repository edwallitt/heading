import type { AirportIndex } from "../data/airportIndex.js";
import {
  TIME_BAND_MINUTES,
  TOUR_MIN_LEGS,
  type Airport,
  type Brief,
  type CandidatePair,
} from "../types.js";
import { estBlockMin } from "./blockTime.js";
import { boundingBox, greatCircleNm } from "./geo.js";
import { resolveBrief, type ResolvedConstraints } from "./resolveBrief.js";

export interface CandidatePairOptions {
  /** Minimum acceptable pair count before relaxing (§11 default). */
  threshold: number;
  /** Maximum pairs returned. */
  limit: number;
  /** How many origins to sample from the hard-filtered pool. */
  originSample: number;
  /**
   * Recently-shown airport idents (feature #3, server-side anti-repeat). Chains
   * touching these are *demoted* in every ranking so "Generate again" reliably
   * surfaces something fresh — never filtered out, so the relaxation ladder and
   * the honest best-effort pool are unaffected. Empty = a byte-for-byte no-op.
   */
  excludeRecent: readonly string[];
}

const DEFAULTS: CandidatePairOptions = {
  threshold: 3,
  limit: 10,
  originSample: 60,
  excludeRecent: [],
};

/**
 * Labels for the relaxation report, applied in fixed order (§3/§4).
 *
 * "exceeded_time" is not a ladder step — it can't be *chosen*. It marks the one
 * case where the trip is longer than the time dial asked for: both endpoints
 * pinned, where the route is the answer and the budget simply doesn't apply.
 */
export type RelaxationStep = "dropped_vibe" | "widened_region" | "exceeded_time";

export interface CandidatePairResult {
  pairs: CandidatePair[];
  /** What was relaxed to reach this result, in the order applied. */
  relaxed: RelaxationStep[];
}

/**
 * The §4 candidate-pair pipeline as pure functions.
 *
 * Hard-filters an origin pool (region + min runway — paved-only and
 * instrument-procedure-capable for jet categories; airports are pre-cleaned to
 * open, runway-bearing, ICAO-identified types at build time), samples origins,
 * finds destinations in the distance band (bounding-box prefilter THEN exact
 * great-circle), soft-ranks by vibe match, and — if too few pairs survive —
 * relaxes in fixed order (drop vibe → widen region), recording what it bent.
 *
 * Aircraft, time, and rules are never changed.
 */
export function candidatePairs(
  brief: Brief,
  index: AirportIndex,
  options: Partial<CandidatePairOptions> = {},
): CandidatePairResult {
  const opts = { ...DEFAULTS, ...options };
  const base = resolveBrief(brief);

  // Both ends pinned: there is nothing to search for.
  const pinned = pinnedRoute(brief, base, index);
  if (pinned) return pinned;

  // Arrival pinned, departure free: solve the mirror image and flip the result.
  if (base.destinationIdent) {
    const mirrored = mirrorBrief(brief, base.destinationIdent);
    const result = candidatePairs(mirrored, index, options);
    return { pairs: result.pairs.map(flipPair), relaxed: result.relaxed };
  }

  // Empty distance band (budget ≤ overhead): nothing is reachable and nothing
  // is relaxable — report no relaxation rather than a spurious "widened_region".
  if (!base.distanceBand) return { pairs: [], relaxed: [] };

  let lastPairs: CandidatePair[] = [];
  let lastRelaxed: RelaxationStep[] = [];
  for (const step of relaxationLadder(base)) {
    lastPairs = runPipeline(step.constraints, index, opts);
    lastRelaxed = step.relaxed;
    if (lastPairs.length >= opts.threshold) break;
  }

  return { pairs: lastPairs.slice(0, opts.limit), relaxed: lastRelaxed };
}

/**
 * The single-leg trip between two pinned endpoints, or null if the brief hasn't
 * pinned both. A non-null result is final: when the pilot names both ends there
 * is no search to run and no second-best to offer, so a route that fails a hard
 * check returns an empty pool rather than falling through to some other flight
 * (generateFlight turns that into a named refusal).
 *
 * The distance band is deliberately NOT applied. The time dial exists to *find*
 * a trip; once both ends are named the route is the answer, and a longer block
 * time is reported (`exceeded_time`) rather than used as grounds for refusal.
 * Only the aircraft's range can refuse — that one is physics, not preference.
 */
function pinnedRoute(
  brief: Brief,
  c: ResolvedConstraints,
  index: AirportIndex,
): CandidatePairResult | null {
  if (!c.originIdent || !c.destinationIdent) return null;
  const empty: CandidatePairResult = { pairs: [], relaxed: [] };

  const origin = index.byIdent(c.originIdent);
  const destination = index.byIdent(c.destinationIdent);
  if (!origin || !destination || origin.ident === destination.ident) return empty;
  if (!passesAirportFilter(origin, c) || !passesAirportFilter(destination, c)) {
    return empty;
  }

  const distanceNm = greatCircleNm(origin, destination);
  if (distanceNm > c.aircraft.range_nm) return empty;

  const blockMin = estBlockMin(distanceNm, c.aircraft);
  return {
    pairs: [
      {
        origin,
        destination,
        distanceNm,
        estBlockMin: blockMin,
        vibeScore: vibeScore(c.vibeTags, origin, destination),
      },
    ],
    relaxed: blockMin > TIME_BAND_MINUTES[brief.timeBand] ? ["exceeded_time"] : [],
  };
}

/**
 * Recast an arrival-pinned brief as a departure-pinned one.
 *
 * Every constraint in the pipeline is symmetric — great-circle distance, the
 * runway filter, the vibe score — so "fly *to* LOWI" is the same search as "fly
 * *out of* LOWI" with the answer read backwards. Mirroring keeps one code path
 * instead of two, and it lands the region and vibe filters on the free endpoint,
 * which is what those dials should mean once the other end is named.
 */
function mirrorBrief(brief: Brief, destinationIdent: string): Brief {
  return { ...brief, origin: destinationIdent, destination: undefined };
}

/** Fly a pair the other way. Distance, block time and vibe score are symmetric. */
function flipPair(pair: CandidatePair): CandidatePair {
  return { ...pair, origin: pair.destination, destination: pair.origin };
}

/** Wrap a single pair as a one-leg chain. */
function asChain(pair: CandidatePair): CandidateChain {
  return {
    airports: [pair.origin, pair.destination],
    legs: [
      {
        origin: pair.origin,
        destination: pair.destination,
        distanceNm: pair.distanceNm,
      },
    ],
    totalDistanceNm: pair.distanceNm,
    vibeScore: pair.vibeScore,
  };
}

/** Fly a chain the other way, rebuilding its legs in the new order. */
function reverseChain(chain: CandidateChain): CandidateChain {
  const airports = [...chain.airports].reverse();
  const legs: ChainLeg[] = airports.slice(0, -1).map((origin, i) => {
    const destination = airports[i + 1]!;
    return { origin, destination, distanceNm: greatCircleNm(origin, destination) };
  });
  // Legs must be rebuilt, not just reversed: enrich derives each leg's VFR
  // cruise altitude from its track, and the hemispheric rule is direction-
  // dependent — stale legs would put westbound levels on eastbound hops.
  return { ...chain, airports, legs };
}

/**
 * Cumulative relaxation ladder: full → drop vibe → widen region. Aircraft, time,
 * rules, and leg count are never bent. Shared by the pair and chain pipelines.
 */
function relaxationLadder(
  base: ResolvedConstraints,
): { relaxed: RelaxationStep[]; constraints: ResolvedConstraints }[] {
  const ladder: { relaxed: RelaxationStep[]; constraints: ResolvedConstraints }[] =
    [{ relaxed: [], constraints: base }];
  const applied: RelaxationStep[] = [];
  let cur = base;
  if (base.vibeTags.length > 0) {
    applied.push("dropped_vibe");
    cur = { ...cur, vibeTags: [] };
    ladder.push({ relaxed: [...applied], constraints: cur });
  }
  if (base.region !== "anywhere") {
    applied.push("widened_region");
    cur = { ...cur, region: "anywhere" };
    ladder.push({ relaxed: [...applied], constraints: cur });
  }
  return ladder;
}

/** One hop of a chain, endpoints resolved to full airports for enrichment. */
export interface ChainLeg {
  origin: Airport;
  destination: Airport;
  distanceNm: number;
}

/** A scored open chain of `legCount + 1` airports (A→B→C…), no airport repeated. */
export interface CandidateChain {
  airports: Airport[];
  legs: ChainLeg[];
  totalDistanceNm: number;
  /** Summed vibe match across all legs (soft-rank key). */
  vibeScore: number;
}

export interface CandidateChainResult {
  chains: CandidateChain[];
  relaxed: RelaxationStep[];
}

/**
 * The multi-leg generalisation of {@link candidatePairs}: builds a pool of open
 * chains of `brief.legCount` legs (1 → identical to a single pair, wrapped as a
 * two-airport chain). Each leg is drawn from the SAME per-leg distance band, so
 * the whole chain fits the total time budget. Seeds come from the pair pipeline;
 * each seed is greedily extended from its current endpoint, never revisiting an
 * airport, and dead-end seeds (no legal next hop) are discarded. Relaxes vibe
 * then region, exactly like the pair pipeline, until enough chains survive.
 */
export function candidateChains(
  brief: Brief,
  index: AirportIndex,
  options: Partial<CandidatePairOptions> = {},
): CandidateChainResult {
  const opts = { ...DEFAULTS, ...options };
  const base = resolveBrief(brief);

  // Both ends pinned on a single hop: that route, wrapped as a two-stop chain.
  // With more legs the search is real again — the intermediate stops still have
  // to be found — so only the single-leg case short-circuits.
  if (base.originIdent && base.destinationIdent && base.legCount === 1) {
    const { pairs, relaxed } = pinnedRoute(brief, base, index) ?? {
      pairs: [],
      relaxed: [],
    };
    return { chains: pairs.map(asChain), relaxed };
  }

  // Arrival pinned, departure free: solve the mirror image and fly it backwards.
  if (!base.originIdent && base.destinationIdent) {
    const mirrored = mirrorBrief(brief, base.destinationIdent);
    const result = candidateChains(mirrored, index, options);
    return { chains: result.chains.map(reverseChain), relaxed: result.relaxed };
  }

  if (!base.distanceBand) return { chains: [], relaxed: [] };

  let lastChains: CandidateChain[] = [];
  let lastRelaxed: RelaxationStep[] = [];
  for (const step of relaxationLadder(base)) {
    lastChains = buildChains(step.constraints, index, opts, base.legCount);
    lastRelaxed = step.relaxed;
    if (lastChains.length >= opts.threshold) break;
  }

  return { chains: lastChains.slice(0, opts.limit), relaxed: lastRelaxed };
}

/** Extend each seed pair into a full chain, then soft-rank the chains. */
function buildChains(
  c: ResolvedConstraints,
  index: AirportIndex,
  opts: CandidatePairOptions,
  legCount: number,
): CandidateChain[] {
  const recent = new Set(opts.excludeRecent);
  const seeds = runPipeline(c, index, opts); // ranked, deduped leg-1 pairs
  // Both ends pinned on a multi-leg trip: the last hop is not a choice. Seeds
  // that can't reach it dead-end and the next one is tried, exactly as a seed
  // that runs out of onward airports does today.
  const finalStop = c.destinationIdent ? index.byIdent(c.destinationIdent) : undefined;
  // Tours accept best-effort chains ("around six legs") — but never when the
  // arrival is pinned, where a short chain wouldn't end on the named field.
  const minLegs = c.tour && !finalStop ? TOUR_MIN_LEGS : legCount;
  const chains: CandidateChain[] = [];
  for (const seed of seeds) {
    const chain = extendChain(seed, c, index, legCount, minLegs, recent, finalStop);
    if (chain) chains.push(chain);
    if (chains.length >= opts.limit) break;
  }

  // Soft rank: fewer recently-shown airports first (anti-repeat, counted across
  // the whole chain — origins repeat hardest on single-leg regenerates), then
  // fuller chains first (only tours vary in length), then vibe match desc,
  // shorter total first, then idents for determinism. Empty recency list →
  // every penalty 0 → identical order to before.
  const recencyPenalty = (chain: CandidateChain): number =>
    chain.airports.reduce((n, a) => n + (recent.has(a.ident) ? 1 : 0), 0);
  chains.sort(
    (a, b) =>
      recencyPenalty(a) - recencyPenalty(b) ||
      b.legs.length - a.legs.length ||
      b.vibeScore - a.vibeScore ||
      a.totalDistanceNm - b.totalDistanceNm ||
      a.airports[0]!.ident.localeCompare(b.airports[0]!.ident) ||
      last(a.airports).ident.localeCompare(last(b.airports).ident),
  );
  return chains;
}

/**
 * Greedily grow a seed pair to `legCount + 1` airports. From each endpoint, take
 * the best-ranked reachable destination not already in the chain. A dead end
 * before `minLegs` legs discards the seed (the caller tries the next one); at or
 * past `minLegs` the partial chain is kept — the tour case, where "around six
 * legs" beats a refusal. For non-tour trips `minLegs === legCount`, so a short
 * chain is never returned.
 */
function extendChain(
  seed: CandidatePair,
  c: ResolvedConstraints,
  index: AirportIndex,
  legCount: number,
  minLegs: number,
  recent: ReadonlySet<string>,
  finalStop?: Airport,
): CandidateChain | null {
  const airports: Airport[] = [seed.origin, seed.destination];
  const legs: ChainLeg[] = [
    { origin: seed.origin, destination: seed.destination, distanceNm: seed.distanceNm },
  ];
  const used = new Set<string>([seed.origin.ident, seed.destination.ident]);

  while (airports.length < legCount + 1) {
    const from = airports[airports.length - 1]!;
    // The last hop of a both-ends-pinned trip must land on the pinned field.
    const forced = finalStop && airports.length === legCount ? finalStop : undefined;
    const next = forced
      ? forcedHop(from, forced, c, used)
      : rankedDestinations(from, c, index, recent).find(
          (d) => !used.has(d.destination.ident),
        );
    if (!next) {
      if (!finalStop && legs.length >= minLegs) break; // good-enough tour
      return null; // this seed can't reach the requested length
    }
    used.add(next.destination.ident);
    airports.push(next.destination);
    legs.push({ origin: from, destination: next.destination, distanceNm: next.distanceNm });
  }

  return {
    airports,
    legs,
    totalDistanceNm: legs.reduce((sum, l) => sum + l.distanceNm, 0),
    vibeScore: legs.reduce(
      (sum, l) => sum + vibeScore(c.vibeTags, l.origin, l.destination),
      0,
    ),
  };
}

/**
 * The one hop onto a required final stop, or null if it isn't flyable from here
 * — unreachable in the band, already visited, or beyond the aircraft. Deliberately
 * skips the vibe filter: the pinned field is the pilot's choice, not a match.
 */
function forcedHop(
  from: Airport,
  destination: Airport,
  c: ResolvedConstraints,
  used: ReadonlySet<string>,
): { destination: Airport; distanceNm: number; vibeScore: number } | null {
  const band = c.distanceBand;
  if (!band || used.has(destination.ident)) return null;
  if (!passesAirportFilter(destination, c)) return null;
  const distanceNm = greatCircleNm(from, destination);
  if (distanceNm < band.minNm || distanceNm > band.maxNm) return null;
  return { destination, distanceNm, vibeScore: vibeScore(c.vibeTags, from, destination) };
}

/** Reachable, constraint-passing destinations from a fixed origin, ranked. */
function rankedDestinations(
  origin: Airport,
  c: ResolvedConstraints,
  index: AirportIndex,
  recent: ReadonlySet<string> = new Set(),
): { destination: Airport; distanceNm: number; vibeScore: number }[] {
  const band = c.distanceBand;
  if (!band) return [];

  const box = boundingBox(origin, band.maxNm);
  const out: { destination: Airport; distanceNm: number; vibeScore: number }[] = [];
  for (const d of index.withinBox(box, c.region)) {
    if (d.ident === origin.ident) continue;
    if (!passesAirportFilter(d, c)) continue;
    if (
      c.vibeTags.length > 0 &&
      !c.vibeTags.some((t) => d.vibe_tags.includes(t))
    ) {
      continue;
    }
    const dist = greatCircleNm(origin, d);
    if (dist < band.minNm || dist > band.maxNm) continue;
    out.push({ destination: d, distanceNm: dist, vibeScore: vibeScore(c.vibeTags, origin, d) });
  }

  // Prefer fresh next hops (anti-repeat) before vibe/distance; empty set → no-op.
  out.sort(
    (a, b) =>
      Number(recent.has(a.destination.ident)) -
        Number(recent.has(b.destination.ident)) ||
      b.vibeScore - a.vibeScore ||
      a.distanceNm - b.distanceNm ||
      a.destination.ident.localeCompare(b.destination.ident),
  );
  return out;
}

const last = <T>(arr: T[]): T => arr[arr.length - 1]!;

/**
 * Airport-level hard filter: runway length (paved-only for jets) and, for jet
 * categories, the instrument-procedure requirement. Shared by the origin pool,
 * the pair destination loop, and chain extension so no path can bypass it.
 */
function passesAirportFilter(a: Airport, c: ResolvedConstraints): boolean {
  const rwyFt = c.pavedRwyOnly ? a.longest_paved_rwy_ft : a.longest_rwy_ft;
  if (rwyFt < c.minRunwayFt) return false;
  if (c.ifrCapableOnly && !a.ifr_capable) return false;
  return true;
}

/**
 * The origins this pass may depart from.
 *
 * With a fixed departure the pool is exactly that airport — and the region
 * filter is deliberately bypassed for it. The pilot named the field; refusing
 * it because the region dial says "Europe" would silently return nothing
 * instead of flying them somewhere. Region still applies to destinations, so a
 * fixed origin turns that dial into a "fly me *to* here" filter. The runway /
 * instrument-procedure filter is NOT bypassed: an airliner still can't depart a
 * gravel strip (generateFlight pre-checks this to explain it properly).
 */
function originCandidates(
  c: ResolvedConstraints,
  index: AirportIndex,
  sampleSize: number,
): Airport[] {
  if (c.originIdent) {
    const fixed = index.byIdent(c.originIdent);
    return fixed && passesAirportFilter(fixed, c) ? [fixed] : [];
  }
  const pool = index.inRegion(c.region).filter((a) => passesAirportFilter(a, c));
  return sample(pool, sampleSize);
}

/** One pass of the hard-filter + distance-band + soft-rank pipeline. */
function runPipeline(
  c: ResolvedConstraints,
  index: AirportIndex,
  opts: CandidatePairOptions,
): CandidatePair[] {
  const band = c.distanceBand;
  if (!band) return []; // empty band (budget ≤ overhead) → no candidates

  const origins = originCandidates(c, index, opts.originSample);

  const recent = new Set(opts.excludeRecent);
  const pairs: CandidatePair[] = [];
  const seen = new Set<string>(); // collapse reciprocal/duplicate pairs

  for (const o of origins) {
    const box = boundingBox(o, band.maxNm);
    const dests = index.withinBox(box, c.region);
    for (const d of dests) {
      if (d.ident === o.ident) continue;
      if (!passesAirportFilter(d, c)) continue;
      // Vibe is a destination filter when requested (you fly *to* the character).
      if (
        c.vibeTags.length > 0 &&
        !c.vibeTags.some((t) => d.vibe_tags.includes(t))
      ) {
        continue;
      }
      const dist = greatCircleNm(o, d);
      if (dist < band.minNm || dist > band.maxNm) continue;

      const key =
        o.ident < d.ident ? `${o.ident}|${d.ident}` : `${d.ident}|${o.ident}`;
      if (seen.has(key)) continue;
      seen.add(key);

      pairs.push({
        origin: o,
        destination: d,
        distanceNm: dist,
        estBlockMin: estBlockMin(dist, c.aircraft),
        vibeScore: vibeScore(c.vibeTags, o, d),
      });
    }
  }

  // Soft rank: fewer recently-shown endpoints first (anti-repeat), then vibe
  // match desc, then nearer first, then ident for determinism. Recency leads so
  // fresh seeds get built into chains; with an empty list every penalty is 0 and
  // the vibe/distance keys decide exactly as before.
  const recencyPenalty = (p: CandidatePair): number =>
    (recent.has(p.origin.ident) ? 1 : 0) + (recent.has(p.destination.ident) ? 1 : 0);
  pairs.sort(
    (a, b) =>
      recencyPenalty(a) - recencyPenalty(b) ||
      b.vibeScore - a.vibeScore ||
      a.distanceNm - b.distanceNm ||
      a.origin.ident.localeCompare(b.origin.ident) ||
      a.destination.ident.localeCompare(b.destination.ident),
  );
  return pairs;
}

/** Count of requested vibe tags present across both endpoints. */
function vibeScore(tags: readonly string[], o: Airport, d: Airport): number {
  if (tags.length === 0) return 0;
  let n = 0;
  for (const t of tags) {
    if (o.vibe_tags.includes(t as Airport["vibe_tags"][number])) n++;
    if (d.vibe_tags.includes(t as Airport["vibe_tags"][number])) n++;
  }
  return n;
}

/** Deterministic even-stride sample so queries spread across the pool. */
function sample<T>(arr: readonly T[], n: number): T[] {
  if (arr.length <= n) return [...arr];
  const out: T[] = [];
  const stride = arr.length / n;
  for (let i = 0; i < n; i++) out.push(arr[Math.floor(i * stride)]!);
  return out;
}
