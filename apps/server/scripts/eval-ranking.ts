/**
 * Offline ranking evaluation: runs a fixed grid of briefs × seeds through the
 * exact pool → slate path `generateFlight` uses (candidateChains at POOL_LIMIT,
 * then diverseSlate at SLATE_SIZE) and reports what the model would get to
 * choose from. Deterministic, no network, no model calls — weather demotion
 * and the reroll are deliberately out of scope.
 *
 *   pnpm --filter @heading/server eval-ranking
 *   pnpm --filter @heading/server eval-ranking --save .out/eval-baseline.json
 *   pnpm --filter @heading/server eval-ranking --compare .out/eval-baseline.json
 *   pnpm --filter @heading/server eval-ranking --filter mountain
 *
 * Columns (means over seeds unless noted):
 *   pool    chains in the ranked pool (min over seeds in brackets)
 *   orig    distinct departures in the slate
 *   ctry    distinct countries in the slate
 *   vibe%   slate legs landing on a field with the brief's vibe ("—" for any)
 *   notbl%  slate chains touching a curated notable field
 *   fit     leg distance from band centre, as a fraction of half-width (0 best)
 *   bkfl%   slate chains backfilled from a looser relaxation rung
 *   tops    distinct top-ranked chains (the fallback pick) across seeds
 *   stops   distinct airports across the slate
 *   ovlp    slate chain pairs sharing ≥ 2 stops, pinned ends aside (0 best)
 *   relaxed how many seeds' pools relaxed each step
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { POOL_LIMIT, SLATE_SIZE } from "../src/ai/generateFlight.js";
import { airportIndex } from "../src/data/index.js";
import { candidateChains, diverseSlate } from "../src/lib/candidatePairs.js";
import { resolveBrief } from "../src/lib/resolveBrief.js";
import type { Brief } from "../src/types.js";
import { parseBrief } from "./lib/parseBrief.js";
import { mean, meanOrNull, runMetrics, summarise, type BriefSummary } from "./lib/rankingMetrics.js";

const SEEDS = [1, 2, 3, 4, 5];

/** One grid entry: a parseBrief spec plus the flags it can't express. */
interface GridEntry {
  spec: string;
  tour?: boolean;
  origin?: string;
  destination?: string;
}

/**
 * The fixed brief grid. Covers every vibe, aircraft, a spread of regions, multi-
 * leg, a tour, and pinned departures. Append freely — but changing an existing
 * entry breaks comparison against saved baselines (labels are the join key).
 */
const GRID: GridEntry[] = [
  { spec: "small_prop,45min,europe,any,any" },
  { spec: "small_prop,1hr,europe,mountain,any" },
  { spec: "small_prop,1hr,north_america,mountain,any" },
  { spec: "small_prop,1hr,asia,mountain,any" },
  { spec: "small_prop,1hr,south_america,mountain,any" },
  { spec: "small_prop,45min,europe,coastal,any" },
  { spec: "small_prop,45min,oceania,coastal,any" },
  { spec: "small_prop,45min,europe,notable,any" },
  { spec: "small_prop,1hr,europe,urban,any" },
  { spec: "small_prop,2hr,caribbean,oceanic,any" },
  { spec: "small_prop,1hr,africa,any,any" },
  { spec: "small_prop,2hr,europe,any,any,2" },
  { spec: "small_prop,45min,europe,coastal,any", tour: true },
  { spec: "small_prop,1hr,europe,mountain,any", tour: true },
  { spec: "small_prop,1hr,europe,any,any", origin: "LOWI" },
  { spec: "turboprop,2hr,europe,mountain,any" },
  { spec: "turboprop,2hr,north_america,notable,any" },
  { spec: "turboprop,1hr,caribbean,oceanic,any" },
  { spec: "turboprop,3-5hr,africa,any,any,2" },
  { spec: "regional_jet,2hr,europe,hub,any" },
  { spec: "regional_jet,2hr,anywhere,notable,any" },
  { spec: "regional_jet,3-5hr,asia,any,any" },
  { spec: "airliner,2hr,europe,any,any" },
  { spec: "airliner,3-5hr,north_america,hub,any" },
  { spec: "airliner,long_haul,anywhere,oceanic,any" },
  { spec: "airliner,3-5hr,europe,notable,any" },
  { spec: "airliner,2hr,europe,any,any", origin: "EGLL" },
  // Dense vibes worldwide — the expensive path for vibe-aware origin sampling.
  { spec: "airliner,long_haul,anywhere,hub,any" },
  { spec: "regional_jet,3-5hr,anywhere,coastal,any" },
  { spec: "small_prop,1hr,anywhere,mountain,any" },
  // Multi-leg with both ends pinned — the greedy builder's weak spot (a middle
  // stop that can't reach the arrival kills the seed) — plus more chain briefs.
  { spec: "small_prop,2hr,europe,any,any,2", origin: "EGKB", destination: "LFOB" },
  { spec: "small_prop,3-5hr,europe,any,any,3", origin: "EGKB", destination: "EHAM" },
  { spec: "turboprop,3-5hr,europe,any,any,3", origin: "LOWI", destination: "LFMN" },
  { spec: "small_prop,3-5hr,north_america,mountain,any,3" },
  { spec: "turboprop,1hr,caribbean,oceanic,any", tour: true },
  // Pinned arrival (solved mirrored) and a sparse-vibe long-haul brief —
  // relaxation-label and slate-overlap coverage (Dec 2026).
  { spec: "small_prop,2hr,europe,mountain,any,2", destination: "LOWI" },
  { spec: "airliner,long_haul,caribbean,hub,any" },
];

/**
 * Tag audit truth set. The pipeline metrics above take the vibe tags on trust
 * (vibe% only checks the filter honours them), so this checks the tags
 * themselves against fields whose character isn't in doubt.
 */
const TAG_TRUTH: { tag: "mountain"; yes: string[]; no: string[] }[] = [
  {
    tag: "mountain",
    // Alpine valleys, canyon/ski fields, Himalaya/Andes, terrain-hemmed coasts.
    yes: [
      "LOWI", "LSGS", "LSZA", "LOWS", "LIPB", "LFLJ", "LSZS", "LFLB", "LOWK", "LIMW",
      "KASE", "KEGE", "KTEX", "KJAC", "NZQN", "VQPR", "VNLK", "SPZO", "SEQM", "LPMA", "LFKC",
    ],
    // High but flat: plateaus and plains the old elevation proxy tagged.
    no: ["FAOR", "KAMA", "KLBB", "KCYS", "LEVD", "LEMD", "LEZG"],
  },
];

function printTagAudit(): void {
  console.log("\ntag audit:");
  for (const { tag, yes, no } of TAG_TRUTH) {
    const has = (id: string): boolean => airportIndex.byIdent(id)?.vibe_tags.includes(tag) ?? false;
    const missed = yes.filter((id) => !has(id));
    const wrong = no.filter(has);
    console.log(
      `  ${tag}: ${yes.length - missed.length}/${yes.length} known fields tagged` +
        (missed.length ? ` (missed ${missed.join(",")})` : "") +
        `; ${wrong.length}/${no.length} counter-examples tagged` +
        (wrong.length ? ` (${wrong.join(",")})` : ""),
    );
  }
}

function labelOf(e: GridEntry): string {
  return (
    e.spec +
    (e.tour ? " +tour" : "") +
    (e.origin ? ` @${e.origin}` : "") +
    (e.destination ? ` →${e.destination}` : "")
  );
}

function briefOf(e: GridEntry): Brief {
  return {
    ...parseBrief(e.spec),
    ...(e.tour ? { tour: true } : {}),
    ...(e.origin ? { origin: e.origin } : {}),
    ...(e.destination ? { destination: e.destination } : {}),
  };
}

function evaluate(e: GridEntry): BriefSummary {
  const brief = briefOf(e);
  const band = resolveBrief(brief).distanceBand;
  const runs = SEEDS.map((seed) => {
    const { chains, relaxed } = candidateChains(brief, airportIndex, {
      limit: POOL_LIMIT,
      seed,
    });
    const slate = diverseSlate(chains, SLATE_SIZE);
    return runMetrics({ brief, band, pool: chains, slate, relaxed });
  });
  return summarise(labelOf(e), runs);
}

// ── formatting ──────────────────────────────────────────────────────────────

const pct = (x: number | null): string => (x === null ? "—" : `${Math.round(x * 100)}`);
const num = (x: number | null, dp = 1): string => (x === null ? "—" : x.toFixed(dp));

function relaxedText(s: BriefSummary): string {
  const short: Record<string, string> = { dropped_vibe: "vibe", widened_region: "region", exceeded_time: "time" };
  return Object.entries(s.relaxedCounts)
    .map(([k, n]) => `${short[k] ?? k}×${n}`)
    .join(" ");
}

function row(cells: string[], widths: number[]): string {
  return cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ");
}

const HEAD = ["brief", "pool", "orig", "ctry", "vibe%", "notbl%", "fit", "bkfl%", "tops", "stops", "ovlp", "relaxed"];
const WIDTHS = [48, 9, 5, 5, 6, 7, 5, 6, 5, 6, 5, 0];

function printTable(summaries: BriefSummary[]): void {
  console.log(row(HEAD, WIDTHS));
  for (const s of summaries) {
    console.log(
      row(
        [
          s.label,
          `${num(s.meanPool)} (${s.minPool})`,
          num(s.meanSlateOrigins),
          num(s.meanSlateCountries),
          pct(s.meanVibeHit),
          pct(s.meanNotable),
          num(s.meanBandFit, 2),
          pct(s.meanBackfilled ?? null),
          `${s.distinctTops ?? "—"}/${s.runs}`,
          num(s.meanDistinctStops ?? null),
          num(s.meanOverlapPairs ?? null),
          " " + relaxedText(s),
        ],
        WIDTHS,
      ),
    );
  }
  const thin = summaries.filter((s) => s.minPool < SLATE_SIZE).length;
  console.log(
    `\noverall: mean pool ${num(mean(summaries.map((s) => s.meanPool)))}, ` +
      `slate origins ${num(mean(summaries.map((s) => s.meanSlateOrigins)))}, ` +
      `vibe ${pct(meanOrNull(summaries.map((s) => s.meanVibeHit)))}%, ` +
      `notable ${pct(mean(summaries.map((s) => s.meanNotable)))}%, ` +
      `fit ${num(meanOrNull(summaries.map((s) => s.meanBandFit)), 2)}; ` +
      `${thin}/${summaries.length} briefs can leave the slate under ${SLATE_SIZE} chains`,
  );
}

function printComparison(current: BriefSummary[], baseline: BriefSummary[]): void {
  const byLabel = new Map(baseline.map((s) => [s.label, s]));
  const delta = (a: number | null, b: number | null, scale = 1, dp = 1): string => {
    if (a === null || b === null) return "—";
    const d = (a - b) * scale;
    if (Math.abs(d) < 10 ** -dp / 2) return "·";
    return `${d > 0 ? "+" : ""}${d.toFixed(dp)}`;
  };
  console.log("\nΔ vs baseline (current − baseline):");
  const W = [48, 6, 8, 5, 6, 7, 6, 6, 5, 6, 6, 0];
  console.log(
    row(["brief", "pool", "minpool", "orig", "vibe%", "notbl%", "fit", "bkfl%", "tops", "stops", "ovlp", "relaxed"], W),
  );
  for (const s of current) {
    const b = byLabel.get(s.label);
    if (!b) {
      console.log(row([s.label, "new"], [48, 6]));
      continue;
    }
    console.log(
      row(
        [
          s.label,
          delta(s.meanPool, b.meanPool),
          delta(s.minPool, b.minPool, 1, 0),
          delta(s.meanSlateOrigins, b.meanSlateOrigins),
          delta(s.meanVibeHit, b.meanVibeHit, 100, 0),
          delta(s.meanNotable, b.meanNotable, 100, 0),
          delta(s.meanBandFit, b.meanBandFit, 1, 2),
          delta(s.meanBackfilled ?? 0, b.meanBackfilled ?? 0, 100, 0),
          delta(s.distinctTops ?? null, b.distinctTops ?? null, 1, 0),
          delta(s.meanDistinctStops ?? null, b.meanDistinctStops ?? null),
          delta(s.meanOverlapPairs ?? null, b.meanOverlapPairs ?? null),
          relaxedText(s) === relaxedText(b) ? " ·" : ` ${relaxedText(b) || "∅"} → ${relaxedText(s) || "∅"}`,
        ],
        W,
      ),
    );
  }
}

// ── main ────────────────────────────────────────────────────────────────────

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

const filter = argValue("--filter");
const grid = filter ? GRID.filter((e) => labelOf(e).includes(filter)) : GRID;
const started = Date.now();
const summaries = grid.map(evaluate);

console.log(
  `\nranking eval — ${grid.length} briefs × ${SEEDS.length} seeds, pool ${POOL_LIMIT} → slate ${SLATE_SIZE}\n`,
);
printTable(summaries);
printTagAudit();

const comparePath = argValue("--compare");
if (comparePath) {
  printComparison(summaries, JSON.parse(readFileSync(comparePath, "utf8")) as BriefSummary[]);
}

const savePath = argValue("--save");
if (savePath) {
  mkdirSync(dirname(savePath), { recursive: true });
  writeFileSync(savePath, JSON.stringify(summaries, null, 2) + "\n");
  console.log(`\nsaved → ${savePath}`);
}
console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
