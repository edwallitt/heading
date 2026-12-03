import { describe, expect, it } from "vitest";
import type { CandidateChain } from "../../src/lib/candidatePairs.js";
import type { Airport, Brief, VibeTag } from "../../src/types.js";
import { mean, meanOrNull, runMetrics, summarise } from "./rankingMetrics.js";

function airport(ident: string, country: string, tags: VibeTag[] = []): Airport {
  return {
    ident,
    name: ident,
    type: "small_airport",
    iso_country: country,
    region: "europe",
    lat: 0,
    lon: 0,
    elev_ft: 0,
    longest_rwy_ft: 3000,
    longest_paved_rwy_ft: 3000,
    ifr_capable: false,
    rwy_headings: [],
    rwy_lighted: false,
    rwy_surface: "asphalt",
    freqs: [],
    relief_ft: 0,
    mag_var_deg: 0,
    vibe_tags: tags,
  };
}

/** A chain through `stops` with the given per-leg distances. */
function chain(stops: Airport[], dists: number[]): CandidateChain {
  return {
    airports: stops,
    legs: dists.map((d, i) => ({ origin: stops[i]!, destination: stops[i + 1]!, distanceNm: d })),
    totalDistanceNm: dists.reduce((s, d) => s + d, 0),
    vibeScore: 0,
  };
}

const brief = (vibe: Brief["vibe"]): Brief => ({
  aircraft: "small_prop",
  timeBand: "1hr",
  region: "europe",
  vibe,
  rules: "any",
  legCount: 1,
});

const A = airport("AAAA", "FR");
const B = airport("BBBB", "FR", ["mountain"]);
const C = airport("CCCC", "CH", ["mountain", "notable"]);
const D = airport("DDDD", "IT");

describe("runMetrics", () => {
  const pool = [chain([A, B], [100]), chain([A, D], [80]), chain([C, D], [120])];
  const slate = [pool[0]!, pool[2]!];
  const band = { minNm: 80, maxNm: 120 };

  it("counts pool/slate size, origins and countries", () => {
    const m = runMetrics({ brief: brief("any"), band, pool, slate, relaxed: [] });
    expect(m.pool).toBe(3);
    expect(m.slate).toBe(2);
    expect(m.poolOrigins).toBe(2); // AAAA, CCCC
    expect(m.slateOrigins).toBe(2);
    expect(m.slateCountries).toBe(3); // FR, CH, IT
  });

  it("scores vibe hits on leg destinations only, null for 'any'", () => {
    expect(runMetrics({ brief: brief("any"), band, pool, slate, relaxed: [] }).vibeHit).toBeNull();
    // Slate legs land on BBBB (mountain) and DDDD (not) — the mountain origin
    // CCCC doesn't count: the vibe is a destination filter.
    expect(
      runMetrics({ brief: brief("mountain"), band, pool, slate, relaxed: [] }).vibeHit,
    ).toBe(0.5);
  });

  it("measures notable share and band fit as a fraction of half-width", () => {
    const m = runMetrics({ brief: brief("any"), band, pool, slate, relaxed: [] });
    expect(m.notable).toBe(0.5); // only the CCCC chain
    // 100 NM is dead centre (0), 120 NM is the edge (1) → mean 0.5.
    expect(m.bandFit).toBe(0.5);
    expect(runMetrics({ brief: brief("any"), band: null, pool, slate, relaxed: [] }).bandFit).toBeNull();
  });

  it("counts slate chains relaxed beyond the pool's rung as backfilled", () => {
    const strict = { ...pool[0]!, relaxed: [] };
    const loose = { ...pool[2]!, relaxed: ["dropped_vibe" as const] };
    const m = runMetrics({ brief: brief("mountain"), band, pool, slate: [strict, loose], relaxed: [] });
    expect(m.backfilled).toBe(0.5);
  });

  it("degrades cleanly on an empty pool", () => {
    const m = runMetrics({ brief: brief("mountain"), band, pool: [], slate: [], relaxed: [] });
    expect(m).toMatchObject({ pool: 0, slate: 0, vibeHit: null, notable: 0, bandFit: null });
  });
});

describe("summarise", () => {
  it("averages runs and tallies relaxation steps", () => {
    const base = runMetrics({ brief: brief("mountain"), band: null, pool: [], slate: [], relaxed: [] });
    const s = summarise("x", [
      { ...base, pool: 10, vibeHit: 1, relaxed: ["dropped_vibe"] },
      { ...base, pool: 20, vibeHit: null, relaxed: ["dropped_vibe", "widened_region"] },
    ]);
    expect(s.meanPool).toBe(15);
    expect(s.minPool).toBe(10);
    expect(s.meanVibeHit).toBe(1);
    expect(s.relaxedCounts).toEqual({ dropped_vibe: 2, widened_region: 1 });
    expect(s.distinctTops).toBe(0); // both empty slates
    expect(summarise("y", [{ ...base, topRoute: "A>B" }, { ...base, topRoute: "A>B" }, { ...base, topRoute: "C>D" }]).distinctTops).toBe(2);
  });
});

describe("mean helpers", () => {
  it("handle empty and all-null inputs", () => {
    expect(mean([])).toBe(0);
    expect(meanOrNull([null, null])).toBeNull();
    expect(meanOrNull([1, null, 3])).toBe(2);
  });
});
