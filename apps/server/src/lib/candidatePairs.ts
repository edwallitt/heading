import type { AirportIndex } from "../data/airportIndex.js";
import {
  TIME_BAND_MINUTES,
  TOUR_MIN_LEGS,
  type Airport,
  type Brief,
  type CandidatePair,
  type DistanceBand,
  type RelaxationStep,
} from "../types.js";
import { estBlockMin } from "./blockTime.js";
import { boundingBox, greatCircleNm, initialBearingDeg } from "./geo.js";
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
  /**
   * Variety seed. When set, the origin sample is a seeded shuffle instead of
   * the even-stride slice, and ranking ties break by a seeded jitter instead of
   * alphabetical ident — so the same brief stops producing the same flight
   * every time. Same seed → same result (reproducible); omitted → the fully
   * deterministic legacy order (tests, CLI harnesses). Never changes WHICH
   * candidates qualify — only how ties among them are ordered.
   */
  seed?: number;
}

const DEFAULTS: CandidatePairOptions = {
  threshold: 3,
  limit: 10,
  originSample: 60,
  excludeRecent: [],
};

export type { RelaxationStep } from "../types.js";

/**
 * Chains per departure airport before further seeds from it are deferred
 * (see buildChains). 3 of a 30-chain pool → at least ten origins when the
 * search has them.
 */
const MAX_CHAINS_PER_ORIGIN = 3;

/**
 * Weights of the soft-rank score (#5 of the Dec 2026 review). Higher score
 * ranks first, after the strict tiers (anti-repeat; tour fullness; hop
 * geometry), which stay lexicographic because they're promises, not tastes.
 *
 *  - vibe: per vibe-matching endpoint beyond the gate (the gate already makes
 *    every destination match, so this mostly rewards a matching origin).
 *  - interest: per point of airport interest (0–1 each, see airportInterest).
 *  - fit: per unit of band-fit error, normalised so 0 = band centre and
 *    1 = band edge.
 *
 * Previously vibe strictly outranked fit, so a 1-point-better vibe match won
 * even on the band edge. Calibrated with `eval-ranking` (see feature-ideas #29).
 */
const SCORE_WEIGHTS = { vibe: 0.5, interest: 0.25, fit: 1 } as const;

/**
 * How interesting an airport is to fly to, 0–1, from data the bake already
 * carries: curated notable fields score 1; otherwise surrounding terrain
 * (up to 0.5 at 8,000 ft of relief) plus a little for coast and islands.
 * Deliberately mild — it nudges, it doesn't override the brief.
 */
export function airportInterest(a: Airport): number {
  if (a.vibe_tags.includes("notable")) return 1;
  let s = Math.min(a.relief_ft / 8000, 0.5);
  if (a.vibe_tags.includes("coastal")) s += 0.15;
  if (a.vibe_tags.includes("oceanic")) s += 0.15;
  return Math.min(s, 1);
}

/** Band-fit error normalised to the band: 0 at the centre, 1 at an edge. */
function fitError(distanceNm: number, band: DistanceBand): number {
  return bandFit(distanceNm, band) / ((band.maxNm - band.minNm) / 2);
}

/**
 * Soft-rank score for one hop or pair: vibe + interest of the given stops −
 * fit error. Pass the stops whose interest should count (both ends of a seed
 * pair; only the destination of an extension hop, whose origin is fixed).
 */
function legScore(
  vibe: number,
  stops: readonly Airport[],
  distanceNm: number,
  band: DistanceBand,
): number {
  const interest = stops.reduce((s, a) => s + airportInterest(a), 0);
  return (
    SCORE_WEIGHTS.vibe * vibe +
    SCORE_WEIGHTS.interest * interest -
    SCORE_WEIGHTS.fit * fitError(distanceNm, band)
  );
}

/**
 * Whole-chain score on the same scale as a single pair's {@link legScore}:
 * vibe per leg, interest as twice the mean stop interest (a pair's two ends),
 * and the MEAN per-leg fit error. (Fitting the total distance against
 * `legs × centre` let a long leg and a short one cancel — which the beam
 * search duly found.)
 */
function chainScore(chain: CandidateChain, band: DistanceBand): number {
  const n = chain.legs.length;
  const interest =
    (2 * chain.airports.reduce((s, a) => s + airportInterest(a), 0)) / chain.airports.length;
  const fit = chain.legs.reduce((s, l) => s + fitError(l.distanceNm, band), 0) / n;
  return (
    (SCORE_WEIGHTS.vibe * chain.vibeScore) / n +
    SCORE_WEIGHTS.interest * interest -
    SCORE_WEIGHTS.fit * fit
  );
}

/**
 * Above this share of the origin pool carrying the vibe, vibe-aware origin
 * sampling is skipped (see vibeReachableOrigins) — dense vibes don't need it
 * and pay for it in latency.
 */
const DENSE_VIBE_SHARE = 0.25;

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

  const { results, relaxed } = relaxUntil(base, opts.threshold, (c) =>
    runPipeline(c, index, opts),
  );
  return { pairs: results.slice(0, opts.limit), relaxed };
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

/**
 * Walk the relaxation ladder until `run` yields at least `threshold` results,
 * reporting what was bent. Shared by the pair and chain pipelines; the last
 * rung's (possibly thin) results are kept — an honest best effort.
 */
function relaxUntil<T>(
  base: ResolvedConstraints,
  threshold: number,
  run: (c: ResolvedConstraints) => T[],
): { results: T[]; relaxed: RelaxationStep[]; rung: number } {
  let results: T[] = [];
  let relaxed: RelaxationStep[] = [];
  const ladder = relaxationLadder(base);
  let rung = 0;
  for (; rung < ladder.length; rung++) {
    results = run(ladder[rung]!.constraints);
    relaxed = ladder[rung]!.relaxed;
    if (results.length >= threshold) break;
  }
  return { results, relaxed, rung: Math.min(rung, ladder.length - 1) };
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
  /**
   * What this chain needed relaxed to qualify. Set by `candidateChains`; a
   * backfilled chain carries more steps than the pool's primary rung, and the
   * flight reports the picked chain's own steps. Absent → use the pool's.
   */
  relaxed?: RelaxationStep[];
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
 *
 * Backfill: when that rung yields fewer than `limit` chains, the pool is topped
 * up from the looser rungs, appended after (so they never outrank a stricter
 * chain) and marked with their own `relaxed` steps. A rare vibe used to leave
 * the model 3–5 choices and "Generate again" cycling them; now it gets the
 * strict matches first and honest near-misses after. `relaxed` on the result
 * stays the primary rung's — what the pool as a whole had to bend.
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

  const run = (c: ResolvedConstraints): CandidateChain[] =>
    buildChains(c, index, opts, base.legCount);
  const { results, relaxed, rung } = relaxUntil(base, opts.threshold, run);

  const chains = results.slice(0, opts.limit);
  const seen = new Set(chains.map(chainKey));
  for (const step of relaxationLadder(base).slice(rung + 1)) {
    if (chains.length >= opts.limit) break;
    for (const c of run(step.constraints)) {
      if (chains.length >= opts.limit) break;
      const key = chainKey(c);
      if (seen.has(key)) continue;
      seen.add(key);
      chains.push(c);
    }
  }
  // Label each chain by what it actually bends, not by the rung that found it:
  // a looser rung can still return chains that meet the full brief (a pinned
  // route whose only middle stops are in-region walks the whole ladder anyway).
  const labelled = chains.map((c) => ({ ...c, relaxed: chainRelaxation(c, base) }));
  return {
    chains: labelled,
    relaxed: labelled.length > 0 ? commonSteps(labelled) : relaxed,
  };
}

/**
 * The relaxation steps a chain really needed, judged by the same predicates
 * the strict rung filters with: region applies to the departure (originCandidates)
 * and every destination (destinationsInBand); the vibe applies to destinations
 * only — you fly *to* the character. Pinned endpoints are exempt from both, as
 * they are in the pipeline (originCandidates, forcedHop).
 */
function chainRelaxation(
  chain: CandidateChain,
  base: ResolvedConstraints,
): RelaxationStep[] {
  const pinned = new Set([base.originIdent, base.destinationIdent].filter(Boolean));
  const steps: RelaxationStep[] = [];
  const vibeMissed =
    base.vibeTags.length > 0 &&
    chain.legs.some(
      (l) =>
        !pinned.has(l.destination.ident) &&
        !base.vibeTags.some((t) => l.destination.vibe_tags.includes(t)),
    );
  if (vibeMissed) steps.push("dropped_vibe");
  const regionMissed =
    base.region !== "anywhere" &&
    chain.airports.some((a) => !pinned.has(a.ident) && a.region !== base.region);
  if (regionMissed) steps.push("widened_region");
  return steps;
}

/** Steps every chain in the pool needed — what the pool as a whole bent. */
function commonSteps(chains: readonly CandidateChain[]): RelaxationStep[] {
  const [first, ...rest] = chains;
  return (first?.relaxed ?? []).filter((s) => rest.every((c) => c.relaxed?.includes(s)));
}

/** Identity of a chain's route, either direction (A→B→C ≡ C→B→A). */
function chainKey(c: CandidateChain): string {
  const fwd = c.airports.map((a) => a.ident).join("|");
  const rev = [...c.airports].reverse().map((a) => a.ident).join("|");
  return fwd < rev ? fwd : rev;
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
  const extend = (seed: CandidatePair): CandidateChain | null =>
    extendChain(seed, c, index, {
      legCount,
      minLegs,
      recent,
      ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
      ...(finalStop ? { finalStop } : {}),
    });

  // Soft per-origin cap: seeds arrive ranked, and one dense origin (an Alpine
  // field with dozens of mountain neighbours, all scoring vibe 2) used to fill
  // the whole pool on its own. Past the cap a seed is deferred, not dropped —
  // deferred seeds are extended only if the pool would otherwise come up
  // short, so the pool never shrinks. A pinned departure (or the mirrored
  // pinned arrival) is every chain's origin, so the cap doesn't apply.
  const cap = c.originIdent ? Infinity : MAX_CHAINS_PER_ORIGIN;
  const perOrigin = new Map<string, number>();
  const deferred: CandidatePair[] = [];
  const chains: CandidateChain[] = [];
  for (const seed of seeds) {
    if (chains.length >= opts.limit) break;
    const n = perOrigin.get(seed.origin.ident) ?? 0;
    if (n >= cap) {
      deferred.push(seed);
      continue;
    }
    const chain = extend(seed);
    if (!chain) continue;
    chains.push(chain);
    perOrigin.set(seed.origin.ident, n + 1);
  }
  for (const seed of deferred) {
    if (chains.length >= opts.limit) break;
    const chain = extend(seed);
    if (chain) chains.push(chain);
  }

  // Soft rank: fewer recently-shown airports first (anti-repeat, counted across
  // the whole chain — origins repeat hardest on single-leg regenerates), then
  // fuller chains first (only tours vary in length), then the weighted score
  // (per-leg vibe + mean stop interest − fit of the total distance against the
  // chain's own band-centre target, normalised per leg so chains of any length
  // compare), seeded jitter, idents. Empty recency list and no seed → fully
  // deterministic order. Fit is quantised like bandFit, so equal-length chains
  // of equal-fit legs stay tied.
  const band = c.distanceBand;
  const score = new Map<CandidateChain, number>();
  for (const chain of chains) score.set(chain, band ? chainScore(chain, band) : 0);
  const recencyPenalty = (chain: CandidateChain): number =>
    chain.airports.reduce((n, a) => n + (recent.has(a.ident) ? 1 : 0), 0);
  const chainJitter = (chain: CandidateChain): number =>
    jitter(opts.seed, chain.airports.map((a) => a.ident).join("|"));
  chains.sort(
    (a, b) =>
      recencyPenalty(a) - recencyPenalty(b) ||
      b.legs.length - a.legs.length ||
      score.get(b)! - score.get(a)! ||
      chainJitter(a) - chainJitter(b) ||
      a.airports[0]!.ident.localeCompare(b.airports[0]!.ident) ||
      last(a.airports).ident.localeCompare(last(b.airports).ident),
  );
  return chains;
}

/**
 * Partial routes kept per step of chain extension. 1 reproduces the old greedy
 * builder exactly (same ordering keys); 3 lets a slightly worse next stop win
 * when it leads to a better — or any — complete route.
 */
const BEAM_WIDTH = 3;

/** A partial chain under construction, with its accumulated hop geometry. */
interface PartialChain {
  airports: Airport[];
  legs: ChainLeg[];
  /** Summed hop geometry penalties (reversals, doubling back). */
  geometry: number;
}

/**
 * Grow a seed pair to `legCount + 1` airports by beam search: at each step
 * every kept partial route is extended by its best few next stops, and the
 * best {@link BEAM_WIDTH} partials survive — ranked by the same keys as a
 * single hop (anti-repeat, then geometry, then the weighted chain score), so a
 * width of 1 is exactly the old greedy builder.
 *
 * Pinned arrival: the last hop is forced, and the stop before it is chosen
 * only among fields that can reach the arrival (lookahead) — greedy choice
 * there used to strand whole seeds. A route that runs out of next stops
 * before `minLegs` is dropped; at or past it (tours only — for other trips
 * `minLegs === legCount`) the best such partial is kept: "around six legs"
 * beats a refusal. Null when no route of acceptable length exists.
 */
function extendChain(
  seed: CandidatePair,
  c: ResolvedConstraints,
  index: AirportIndex,
  opts: {
    legCount: number;
    minLegs: number;
    recent: ReadonlySet<string>;
    /** Variety seed for hop tie-breaks (see CandidatePairOptions.seed). */
    seed?: number;
    /** Pinned arrival: the last hop must land here (both-ends multi-leg). */
    finalStop?: Airport;
  },
): CandidateChain | null {
  const { legCount, minLegs, recent, seed: rngSeed, finalStop } = opts;
  const band = c.distanceBand;
  if (!band) return null;

  const toChain = (p: PartialChain): CandidateChain => ({
    airports: p.airports,
    legs: p.legs,
    totalDistanceNm: p.legs.reduce((sum, l) => sum + l.distanceNm, 0),
    vibeScore: p.legs.reduce(
      (sum, l) => sum + vibeScore(c.vibeTags, l.origin, l.destination),
      0,
    ),
  });
  const recency = (p: PartialChain): number =>
    p.airports.reduce((n, a) => n + (recent.has(a.ident) ? 1 : 0), 0);
  const routeKey = (p: PartialChain): string => p.airports.map((a) => a.ident).join("|");
  const rank = (ps: PartialChain[]): PartialChain[] => {
    const score = new Map(ps.map((p) => [p, chainScore(toChain(p), band)]));
    return ps.sort(
      (a, b) =>
        recency(a) - recency(b) ||
        a.geometry - b.geometry ||
        score.get(b)! - score.get(a)! ||
        jitter(rngSeed, routeKey(a)) - jitter(rngSeed, routeKey(b)) ||
        routeKey(a).localeCompare(routeKey(b)),
    );
  };

  let beam: PartialChain[] = [
    {
      airports: [seed.origin, seed.destination],
      legs: [{ origin: seed.origin, destination: seed.destination, distanceNm: seed.distanceNm }],
      geometry: 0,
    },
  ];
  // Partials that dead-ended at an acceptable tour length, best kept last.
  const stranded: PartialChain[] = [];

  while (beam.length > 0 && beam[0]!.airports.length < legCount + 1) {
    const next: PartialChain[] = [];
    for (const p of beam) {
      const from = last(p.airports);
      const used = new Set(p.airports.map((a) => a.ident));
      const placing = p.airports.length; // index of the stop being chosen
      let hops: { destination: Airport; distanceNm: number; geometry: number }[];
      if (finalStop && placing === legCount) {
        // The last hop of a both-ends-pinned trip must land on the pinned field.
        const hop = forcedHop(from, finalStop, c, used);
        hops = hop ? [{ ...hop, geometry: 0 }] : [];
      } else {
        const arrivedBy = last(p.legs);
        const lookahead = finalStop && placing === legCount - 1;
        hops = rankedDestinations(from, c, index, {
          recent,
          seed: rngSeed,
          prevTrackDeg: initialBearingDeg(arrivedBy.origin, arrivedBy.destination),
          priorStops: p.airports.slice(0, -1),
        })
          .filter((d) => !used.has(d.destination.ident))
          .filter(
            (d) =>
              !lookahead ||
              forcedHop(d.destination, finalStop!, c, new Set([...used, d.destination.ident])) !==
                null,
          )
          .slice(0, BEAM_WIDTH);
      }
      if (hops.length === 0) {
        if (!finalStop && p.legs.length >= minLegs) stranded.push(p); // good-enough tour
        continue;
      }
      for (const h of hops) {
        next.push({
          airports: [...p.airports, h.destination],
          legs: [...p.legs, { origin: from, destination: h.destination, distanceNm: h.distanceNm }],
          geometry: p.geometry + h.geometry,
        });
      }
    }
    beam = rank(next).slice(0, BEAM_WIDTH);
  }

  if (beam.length > 0) return toChain(beam[0]!);
  // No full-length route: the longest acceptable partial, best-ranked among those.
  const longest = Math.max(...stranded.map((p) => p.legs.length), 0);
  const best = rank(stranded.filter((p) => p.legs.length === longest))[0];
  return best ? toChain(best) : null;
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

/**
 * Chain-hop geometry, so the ranking can keep a growing chain shaped like a
 * journey rather than a scribble. Both fields are optional: seed-pair callers
 * (no chain yet) simply omit them.
 */
interface HopContext {
  recent: ReadonlySet<string>;
  seed?: number;
  /** Track of the leg that arrived here (° true) — reversal reference. */
  prevTrackDeg?: number;
  /** Earlier stops of the chain; hops landing near one are demoted. */
  priorStops?: readonly Airport[];
}

/** A destination qualifying from a fixed origin, with its soft-rank inputs. */
interface DestinationCandidate {
  destination: Airport;
  distanceNm: number;
  vibeScore: number;
}

/**
 * Every destination qualifying from a fixed origin under the current
 * constraints: bounding-box prefilter, hard airport filter, the vibe gate
 * (a destination filter when requested — you fly *to* the character), then the
 * exact great-circle band check. Unranked. THE single qualification path,
 * shared by the pair pipeline and chain extension, so a destination cannot
 * qualify in one and not the other.
 */
function destinationsInBand(
  origin: Airport,
  c: ResolvedConstraints,
  index: AirportIndex,
): DestinationCandidate[] {
  const band = c.distanceBand;
  if (!band) return [];

  const box = boundingBox(origin, band.maxNm);
  const out: DestinationCandidate[] = [];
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
  return out;
}

/** Reachable, constraint-passing destinations from a fixed origin, ranked. */
function rankedDestinations(
  origin: Airport,
  c: ResolvedConstraints,
  index: AirportIndex,
  ctx: HopContext = { recent: new Set() },
): (DestinationCandidate & { geometry: number })[] {
  const band = c.distanceBand;
  if (!band) return [];
  const candidates = destinationsInBand(origin, c, index);

  // Geometry penalty (soft, never a filter): +1 for a hop that flies back the
  // way the chain came (>90° off the arriving track), +1 for one landing
  // within half the band floor of an earlier stop. Keeps tours pressing on
  // instead of zigzagging — but a penalised hop is still flyable when it's all
  // that's left, so no new dead ends.
  const nearPriorNm = band.minNm / 2;
  const geometryPenalty = (d: Airport): number => {
    let penalty = 0;
    if (ctx.prevTrackDeg !== undefined) {
      const track = initialBearingDeg(origin, d);
      const turn = Math.abs(((track - ctx.prevTrackDeg + 540) % 360) - 180);
      if (turn > 90) penalty += 1;
    }
    if (ctx.priorStops?.some((s) => greatCircleNm(d, s) < nearPriorNm)) penalty += 1;
    return penalty;
  };

  // Fresh next hops first (anti-repeat), then journey-shaped ones, then the
  // weighted score (vibe + destination interest − band-fit error; the origin
  // is fixed, so only the destination's interest counts), seeded jitter,
  // ident. Every optional signal degrades to 0. Each candidate carries its
  // geometry penalty so the chain beam can accumulate it.
  const out = candidates.map((d) => ({ ...d, geometry: geometryPenalty(d.destination) }));
  const score = new Map<Airport, number>();
  for (const d of out) {
    score.set(d.destination, legScore(d.vibeScore, [d.destination], d.distanceNm, band));
  }
  out.sort(
    (a, b) =>
      Number(ctx.recent.has(a.destination.ident)) -
        Number(ctx.recent.has(b.destination.ident)) ||
      a.geometry - b.geometry ||
      score.get(b.destination)! - score.get(a.destination)! ||
      jitter(ctx.seed, a.destination.ident) - jitter(ctx.seed, b.destination.ident) ||
      a.destination.ident.localeCompare(b.destination.ident),
  );
  return out;
}

const last = <T>(arr: T[]): T => arr[arr.length - 1]!;

/** Every airport ident appearing across a set of chains, deduped. */
export function chainIdents(chains: readonly CandidateChain[]): string[] {
  return [...new Set(chains.flatMap((c) => c.airports.map((a) => a.ident)))];
}

/**
 * Pick a geographically diverse slate from a ranked chain pool, for the model
 * to choose among. The top-ranked chain always leads (it's also the
 * algorithmic fallback), then greedy max-novelty selection: each round takes
 * the chain adding the most unseen countries, breaking ties by origin
 * separation from the slate so far (capped, so intra-country spread counts
 * without dwarfing a new country), then by rank. Turns "the ten best-by-one-
 * metric near-clones" into a portfolio the model's taste can actually act on.
 * Strictness outranks novelty: each round draws only from the least-relaxed
 * chains left, so a backfilled near-miss never displaces an exact match.
 * Deterministic for a given input order.
 */
export function diverseSlate(
  chains: CandidateChain[],
  size: number,
): CandidateChain[] {
  if (chains.length <= size) return [...chains];

  // Stops every chain shares are pinned endpoints: they say nothing about how
  // alike two chains are, and can't spread the slate. Separation is measured
  // at each chain's first stop of its own (the departure, unless pinned).
  const common = commonStops(chains);
  const freeStop = (c: CandidateChain): Airport =>
    c.airports.find((a) => !common.has(a.ident)) ?? c.airports[0]!;
  const overlapsSlate = (c: CandidateChain): boolean =>
    slate.some((s) => sharedOwnStops(c, s, common) >= MAX_SHARED_STOPS);

  const slate: CandidateChain[] = [chains[0]!];
  const countries = new Set(chains[0]!.airports.map((a) => a.iso_country));
  const rest = chains.slice(1);
  const depth = (c: CandidateChain): number => c.relaxed?.length ?? 0;

  while (slate.length < size && rest.length > 0) {
    const tier = Math.min(...rest.map(depth));
    // Near-duplicates (a shifted window of a corridor already on the slate)
    // sit out while the tier still has a genuinely different chain.
    const fresh = new Set(rest.filter((c) => depth(c) === tier && !overlapsSlate(c)));
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < rest.length; i++) {
      const candidate = rest[i]!;
      if (depth(candidate) !== tier) continue;
      if (fresh.size > 0 && !fresh.has(candidate)) continue;
      const newCountries = new Set(
        candidate.airports.map((a) => a.iso_country).filter((x) => !countries.has(x)),
      ).size;
      const minSepNm = Math.min(
        ...slate.map((s) => greatCircleNm(freeStop(candidate), freeStop(s))),
      );
      // A new country outweighs any separation; separation is capped so two
      // new-country candidates rank by countries, then rank order (ties keep
      // the earlier, higher-ranked chain via the strict `>`).
      const score = newCountries * 1000 + Math.min(minSepNm, 500);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    const chosen = rest.splice(bestIdx, 1)[0]!;
    for (const a of chosen.airports) countries.add(a.iso_country);
    slate.push(chosen);
  }
  return slate;
}

/**
 * Two slate chains sharing this many stops of their own (pinned endpoints
 * aside) are near-duplicates: the same corridor, shifted or reversed.
 */
const MAX_SHARED_STOPS = 2;

/** Idents present in every chain of the pool (the pinned endpoints, if any). */
function commonStops(chains: readonly CandidateChain[]): Set<string> {
  const [first, ...rest] = chains;
  if (!first || rest.length === 0) return new Set();
  return new Set(
    first.airports
      .map((a) => a.ident)
      .filter((id) => rest.every((c) => c.airports.some((a) => a.ident === id))),
  );
}

/** Stops two chains share, not counting the pool-wide common ones. */
function sharedOwnStops(
  a: CandidateChain,
  b: CandidateChain,
  common: ReadonlySet<string>,
): number {
  const bIds = new Set(b.airports.map((x) => x.ident));
  return a.airports.filter((x) => !common.has(x.ident) && bIds.has(x.ident)).length;
}

/**
 * Stable per-candidate tie-break jitter: a 32-bit FNV-1a hash of the candidate
 * key mixed with the seed. A hash (not a PRNG stream) so the value depends only
 * on (seed, key) — never on visit order — which keeps sorts consistent and the
 * whole pipeline reproducible per seed. No seed → 0 for everything, so the
 * jitter key vanishes and the legacy alphabetical tie-break decides.
 */
function jitter(seed: number | undefined, key: string): number {
  if (seed === undefined) return 0;
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Small deterministic PRNG (mulberry32) for the seeded origin shuffle. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded Fisher–Yates sample: shuffle a copy, take the first `n`. */
function seededSample<T>(arr: readonly T[], n: number, seed: number): T[] {
  const out = [...arr];
  const rng = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.slice(0, n);
}

/** Middle of the distance band — the "ideal" leg length for the time dial. */
const bandCentre = (band: { minNm: number; maxNm: number }): number =>
  (band.minNm + band.maxNm) / 2;

/**
 * Quantise a distance delta to 0.1 NM so floating-point noise between
 * genuinely-equal candidates can't decide an order — real ties must fall
 * through to the jitter/ident keys. Shared by every band-fit ranking key.
 */
const quantiseNm = (nm: number): number => Math.round(nm * 10) / 10;

/** Distance from the band centre — the ranking's "how well does this leg fit
 * the time dial" key. Nearer the centre beats merely shorter: sorting by raw
 * distance systematically undershot the requested flying time. */
function bandFit(distanceNm: number, band: { minNm: number; maxNm: number }): number {
  return quantiseNm(Math.abs(distanceNm - bandCentre(band)));
}

/**
 * Why an airport fails the hard airport-level filter, or null if it passes.
 *
 * The kinds mirror the checks: no paved runway at all (jet categories),
 * a longest (qualifying) runway below the aircraft minimum, or no (proxied)
 * published instrument procedures. `rwyFt` rides along so a refusal can quote
 * the actual number. Exported for `generateFlight`'s pinned-endpoint check —
 * one function decides, so the pipeline and the refusal prose cannot diverge.
 */
export type AirportFilterFailure =
  | { kind: "no_paved_runway" }
  | { kind: "short_runway"; rwyFt: number }
  | { kind: "no_instrument_procedures" };

export function airportFilterFailure(
  a: Airport,
  c: ResolvedConstraints,
): AirportFilterFailure | null {
  const rwyFt = c.pavedRwyOnly ? a.longest_paved_rwy_ft : a.longest_rwy_ft;
  if (rwyFt < c.minRunwayFt) {
    return c.pavedRwyOnly && a.longest_paved_rwy_ft === 0
      ? { kind: "no_paved_runway" }
      : { kind: "short_runway", rwyFt };
  }
  if (c.ifrCapableOnly && !a.ifr_capable) {
    return { kind: "no_instrument_procedures" };
  }
  return null;
}

/**
 * Airport-level hard filter: runway length (paved-only for jets) and, for jet
 * categories, the instrument-procedure requirement. Shared by the origin pool,
 * the pair destination loop, and chain extension so no path can bypass it.
 */
function passesAirportFilter(a: Airport, c: ResolvedConstraints): boolean {
  return airportFilterFailure(a, c) === null;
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
  opts: CandidatePairOptions,
): Airport[] {
  if (c.originIdent) {
    const fixed = index.byIdent(c.originIdent);
    return fixed && passesAirportFilter(fixed, c) ? [fixed] : [];
  }
  const pool = index.inRegion(c.region).filter((a) => passesAirportFilter(a, c));
  // Seeded: a shuffled sample, so successive briefs draw different corners of
  // the pool. Unseeded: the legacy even-stride slice (fully deterministic).
  const n = opts.originSample;
  const pick = (arr: readonly Airport[], k: number): Airport[] =>
    opts.seed === undefined ? sample(arr, k) : seededSample(arr, k, opts.seed);
  if (c.vibeTags.length === 0) return pick(pool, n);

  // With a vibe, the vibe gates *destinations* — so a random origin with no
  // tagged field in range is a wasted draw. For a sparse vibe (notable, ~50
  // fields worldwide) most draws were, and the pool came up thin. Draw first
  // from origins that can reach a match, then top up from the rest so a small
  // reachable set still yields a full sample (the relaxation ladder and
  // backfill see the same pool size as before).
  const reachable = vibeReachableOrigins(pool, c, index);
  const primary = pick(reachable, n);
  if (primary.length >= n) return primary;
  const taken = new Set(primary.map((a) => a.ident));
  const rest = pool.filter((a) => !taken.has(a.ident));
  return [...primary, ...pick(rest, n - primary.length)];
}

/**
 * The subset of `pool` (order kept) with at least one vibe-matching,
 * filter-passing destination inside the distance band — found by searching
 * outward from each tagged field rather than from every origin, since tagged
 * fields are the scarce side.
 */
function vibeReachableOrigins(
  pool: readonly Airport[],
  c: ResolvedConstraints,
  index: AirportIndex,
): Airport[] {
  const band = c.distanceBand;
  if (!band) return [];
  const targets = index
    .inRegion(c.region)
    .filter(
      (a) => passesAirportFilter(a, c) && c.vibeTags.some((t) => a.vibe_tags.includes(t)),
    );
  // Dense vibe (hub is ~73% of the jet pool, coastal ~27% of all fields): a
  // uniform draw already lands near a match, and the search costs O(targets ×
  // region) — ~850 ms for a worldwide long-haul hub brief. Return everything
  // so sampling stays uniform.
  if (targets.length > pool.length * DENSE_VIBE_SHARE) return [...pool];
  const reach = new Set<string>();
  for (const t of targets) {
    for (const o of index.withinBox(boundingBox(t, band.maxNm), c.region)) {
      const d = greatCircleNm(t, o);
      if (d >= band.minNm && d <= band.maxNm) reach.add(o.ident);
    }
  }
  return pool.filter((a) => reach.has(a.ident));
}

/** One pass of the hard-filter + distance-band + soft-rank pipeline. */
function runPipeline(
  c: ResolvedConstraints,
  index: AirportIndex,
  opts: CandidatePairOptions,
): CandidatePair[] {
  const band = c.distanceBand;
  if (!band) return []; // empty band (budget ≤ overhead) → no candidates

  const origins = originCandidates(c, index, opts);

  const recent = new Set(opts.excludeRecent);
  const pairs: CandidatePair[] = [];
  const seen = new Set<string>(); // collapse reciprocal/duplicate pairs

  for (const o of origins) {
    for (const { destination: d, distanceNm, vibeScore: vs } of destinationsInBand(o, c, index)) {
      const key =
        o.ident < d.ident ? `${o.ident}|${d.ident}` : `${d.ident}|${o.ident}`;
      if (seen.has(key)) continue;
      seen.add(key);

      pairs.push({
        origin: o,
        destination: d,
        distanceNm,
        estBlockMin: estBlockMin(distanceNm, c.aircraft),
        vibeScore: vs,
      });
    }
  }

  // Soft rank: fewer recently-shown endpoints first (anti-repeat), then the
  // weighted score (vibe + interest of both ends − band-fit error, which
  // measures from the band CENTRE — honouring the time dial, not just
  // "shortest in band"), then seeded jitter for variety, then ident for
  // determinism. Recency leads so fresh seeds get built into chains; with an
  // empty list and no seed the order is fully deterministic.
  const recencyPenalty = (p: CandidatePair): number =>
    (recent.has(p.origin.ident) ? 1 : 0) + (recent.has(p.destination.ident) ? 1 : 0);
  const pairJitter = (p: CandidatePair): number =>
    jitter(opts.seed, `${p.origin.ident}|${p.destination.ident}`);
  const score = new Map<CandidatePair, number>();
  for (const p of pairs) {
    score.set(p, legScore(p.vibeScore, [p.origin, p.destination], p.distanceNm, band));
  }
  pairs.sort(
    (a, b) =>
      recencyPenalty(a) - recencyPenalty(b) ||
      score.get(b)! - score.get(a)! ||
      pairJitter(a) - pairJitter(b) ||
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
