/**
 * Pure quality metrics for one candidate pool + the slate drawn from it — the
 * measuring stick for ranking changes (see scripts/eval-ranking.ts). No IO, no
 * model calls: given the same chains, the same numbers.
 */
import type { CandidateChain } from "../../src/lib/candidatePairs.js";
import type { Brief, DistanceBand, RelaxationStep } from "../../src/types.js";

/** Metrics for one (brief, seed) run. */
export interface RunMetrics {
  /** Chains in the ranked pool (≤ POOL_LIMIT). */
  pool: number;
  /** Chains in the diverse slate the model sees (≤ SLATE_SIZE). */
  slate: number;
  /** Distinct departure airports across the pool. */
  poolOrigins: number;
  /** Distinct departure airports across the slate. */
  slateOrigins: number;
  /** Distinct countries touched by the slate. */
  slateCountries: number;
  /**
   * Share of slate legs whose destination carries the brief's vibe tag (the
   * pipeline's own definition: you fly *to* the character). Null for "any".
   */
  vibeHit: number | null;
  /** Share of slate chains touching at least one curated notable field. */
  notable: number;
  /**
   * Mean slate-leg distance from the band centre, as a fraction of the band's
   * half-width: 0 = dead centre, 1 = on the band edge. Null without a band.
   */
  bandFit: number | null;
  /** Share of slate chains backfilled from a looser rung than the pool's. */
  backfilled: number;
  /** The slate's top chain (the algorithmic fallback), as a route key; "" if empty. */
  topRoute: string;
  /** Distinct airports across the slate's chains. */
  distinctStops: number;
  /**
   * Slate chain pairs sharing ≥ 2 stops — near-duplicates the model can't
   * really choose between. Stops common to every chain (pinned endpoints)
   * don't count, or a both-ends-pinned slate would be all "overlap".
   */
  overlapPairs: number;
  relaxed: RelaxationStep[];
}

/** Compute the metrics for one pool and its slate. */
export function runMetrics(input: {
  brief: Brief;
  band: DistanceBand | null;
  pool: readonly CandidateChain[];
  slate: readonly CandidateChain[];
  relaxed: readonly RelaxationStep[];
}): RunMetrics {
  const { brief, band, pool, slate, relaxed } = input;
  const legs = slate.flatMap((c) => c.legs);

  const vibe = brief.vibe;
  const vibeHit =
    vibe === "any" || legs.length === 0
      ? null
      : share(legs, (l) => l.destination.vibe_tags.includes(vibe));

  const bandFit =
    band && legs.length > 0
      ? mean(
          legs.map((l) => {
            const centre = (band.minNm + band.maxNm) / 2;
            const half = (band.maxNm - band.minNm) / 2;
            return Math.abs(l.distanceNm - centre) / half;
          }),
        )
      : null;

  return {
    pool: pool.length,
    slate: slate.length,
    poolOrigins: distinct(pool.map((c) => c.airports[0]!.ident)),
    slateOrigins: distinct(slate.map((c) => c.airports[0]!.ident)),
    slateCountries: distinct(slate.flatMap((c) => c.airports.map((a) => a.iso_country))),
    vibeHit,
    notable: slate.length === 0 ? 0 : share(slate, touchesNotable),
    bandFit,
    backfilled:
      slate.length === 0
        ? 0
        : share(slate, (c) => (c.relaxed?.length ?? 0) > relaxed.length),
    topRoute: slate[0]?.airports.map((a) => a.ident).join(">") ?? "",
    distinctStops: distinct(slate.flatMap((c) => c.airports.map((a) => a.ident))),
    overlapPairs: overlapPairs(slate),
    relaxed: [...relaxed],
  };
}

/** Chain pairs sharing ≥ 2 stops, ignoring stops every chain has. */
function overlapPairs(slate: readonly CandidateChain[]): number {
  const sets = slate.map((c) => new Set(c.airports.map((a) => a.ident)));
  const common = sets.length > 1
    ? [...sets[0]!].filter((id) => sets.every((s) => s.has(id)))
    : [];
  const own = sets.map((s) => [...s].filter((id) => !common.includes(id)));
  let n = 0;
  for (let i = 0; i < own.length; i++) {
    for (let j = i + 1; j < own.length; j++) {
      if (own[i]!.filter((id) => sets[j]!.has(id)).length >= 2) n++;
    }
  }
  return n;
}

/** Per-brief aggregate over several seeds. */
export interface BriefSummary {
  label: string;
  runs: number;
  meanPool: number;
  minPool: number;
  meanSlateOrigins: number;
  meanSlateCountries: number;
  meanVibeHit: number | null;
  meanNotable: number;
  meanBandFit: number | null;
  /** Optional so baselines saved before backfill existed still load. */
  meanBackfilled?: number;
  /**
   * Distinct top chains across the seeds — "does Generate again change the
   * fallback pick?" Equal to `runs` is full variety. Optional for old baselines.
   */
  distinctTops?: number;
  /** Mean distinct slate stops. Optional for old baselines. */
  meanDistinctStops?: number;
  /** Mean near-duplicate slate pairs (lower is better). Optional for old baselines. */
  meanOverlapPairs?: number;
  /** How many runs relaxed each step, e.g. { dropped_vibe: 2 }. */
  relaxedCounts: Partial<Record<RelaxationStep, number>>;
}

/** Fold one brief's per-seed runs into a summary. */
export function summarise(label: string, runs: readonly RunMetrics[]): BriefSummary {
  const relaxedCounts: Partial<Record<RelaxationStep, number>> = {};
  for (const r of runs) {
    for (const step of r.relaxed) relaxedCounts[step] = (relaxedCounts[step] ?? 0) + 1;
  }
  return {
    label,
    runs: runs.length,
    meanPool: mean(runs.map((r) => r.pool)),
    minPool: Math.min(...runs.map((r) => r.pool)),
    meanSlateOrigins: mean(runs.map((r) => r.slateOrigins)),
    meanSlateCountries: mean(runs.map((r) => r.slateCountries)),
    meanVibeHit: meanOrNull(runs.map((r) => r.vibeHit)),
    meanNotable: mean(runs.map((r) => r.notable)),
    meanBandFit: meanOrNull(runs.map((r) => r.bandFit)),
    meanBackfilled: mean(runs.map((r) => r.backfilled)),
    distinctTops: distinct(runs.map((r) => r.topRoute).filter((t) => t !== "")),
    meanDistinctStops: mean(runs.map((r) => r.distinctStops)),
    meanOverlapPairs: mean(runs.map((r) => r.overlapPairs)),
    relaxedCounts,
  };
}

const touchesNotable = (c: CandidateChain): boolean =>
  c.airports.some((a) => a.vibe_tags.includes("notable"));

const distinct = (xs: readonly string[]): number => new Set(xs).size;

function share<T>(xs: readonly T[], pred: (x: T) => boolean): number {
  return xs.filter(pred).length / xs.length;
}

/** Arithmetic mean; 0 for an empty list. */
export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** Mean of the non-null values, or null when every value is null. */
export function meanOrNull(xs: readonly (number | null)[]): number | null {
  const present = xs.filter((x): x is number => x !== null);
  return present.length === 0 ? null : mean(present);
}
