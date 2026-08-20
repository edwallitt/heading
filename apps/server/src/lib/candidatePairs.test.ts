import { describe, expect, it } from "vitest";
import { buildAirportIndex } from "../data/airportIndex.js";
import {
  TOUR_LEG_COUNT,
  TOUR_MIN_LEGS,
  type Airport,
  type Brief,
  type Region,
  type VibeTag,
} from "../types.js";
import { candidateChains, candidatePairs } from "./candidatePairs.js";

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
