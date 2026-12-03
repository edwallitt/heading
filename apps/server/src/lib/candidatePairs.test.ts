import { describe, expect, it } from "vitest";
import { buildAirportIndex } from "../data/airportIndex.js";
import { resolveBrief } from "./resolveBrief.js";
import {
  TOUR_LEG_COUNT,
  TOUR_MIN_LEGS,
  type Airport,
  type Brief,
  type Region,
  type VibeTag,
} from "../types.js";
import {
  airportInterest,
  candidateChains,
  candidatePairs,
  diverseSlate,
  type CandidateChain,
} from "./candidatePairs.js";

/**
 * A line of airports along a meridian, each ~100 NM apart (1° lat ≈ 60 NM).
 * For turboprop @ 45 min the band is ~88–120 NM, so only *adjacent* airports
 * pair — a line of 4 yields exactly 3 pairs.
 */
function line(
  prefix: string,
  region: Region,
  count: number,
  vibe: VibeTag[] = [],
): Airport[] {
  const out: Airport[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      ident: `${prefix}${i}`,
      name: `${prefix} ${i}`,
      type: "medium_airport",
      iso_country: "XX",
      region,
      lat: 50 + i * (100 / 60),
      lon: 0,
      elev_ft: 0,
      longest_rwy_ft: 5000,
      longest_paved_rwy_ft: 5000,
      ifr_capable: true,
      rwy_headings: [],
      rwy_lighted: false,
      rwy_surface: "asphalt",
      freqs: [],
      relief_ft: 0,
      mag_var_deg: 0,
      vibe_tags: [...vibe],
    });
  }
  return out;
}

const brief = (over: Partial<Brief>): Brief => ({
  aircraft: "turboprop",
  timeBand: "45min",
  region: "europe",
  vibe: "any",
  rules: "VFR",
  legCount: 1,
  ...over,
});

describe("candidatePairs relaxation order", () => {
  it("returns pairs with no relaxation when the full brief is satisfiable", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const result = candidatePairs(brief({}), index);
    expect(result.relaxed).toEqual([]);
    expect(result.pairs.length).toBe(3);
  });

  it("drops vibe first when the vibe filter starves the pool", () => {
    // 4 European airports, none tagged → vibe=mountain yields 0 pairs.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const result = candidatePairs(brief({ vibe: "mountain" }), index);
    expect(result.relaxed).toEqual(["dropped_vibe"]);
    expect(result.pairs.length).toBe(3);
  });

  it("widens region when the region is empty (no vibe to drop)", () => {
    // Nothing in Europe; the satisfiable line lives in Asia.
    const index = buildAirportIndex(line("AS", "asia", 4));
    const result = candidatePairs(brief({ region: "europe", vibe: "any" }), index);
    expect(result.relaxed).toEqual(["widened_region"]);
    expect(result.pairs.length).toBe(3);
  });

  it("applies drop-vibe THEN widen-region in order when both are needed", () => {
    const index = buildAirportIndex(line("AS", "asia", 4, ["mountain"]));
    const result = candidatePairs(
      brief({ region: "europe", vibe: "mountain" }),
      index,
    );
    expect(result.relaxed).toEqual(["dropped_vibe", "widened_region"]);
    expect(result.pairs.length).toBe(3);
  });

  it("returns no pairs (best-effort) for an empty distance band", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const result = candidatePairs(
      brief({ aircraft: "airliner", timeBand: "20min" }),
      index,
    );
    expect(result.pairs).toEqual([]);
    expect(result.relaxed).toEqual([]); // nothing reachable, nothing relaxed
  });
});

describe("candidatePairs soft ranking", () => {
  it("ranks pairs with more vibe matches first (no relaxation)", () => {
    // A line of 4, ~100 NM apart, with B,C,D... mixed tags. Vibe=mountain keeps
    // pairs whose destination is mountainous; vibeScore counts matches across
    // both endpoints, so an all-mountain pair (score 2) outranks a one-sided one.
    const mk = (ident: string, i: number, vibe: VibeTag[]): Airport => ({
      ident,
      name: ident,
      type: "medium_airport",
      iso_country: "XX",
      region: "europe",
      lat: 50 + i * (100 / 60),
      lon: 0,
      elev_ft: 0,
      longest_rwy_ft: 5000,
      longest_paved_rwy_ft: 5000,
      ifr_capable: true,
      rwy_headings: [],
      rwy_lighted: false,
      rwy_surface: "asphalt",
      freqs: [],
      relief_ft: 0,
      mag_var_deg: 0,
      vibe_tags: vibe,
    });
    const index = buildAirportIndex([
      mk("AAAA", 0, ["mountain"]),
      mk("BBBB", 1, ["mountain"]),
      mk("CCCC", 2, []),
      mk("DDDD", 3, ["mountain"]),
    ]);
    const result = candidatePairs(brief({ vibe: "mountain" }), index);
    expect(result.relaxed).toEqual([]); // 3 pairs qualify → no relaxation
    expect(result.pairs.length).toBe(3);
    expect(result.pairs[0]!.vibeScore).toBe(2); // AAAA↔BBBB, both mountain
    const top = [result.pairs[0]!.origin.ident, result.pairs[0]!.destination.ident];
    expect(top.sort()).toEqual(["AAAA", "BBBB"]);
  });

  // The operational vibes ("hub", "oceanic") are plain airport tags, so they must
  // flow through the same destination filter as the scenery ones with no
  // special-casing anywhere in the pipeline.
  it.each(["hub", "oceanic"] as const)(
    "filters destinations by the %s operational vibe",
    (vibe) => {
      const mk = (ident: string, i: number, vibe_tags: VibeTag[]): Airport => ({
        ident,
        name: ident,
        type: "medium_airport",
        iso_country: "XX",
        region: "europe",
        lat: 50 + i * (100 / 60),
        lon: 0,
        elev_ft: 0,
        longest_rwy_ft: 5000,
        longest_paved_rwy_ft: 5000,
        ifr_capable: true,
        rwy_headings: [],
        rwy_lighted: false,
        rwy_surface: "asphalt",
        freqs: [],
        relief_ft: 0,
        mag_var_deg: 0,
        vibe_tags,
      });
      const index = buildAirportIndex([
        mk("AAAA", 0, [vibe]),
        mk("BBBB", 1, [vibe]),
        mk("CCCC", 2, []),
        mk("DDDD", 3, [vibe]),
      ]);
      const result = candidatePairs(brief({ vibe }), index);
      expect(result.relaxed).toEqual([]);
      // Every destination carries the tag; the untagged CCCC is never a target.
      for (const p of result.pairs) {
        expect(p.destination.vibe_tags).toContain(vibe);
      }
      expect(result.pairs.map((p) => p.destination.ident)).not.toContain("CCCC");
    },
  );
});

/**
 * A meridian line spaced `stepNm` apart. For turboprop @ 3–5 hr the per-leg band
 * is ~354–479 NM (legCount 2) / ~212–287 NM (legCount 3), so a ~416 NM step lets
 * adjacent airports chain two legs but not three (a 3rd hop would exceed range of
 * the shorter 3-leg band from these positions).
 */
function spacedLine(prefix: string, count: number, stepNm: number): Airport[] {
  const stepDeg = stepNm / 60;
  return Array.from({ length: count }, (_, i) => ({
    ident: `${prefix}${i}`,
    name: `${prefix} ${i}`,
    type: "medium_airport",
    iso_country: "XX",
    region: "europe" as Region,
    lat: 40 + i * stepDeg,
    lon: 0,
    elev_ft: 0,
    longest_rwy_ft: 5000,
    longest_paved_rwy_ft: 5000,
    ifr_capable: true,
    rwy_headings: [],
    rwy_lighted: false,
    rwy_surface: "asphalt",
    freqs: [],
    relief_ft: 0,
    mag_var_deg: 0,
    vibe_tags: [] as VibeTag[],
  }));
}

describe("jet airport hard filters", () => {
  /**
   * A meridian line spaced 220 NM apart: regional jet @ 1hr has a per-leg band
   * of ~187–253 NM, so only adjacent airports pair. All airports are jet-ready
   * unless overridden.
   */
  const jetAirport = (
    ident: string,
    i: number,
    over: Partial<Airport> = {},
  ): Airport => ({
    ident,
    name: ident,
    type: "medium_airport",
    iso_country: "XX",
    region: "europe",
    lat: 40 + i * (220 / 60),
    lon: 0,
    elev_ft: 0,
    longest_rwy_ft: 9000,
    longest_paved_rwy_ft: 9000,
    ifr_capable: true,
    rwy_headings: [],
    rwy_lighted: false,
    rwy_surface: "asphalt",
    freqs: [],
    relief_ft: 0,
    mag_var_deg: 0,
    vibe_tags: [],
    ...over,
  });
  const jetBrief = brief({
    aircraft: "regional_jet",
    timeBand: "1hr",
    rules: "IFR",
  });

  const identsIn = (pairs: { origin: Airport; destination: Airport }[]) =>
    new Set(pairs.flatMap((p) => [p.origin.ident, p.destination.ident]));

  it("excludes airports whose only long runway is unpaved", () => {
    const index = buildAirportIndex([
      jetAirport("AAAA", 0),
      jetAirport("BBBB", 1),
      // 9000 ft, but grass — passes the old any-surface check, must fail now.
      jetAirport("GRAS", 2, { longest_paved_rwy_ft: 0 }),
      jetAirport("CCCC", 3),
    ]);
    const { pairs } = candidatePairs(jetBrief, index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(identsIn(pairs)).not.toContain("GRAS");
  });

  it("excludes airports whose paved runway is under the jet minimum", () => {
    const index = buildAirportIndex([
      jetAirport("AAAA", 0),
      jetAirport("BBBB", 1),
      // Longest runway 9000 ft grass, paved only 5500 ft < 6000 ft minimum.
      jetAirport("SHRT", 2, { longest_paved_rwy_ft: 5500 }),
      jetAirport("CCCC", 3),
    ]);
    const { pairs } = candidatePairs(jetBrief, index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(identsIn(pairs)).not.toContain("SHRT");
  });

  it("excludes airports without instrument procedures for jet categories", () => {
    const index = buildAirportIndex([
      jetAirport("AAAA", 0),
      jetAirport("BBBB", 1),
      jetAirport("NIFR", 2, { ifr_capable: false }),
      jetAirport("CCCC", 3),
    ]);
    const { pairs } = candidatePairs(jetBrief, index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(identsIn(pairs)).not.toContain("NIFR");
  });

  it("keeps chain extension legs on jet-capable airports too", () => {
    // 2-leg chain must route A→B→C, never through the grass field at slot 2.
    const index = buildAirportIndex([
      jetAirport("AAAA", 0),
      jetAirport("BBBB", 1),
      jetAirport("GRAS", 2, { longest_paved_rwy_ft: 0 }),
      jetAirport("CCCC", 2.05), // near GRAS, jet-capable alternative
    ]);
    const { chains } = candidateChains(
      brief({ aircraft: "regional_jet", timeBand: "2hr", rules: "IFR", legCount: 2 }),
      index,
    );
    for (const chain of chains) {
      expect(chain.airports.map((a) => a.ident)).not.toContain("GRAS");
    }
  });

  it("still allows unpaved, non-IFR strips for prop categories", () => {
    // Turboprop (VFR, no paved/IFR requirement) on 5000 ft grass strips.
    const grassStrips = line("EU", "europe", 4).map((a) => ({
      ...a,
      longest_paved_rwy_ft: 0,
      ifr_capable: false,
      rwy_surface: "grass" as const,
    }));
    const { pairs } = candidatePairs(brief({}), buildAirportIndex(grassStrips));
    expect(pairs.length).toBe(3);
  });
});

describe("candidateChains", () => {
  it("legCount=1 mirrors candidatePairs (each chain is one two-airport leg)", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const b = brief({ vibe: "any", legCount: 1 });
    const { chains } = candidateChains(b, index);
    const { pairs } = candidatePairs(b, index);

    expect(chains.length).toBe(pairs.length);
    for (const chain of chains) {
      expect(chain.airports.length).toBe(2);
      expect(chain.legs.length).toBe(1);
    }
  });

  it("legCount=2 builds open 3-airport chains with no airport repeated", () => {
    const index = buildAirportIndex(spacedLine("EU", 3, 416));
    const { chains } = candidateChains(
      brief({ timeBand: "3-5hr", vibe: "any", legCount: 2 }),
      index,
    );

    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.airports.length).toBe(3);
      expect(chain.legs.length).toBe(2);
      const idents = chain.airports.map((a) => a.ident);
      expect(new Set(idents).size).toBe(3); // no revisits
      // legs are contiguous: each leg starts where the previous ended
      expect(chain.legs[0]!.destination.ident).toBe(chain.legs[1]!.origin.ident);
      expect(chain.totalDistanceNm).toBeCloseTo(
        chain.legs[0]!.distanceNm + chain.legs[1]!.distanceNm,
        6,
      );
    }
  });

  it("returns no chains when the leg count can't be reached from the pool", () => {
    // Only two airports → a 3-leg chain (4 airports) is impossible.
    const index = buildAirportIndex(spacedLine("EU", 2, 416));
    const { chains } = candidateChains(
      brief({ timeBand: "3-5hr", vibe: "any", legCount: 3 }),
      index,
    );
    expect(chains.length).toBe(0);
  });
});

describe("server-side anti-repeat (#3)", () => {
  it("empty excludeRecent leaves the ranking byte-for-byte unchanged", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const b = brief({});
    const baseline = candidatePairs(b, index);
    const withEmpty = candidatePairs(b, index, { excludeRecent: [] });
    const key = (r: typeof baseline) =>
      r.pairs.map((p) => `${p.origin.ident}->${p.destination.ident}`);
    expect(key(withEmpty)).toEqual(key(baseline));
  });

  it("demotes chains touching a recent airport below fresh ones", () => {
    // 4 airports in a line: pairs are EU0↔EU1, EU1↔EU2, EU2↔EU3. The top pair
    // by distance/ident is EU0↔EU1; marking EU0 recent should sink any pair
    // that uses it beneath the fully-fresh EU1↔EU2 / EU2↔EU3 pairs.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs } = candidatePairs(brief({}), index, {
      excludeRecent: ["EU0"],
    });
    const top = pairs[0]!;
    expect([top.origin.ident, top.destination.ident]).not.toContain("EU0");
  });

  it("surfaces a fresh chain even when recent airports top the raw ranking", () => {
    // Vibe=mountain: AAAA↔BBBB is the best pair (vibeScore 2) and would win
    // outright. Mark both recent → the one-sided-fresh mountain pair (CCCC↔DDDD,
    // DDDD mountain) must lead despite its lower vibe score. Freshness wins the
    // tier; vibe still orders within it.
    const mk = (ident: string, i: number, vibe: VibeTag[]): Airport => ({
      ident,
      name: ident,
      type: "medium_airport",
      iso_country: "XX",
      region: "europe",
      lat: 50 + i * (100 / 60),
      lon: 0,
      elev_ft: 0,
      longest_rwy_ft: 5000,
      longest_paved_rwy_ft: 5000,
      ifr_capable: true,
      rwy_headings: [],
      rwy_lighted: false,
      rwy_surface: "asphalt",
      freqs: [],
      relief_ft: 0,
      mag_var_deg: 0,
      vibe_tags: vibe,
    });
    const index = buildAirportIndex([
      mk("AAAA", 0, ["mountain"]),
      mk("BBBB", 1, ["mountain"]),
      mk("CCCC", 2, []),
      mk("DDDD", 3, ["mountain"]),
    ]);
    const { pairs } = candidatePairs(brief({ vibe: "mountain" }), index, {
      excludeRecent: ["AAAA", "BBBB"],
    });
    const top = [pairs[0]!.origin.ident, pairs[0]!.destination.ident].sort();
    expect(top).toEqual(["CCCC", "DDDD"]);
  });

  it("only reorders — it never filters or changes the relaxation outcome", () => {
    // Marking every airport recent must not drop a single pair or trigger a
    // spurious relaxation: anti-repeat is a sort key, never a filter.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const baseline = candidatePairs(brief({}), index);
    const allRecent = candidatePairs(brief({}), index, {
      excludeRecent: ["EU0", "EU1", "EU2", "EU3"],
    });
    expect(allRecent.pairs.length).toBe(baseline.pairs.length);
    expect(allRecent.relaxed).toEqual(baseline.relaxed);
  });
});

describe("fixed departure airport", () => {
  it("departs only from the requested origin", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs } = candidatePairs(brief({ origin: "EU1" }), index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.every((p) => p.origin.ident === "EU1")).toBe(true);
    // EU1 is adjacent to both EU0 and EU2, so both directions are offered.
    expect(pairs.map((p) => p.destination.ident).sort()).toEqual(["EU0", "EU2"]);
  });

  it("accepts a lower-case ident", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs } = candidatePairs(brief({ origin: "eu1" }), index);
    expect(pairs.every((p) => p.origin.ident === "EU1")).toBe(true);
  });

  it("ignores the region dial for the origin but keeps it on destinations", () => {
    // The pilot named an Asian field while the region dial says Europe: fly
    // from it anyway, and only widen once Europe proves unreachable.
    const index = buildAirportIndex([
      ...line("AS", "asia", 4),
      ...line("EU", "europe", 4),
    ]);
    const { pairs, relaxed } = candidatePairs(
      brief({ origin: "AS1", region: "europe" }),
      index,
    );
    expect(pairs.every((p) => p.origin.ident === "AS1")).toBe(true);
    expect(relaxed).toContain("widened_region");
  });

  it("never relaxes the origin itself", () => {
    // Vibe and region both starve, so the ladder runs to the end — and every
    // surviving pair still departs the requested field.
    const index = buildAirportIndex(line("AS", "asia", 4));
    const { pairs, relaxed } = candidatePairs(
      brief({ origin: "AS2", region: "europe", vibe: "mountain" }),
      index,
    );
    expect(relaxed).toEqual(["dropped_vibe", "widened_region"]);
    expect(pairs.every((p) => p.origin.ident === "AS2")).toBe(true);
  });

  it("yields nothing for an unknown ident", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    expect(candidatePairs(brief({ origin: "ZZZZ" }), index).pairs).toEqual([]);
  });

  it("still applies the aircraft's runway filter to the origin", () => {
    // A 5,000 ft field can't launch an airliner (7,000 ft paved minimum), even
    // when the pilot names it — generateFlight turns this into a spoken reason.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs } = candidatePairs(
      brief({ origin: "EU1", aircraft: "airliner", timeBand: "2hr", rules: "IFR" }),
      index,
    );
    expect(pairs).toEqual([]);
  });

  it("starts every multi-leg chain at the origin, without revisiting it", () => {
    const index = buildAirportIndex(spacedLine("EU", 4, 416));
    const { chains } = candidateChains(
      brief({ origin: "EU0", legCount: 2, timeBand: "3-5hr" }),
      index,
    );
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.airports[0]!.ident).toBe("EU0");
      expect(chain.airports.filter((a) => a.ident === "EU0")).toHaveLength(1);
    }
  });
});

describe("fixed arrival airport", () => {
  it("arrives only at the requested airport", () => {
    // The origin pool must be drawn from within reach OF the arrival: sampling
    // the region at large would almost never land inside the band.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs } = candidatePairs(brief({ destination: "EU1" }), index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.every((p) => p.destination.ident === "EU1")).toBe(true);
    expect(pairs.map((p) => p.origin.ident).sort()).toEqual(["EU0", "EU2"]);
  });

  it("still finds an arrival buried in a large pool", () => {
    // 300 airports far to the south, identing BEFORE the line near the arrival:
    // the even-stride 60-origin sample lands entirely inside them. An arrival
    // search that sampled the region at large would find nothing here, which is
    // exactly the trap — pinning the arrival must scan around *it*.
    const template = line("EU", "europe", 1)[0]!;
    const far: Airport[] = Array.from({ length: 300 }, (_, i) => ({
      ...template,
      ident: `AAA${String(i).padStart(3, "0")}`,
      name: `Far ${i}`,
      lat: 0,
      lon: i * 0.05,
    }));
    const index = buildAirportIndex([...far, ...line("EU", "europe", 4)]);
    const { pairs } = candidatePairs(brief({ destination: "EU1" }), index);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.every((p) => p.destination.ident === "EU1")).toBe(true);
    expect(pairs.map((p) => p.origin.ident).sort()).toEqual(["EU0", "EU2"]);
  });

  it("ignores the region dial for the arrival but keeps it on departures", () => {
    const index = buildAirportIndex([
      ...line("AS", "asia", 4),
      ...line("EU", "europe", 4),
    ]);
    const { pairs, relaxed } = candidatePairs(
      brief({ destination: "AS1", region: "europe" }),
      index,
    );
    expect(pairs.every((p) => p.destination.ident === "AS1")).toBe(true);
    expect(relaxed).toContain("widened_region");
  });

  it("ends every multi-leg chain at the arrival, with legs in fly order", () => {
    const index = buildAirportIndex(spacedLine("EU", 4, 416));
    const { chains } = candidateChains(
      brief({ destination: "EU3", legCount: 2, timeBand: "3-5hr" }),
      index,
    );
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.airports[chain.airports.length - 1]!.ident).toBe("EU3");
      // Legs must be rebuilt in the reversed order, not carried over: each leg
      // has to start where the previous one ended.
      expect(chain.legs).toHaveLength(2);
      expect(chain.legs[0]!.origin.ident).toBe(chain.airports[0]!.ident);
      expect(chain.legs[0]!.destination.ident).toBe(chain.legs[1]!.origin.ident);
      expect(chain.legs[1]!.destination.ident).toBe("EU3");
    }
  });

  it("yields nothing for an unknown ident", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    expect(candidatePairs(brief({ destination: "ZZZZ" }), index).pairs).toEqual([]);
  });
});

describe("both endpoints pinned", () => {
  it("returns exactly the requested route", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs, relaxed } = candidatePairs(
      brief({ origin: "EU0", destination: "EU1" }),
      index,
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.origin.ident).toBe("EU0");
    expect(pairs[0]!.destination.ident).toBe("EU1");
    expect(relaxed).toEqual([]); // ~100 NM: a 44-min block, inside the 45-min band
  });

  it("flies a route that overruns the time band, and says so", () => {
    // EU0→EU3 is ~300 NM — a 92-min block against a 45-min brief, and still
    // well inside turboprop range. The route wins; the overrun is reported.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { pairs, relaxed } = candidatePairs(
      brief({ origin: "EU0", destination: "EU3" }),
      index,
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.destination.ident).toBe("EU3");
    expect(relaxed).toEqual(["exceeded_time"]);
  });

  it("refuses a route beyond the aircraft's range", () => {
    // 5 × 416 NM = 2,080 NM end to end; a turboprop ranges 1,500 NM. Range is
    // physics, so it refuses where the time band only reports.
    const index = buildAirportIndex(spacedLine("EU", 6, 416));
    expect(
      candidatePairs(brief({ origin: "EU0", destination: "EU5" }), index).pairs,
    ).toEqual([]);
  });

  it("never silently substitutes another trip when the route is unusable", () => {
    const index = buildAirportIndex(line("EU", "europe", 4));
    // Same field at both ends, and an unknown arrival: both yield nothing at
    // all rather than some other flight the pilot didn't ask for.
    expect(
      candidatePairs(brief({ origin: "EU1", destination: "EU1" }), index).pairs,
    ).toEqual([]);
    expect(
      candidatePairs(brief({ origin: "EU1", destination: "ZZZZ" }), index).pairs,
    ).toEqual([]);
  });

  it("ignores region and vibe entirely — both ends are already named", () => {
    const index = buildAirportIndex(line("AS", "asia", 4));
    const { pairs, relaxed } = candidatePairs(
      brief({ origin: "AS0", destination: "AS1", region: "europe", vibe: "mountain" }),
      index,
    );
    expect(pairs).toHaveLength(1);
    expect(relaxed).toEqual([]); // no spurious dropped_vibe / widened_region
  });

  it("routes a multi-leg trip through an intermediate stop", () => {
    const index = buildAirportIndex(spacedLine("EU", 3, 416));
    const { chains } = candidateChains(
      brief({ origin: "EU0", destination: "EU2", legCount: 2, timeBand: "3-5hr" }),
      index,
    );
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.airports.map((a) => a.ident)).toEqual(["EU0", "EU1", "EU2"]);
    }
  });

  it("reports only what the route really bends, not the rung that found it", () => {
    // One in-region middle stop: the pool (1 chain) is under the threshold, so
    // the search walks the whole ladder — but nothing was actually widened.
    const index = buildAirportIndex(spacedLine("EU", 3, 416));
    const { chains, relaxed } = candidateChains(
      brief({ origin: "EU0", destination: "EU2", legCount: 2, timeBand: "3-5hr" }),
      index,
    );
    expect(relaxed).toEqual([]);
    expect(chains[0]!.relaxed).toEqual([]);

    // With a vibe the untagged middle stop misses, only the vibe is reported.
    const vibed = candidateChains(
      brief({ origin: "EU0", destination: "EU2", legCount: 2, timeBand: "3-5hr", vibe: "mountain" }),
      index,
    );
    expect(vibed.relaxed).toEqual(["dropped_vibe"]);
    expect(vibed.chains[0]!.relaxed).toEqual(["dropped_vibe"]);
  });

  it("returns no chain when no intermediate stop is reachable", () => {
    // Only the two pinned fields exist, so a 2-leg trip has nowhere to stop.
    const index = buildAirportIndex(spacedLine("EU", 2, 416));
    const { chains } = candidateChains(
      brief({ origin: "EU0", destination: "EU1", legCount: 2, timeBand: "3-5hr" }),
      index,
    );
    expect(chains).toEqual([]);
  });
});

describe("band-fit ranking", () => {
  it("prefers the leg nearest the band centre over the merely shortest", () => {
    // Turboprop @ 45 min band ≈ 89–120 NM (centre ≈ 104). A sits 95 NM from O,
    // B 110 NM: |110−104| < |95−104|, so the 110 NM leg must rank first even
    // though the old nearest-first sort would have picked 95.
    const mk = (ident: string, lat: number): Airport => ({
      ...line("XX", "europe", 1)[0]!,
      ident,
      name: ident,
      lat,
    });
    const index = buildAirportIndex([
      mk("OOOO", 50),
      mk("AAAA", 50 + 95 / 60), // 95 NM north (and alphabetically first)
      mk("BBBB", 50 + 110 / 60), // 110 NM north
    ]);
    // Only two pairs exist, so drop the relaxation threshold below them.
    const { pairs, relaxed } = candidatePairs(brief({}), index, { threshold: 2 });
    expect(relaxed).toEqual([]);
    expect(pairs[0]!.distanceNm).toBeCloseTo(110, 0);
  });
});

describe("seeded variety", () => {
  // 8 equidistant airports → 7 identical-distance, vibe-less pairs: order is
  // decided purely by the tie-break, which is exactly what the seed jitters.
  const index = buildAirportIndex(line("EU", "europe", 8));
  const order = (seed?: number) =>
    candidatePairs(brief({}), index, seed === undefined ? {} : { seed }).pairs.map(
      (p) => `${p.origin.ident}|${p.destination.ident}`,
    );

  it("is reproducible: the same seed gives the same order", () => {
    expect(order(7)).toEqual(order(7));
  });

  it("different seeds order the ties differently", () => {
    expect(order(1)).not.toEqual(order(2));
    expect(order(1)).not.toEqual(order(undefined));
  });

  it("without a seed the legacy deterministic order is untouched", () => {
    expect(order(undefined)).toEqual(order(undefined));
    expect(order(undefined)[0]).toBe("EU0|EU1"); // alphabetical tie-break
  });

  it("never changes WHICH pairs qualify — only their order", () => {
    // Canonicalise each pair (a shuffled origin sample can flip which end was
    // met first, and with it the stored orientation) — the SET must be equal.
    const canonical = (keys: string[]) =>
      keys.map((k) => k.split("|").sort().join("|")).sort();
    expect(canonical(order(1))).toEqual(canonical(order(undefined)));
  });
});

describe("chain geometry", () => {
  it("presses on rather than doubling back toward an earlier stop", () => {
    // Turboprop @ 2 hr × 2 legs: per-leg band ≈ 142–192 NM (centre ≈ 167).
    // The chain seeds A → M (166.5 NM north; A is alphabetically first, which
    // is what orients the seed). From M the onward choices are T — 166.8 NM
    // back south, landing 0.2 NM beside A, and the BEST band fit, so every
    // non-geometry key prefers it — and Z, 167.6 NM onward north. Only the
    // reversal + near-prior-stop penalties can point the chain at Z.
    const mk = (ident: string, lat: number): Airport => ({
      ...line("XX", "europe", 1)[0]!,
      ident,
      name: ident,
      lat,
    });
    const index = buildAirportIndex([
      mk("AAAA", 50),
      mk("MMMM", 50 + 166.5 / 60),
      mk("TTTT", 50 - 0.2 / 60), // the doubling-back trap beside A
      mk("ZZZZ", 50 + (166.5 + 167.5) / 60), // onward
    ]);
    const { chains } = candidateChains(
      brief({ legCount: 2, timeBand: "2hr" }),
      index,
    );
    const fromA = chains.find((ch) => ch.airports[0]!.ident === "AAAA");
    expect(fromA?.airports.map((a) => a.ident)).toEqual(["AAAA", "MMMM", "ZZZZ"]);
  });
});

describe("diverseSlate", () => {
  const mkChain = (
    oIdent: string,
    dIdent: string,
    country: string,
    lat: number,
  ): CandidateChain => {
    const mk = (ident: string, la: number): Airport => ({
      ...line("XX", "europe", 1)[0]!,
      ident,
      name: ident,
      iso_country: country,
      lat: la,
    });
    const o = mk(oIdent, lat);
    const d = mk(dIdent, lat + 100 / 60);
    return {
      airports: [o, d],
      legs: [{ origin: o, destination: d, distanceNm: 100 }],
      totalDistanceNm: 100,
      vibeScore: 0,
    };
  };

  // Ten near-clone chains in one country, one other-country chain at the very
  // tail of the ranking.
  const clones = Array.from({ length: 10 }, (_, i) =>
    mkChain(`AA${i}`, `AB${i}`, "XX", 50 + i * 0.02),
  );
  const outlier = mkChain("ZZ0", "ZZ1", "YY", 62);
  const ranked = [...clones, outlier];

  it("keeps the top-ranked chain first (it is also the fallback)", () => {
    expect(diverseSlate(ranked, 5)[0]).toBe(ranked[0]);
  });

  it("pulls the other-country chain into the slate past ten better-ranked clones", () => {
    const slate = diverseSlate(ranked, 5);
    expect(slate).toHaveLength(5);
    expect(slate.map((c) => c.airports[0]!.ident)).toContain("ZZ0");
    // It should be the very first diversification pick: a new country
    // outweighs any separation between clones.
    expect(slate[1]!.airports[0]!.ident).toBe("ZZ0");
  });

  it("returns the pool as-is when it already fits the slate", () => {
    expect(diverseSlate(ranked, 20)).toEqual(ranked);
  });

  it("is deterministic for a given input order", () => {
    expect(diverseSlate(ranked, 5)).toEqual(diverseSlate(ranked, 5));
  });

  /** A chain through the given stops (all one country, 100 NM legs). */
  const route = (...stops: [string, number][]): CandidateChain => {
    const airports = stops.map(([ident, lat]) => ({
      ...line("XX", "europe", 1)[0]!,
      ident,
      name: ident,
      lat,
    }));
    const legs = airports.slice(1).map((d, i) => ({
      origin: airports[i]!,
      destination: d,
      distanceNm: 100,
    }));
    return { airports, legs, totalDistanceNm: 100 * legs.length, vibeScore: 0 };
  };

  it("skips a near-duplicate corridor while a different chain is left", () => {
    const top = route(["A", 50], ["B", 51], ["C", 52]);
    const shifted = route(["B", 51], ["C", 52], ["D", 53]); // shares B and C
    // Departures 6 and 12 NM from A: separation alone would pick `shifted`
    // (60 NM away) — but it is the same corridor as `top`.
    const other = route(["P", 50.1], ["Q", 49], ["R", 48]);
    const filler = route(["X", 50.2], ["Y", 49.2], ["Z", 48.2]);
    const slate = diverseSlate([top, shifted, other, filler], 3);
    expect(slate).not.toContain(shifted);
  });

  it("measures spread at the free end when every chain shares a pinned departure", () => {
    // All depart PIN; destinations north (near the top pick's) or far south.
    const top = route(["PIN", 50], ["N1", 51]);
    const north = route(["PIN", 50], ["N2", 51.05]);
    const south = route(["PIN", 50], ["S1", 45]);
    const slate = diverseSlate([top, north, south, route(["PIN", 50], ["N3", 51.1])], 2);
    expect(slate[1]).toBe(south);
  });

  it("never lets a relaxed chain displace a strict one, however novel", () => {
    const looseOutlier = { ...outlier, relaxed: ["dropped_vibe" as const] };
    const strict = clones.map((c) => ({ ...c, relaxed: [] }));
    const pool = [...strict, looseOutlier];
    expect(diverseSlate(pool, 5).map((c) => c.airports[0]!.ident)).not.toContain("ZZ0");
    // Only once the strict tier is exhausted does it get in.
    expect(diverseSlate(pool, 11)).toHaveLength(11);
    expect(diverseSlate([...strict.slice(0, 3), looseOutlier, ...strict.slice(3)], 10).at(-1)!
      .airports[0]!.ident).not.toBe("ZZ0");
  });
});

describe("airportInterest", () => {
  const [base] = line("XX", "europe", 1);
  it("scores notable fields highest, then terrain, coast and islands", () => {
    expect(airportInterest({ ...base!, vibe_tags: ["notable"] })).toBe(1);
    expect(airportInterest({ ...base!, relief_ft: 8000, vibe_tags: ["coastal"] })).toBeCloseTo(0.65);
    expect(airportInterest({ ...base!, relief_ft: 2000 })).toBeCloseTo(0.25);
    expect(airportInterest(base!)).toBe(0); // flat, inland, unremarkable
  });
});

describe("weighted soft-rank score", () => {
  const band = resolveBrief(brief({})).distanceBand!;
  const centreNm = (band.minNm + band.maxNm) / 2;
  const [proto] = line("XX", "europe", 1);
  /** A field `nm` due north of (lat, 0). */
  const at = (ident: string, lat: number, nm = 0, vibe_tags: VibeTag[] = []): Airport => ({
    ...proto!,
    ident,
    lat: lat + nm / 60,
    lon: 0,
    vibe_tags,
  });

  it("lets a dead-centre time fit beat a one-point-better vibe match on the band edge", () => {
    // AAxx: untagged origin, mountain destination, perfect fit (score 0.5).
    // BBxx: both ends mountain (+0.5) but on the band's far edge (−≈1).
    // The old lexicographic sort ranked BB first on vibe alone.
    const index = buildAirportIndex([
      at("AAO1", 50),
      at("AAD1", 50, centreNm, ["mountain"]),
      at("BBO2", 30, 0, ["mountain"]),
      at("BBD2", 30, band.maxNm - 0.5, ["mountain"]),
    ]);
    const { pairs } = candidatePairs(brief({ vibe: "mountain" }), index, { threshold: 1 });
    expect(pairs[0]!.origin.ident).toBe("AAO1");
  });

  it("breaks an equal fit in favour of the more interesting destination", () => {
    const index = buildAirportIndex([
      at("AAO1", 50),
      at("AAD1", 50, centreNm),
      at("BBO2", 30),
      at("BBD2", 30, centreNm, ["notable"]),
    ]);
    const { pairs } = candidatePairs(brief({}), index, { threshold: 1 });
    // Interest counts both ends of a pair, so direction doesn't matter.
    expect([pairs[0]!.origin.ident, pairs[0]!.destination.ident]).toContain("BBD2");
  });
});

describe("beam chain extension", () => {
  // Both ends pinned, three legs. From A the best-fitting next stop (B1, dead
  // ahead at the band centre) can't reach the pinned arrival; B2 fits slightly
  // worse but can. The old greedy builder took B1 and found no route at all.
  const pinned = brief({ timeBand: "3-5hr", legCount: 3 });
  const band = resolveBrief(pinned).distanceBand!;
  const u = (band.minNm + band.maxNm) / 2 / 60; // band centre, in degrees
  const [proto] = line("XX", "europe", 1);
  const at = (ident: string, lat: number, lon: number): Airport => ({ ...proto!, ident, lat, lon });
  const b2 = { lat: u + 0.93 * u * Math.cos(Math.PI / 3), lon: 0.93 * u * Math.sin(Math.PI / 3) };
  const index = buildAirportIndex([
    at("AAOO", 0, 0),
    at("AAAA", u, 0),
    at("BBB1", 2 * u, 0),
    at("BBB2", b2.lat, b2.lon),
    at("FFFF", b2.lat, b2.lon + u),
  ]);

  it("finds the route through the stop that can still reach the pinned arrival", () => {
    const { chains } = candidateChains({ ...pinned, origin: "AAOO", destination: "FFFF" }, index);
    expect(chains.map((c) => c.airports.map((a) => a.ident).join(">"))).toEqual([
      "AAOO>AAAA>BBB2>FFFF",
    ]);
  });
});

describe("vibe-aware origin sampling", () => {
  // Ten untagged fields far from anything tagged, plus one pair at the equator
  // whose far end is the only mountain field. A 2-origin even-stride sample of
  // the ident-sorted pool would draw AA0 + AA6 and starve the vibe.
  const fields = [
    ...line("AA", "europe", 10),
    ...line("ZZ", "europe", 2).map((a, i) => ({
      ...a,
      lat: a.lat - 50,
      vibe_tags: i === 1 ? (["mountain"] as VibeTag[]) : [],
    })),
  ];
  const index = buildAirportIndex(fields);

  it("draws origins that can reach a tagged field before the rest", () => {
    const { pairs, relaxed } = candidatePairs(brief({ vibe: "mountain" }), index, {
      originSample: 2,
      threshold: 1,
    });
    expect(relaxed).toEqual([]);
    expect(pairs[0]).toMatchObject({ origin: { ident: "ZZ0" }, destination: { ident: "ZZ1" } });
  });

  it("leaves vibe-less sampling as it was", () => {
    const { pairs } = candidatePairs(brief({}), index, { originSample: 2, threshold: 1 });
    expect(pairs.every((p) => p.origin.ident.startsWith("AA"))).toBe(true);
  });
});

describe("candidateChains per-origin cap", () => {
  // A hub with five neighbours at exactly the band centre (best fit, so its
  // seeds rank first), 72° apart so the neighbours can't pair with each other;
  // plus a far-off line whose 100 NM hops fit slightly worse.
  const band = resolveBrief(brief({})).distanceBand!;
  const centreNm = (band.minNm + band.maxNm) / 2;
  const [proto] = line("XX", "europe", 1);
  const hub = { ...proto!, ident: "AAHB", lat: 0, lon: 0 };
  const ring = [0, 72, 144, 216, 288].map((deg, i) => ({
    ...proto!,
    ident: `AAN${i}`,
    lat: (centreNm / 60) * Math.cos((deg * Math.PI) / 180),
    lon: (centreNm / 60) * Math.sin((deg * Math.PI) / 180),
  }));
  const index = buildAirportIndex([hub, ...ring, ...line("ZZ", "europe", 3)]);
  const origins = (chains: CandidateChain[]) => chains.map((c) => c.airports[0]!.ident);

  it("defers a dense origin's extra seeds in favour of other origins", () => {
    const { chains } = candidateChains(brief({}), index, { limit: 4 });
    expect(origins(chains).filter((o) => o === "AAHB")).toHaveLength(3);
    expect(origins(chains).some((o) => o.startsWith("ZZ"))).toBe(true);
  });

  it("still uses deferred seeds rather than shrink the pool", () => {
    const { chains } = candidateChains(brief({}), index, { limit: 30 });
    expect(chains).toHaveLength(7); // 5 hub hops + 2 line hops — nothing lost
  });

  it("doesn't cap a pinned departure", () => {
    const { chains } = candidateChains(brief({ origin: "AAHB" }), index, { limit: 30 });
    expect(chains).toHaveLength(5);
  });
});

describe("candidateChains backfill", () => {
  // Six fields in a line; only EU3 is mountain-tagged, so the strict (vibe)
  // rung finds just the two hops INTO EU3.
  const fields = line("EU", "europe", 6).map((a) =>
    a.ident === "EU3" ? { ...a, vibe_tags: ["mountain" as const] } : a,
  );
  const index = buildAirportIndex(fields);
  const run = () => candidateChains(brief({ vibe: "mountain" }), index, { threshold: 1 });

  it("leads with the strict matches and reports no pool-level relaxation", () => {
    const { chains, relaxed } = run();
    expect(relaxed).toEqual([]);
    expect(chains.slice(0, 2).every((c) => c.relaxed?.length === 0)).toBe(true);
    expect(chains.slice(0, 2).map((c) => c.airports[1]!.ident)).toEqual(["EU3", "EU3"]);
  });

  it("tops up from the next rung, marked, without repeating a route either way", () => {
    const { chains } = run();
    const rest = chains.slice(2);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((c) => c.relaxed?.join() === "dropped_vibe")).toBe(true);
    const routes = chains.map((c) => c.airports.map((a) => a.ident).sort().join("|"));
    expect(new Set(routes).size).toBe(routes.length);
    expect(chains).toHaveLength(5); // every adjacent pair, once
  });

  it("does not backfill once the strict rung fills the pool", () => {
    const { chains } = candidateChains(brief({ vibe: "mountain" }), index, {
      threshold: 1,
      limit: 2,
    });
    expect(chains.every((c) => c.relaxed?.length === 0)).toBe(true);
  });
});

describe("candidateChains tour mode", () => {
  it("builds a full TOUR_LEG_COUNT-leg chain, each leg in the single-hop band", () => {
    // 8 airports ~100 NM apart: a 45-min turboprop tour walks the line for the
    // full 6 legs (7 stops), every hop inside the ~89–120 NM single-hop band.
    const index = buildAirportIndex(line("EU", "europe", 8));
    const { chains, relaxed } = candidateChains(brief({ tour: true }), index);
    expect(relaxed).toEqual([]);
    expect(chains.length).toBeGreaterThan(0);
    const top = chains[0]!;
    expect(top.legs).toHaveLength(TOUR_LEG_COUNT);
    expect(new Set(top.airports.map((a) => a.ident)).size).toBe(TOUR_LEG_COUNT + 1);
    for (const leg of top.legs) {
      expect(leg.distanceNm).toBeGreaterThan(80);
      expect(leg.distanceNm).toBeLessThan(125);
    }
  });

  it("accepts a best-effort shorter chain when the pool runs dry", () => {
    // 6 airports cap the walk at 5 legs — short of the target but ≥ TOUR_MIN_LEGS.
    const index = buildAirportIndex(line("EU", "europe", 6));
    const { chains } = candidateChains(brief({ tour: true }), index);
    expect(chains.length).toBeGreaterThan(0);
    expect(chains[0]!.legs).toHaveLength(5);
  });

  it("refuses a chain shorter than TOUR_MIN_LEGS rather than calling it a tour", () => {
    // 4 airports allow at most 3 legs — below the tour floor, so no chains.
    const index = buildAirportIndex(line("EU", "europe", 4));
    const { chains } = candidateChains(brief({ tour: true }), index);
    expect(TOUR_MIN_LEGS).toBeGreaterThan(3); // the premise of this fixture
    expect(chains).toEqual([]);
  });

  it("a tour with a pinned arrival ends on the named field at full length", () => {
    const index = buildAirportIndex(line("EU", "europe", 8));
    const { chains } = candidateChains(
      brief({ tour: true, destination: "EU0" }),
      index,
    );
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.airports[chain.airports.length - 1]!.ident).toBe("EU0");
      expect(chain.legs).toHaveLength(TOUR_LEG_COUNT);
    }
  });
});
