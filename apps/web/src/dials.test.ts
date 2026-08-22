import { describe, expect, it } from "vitest";
import {
  AIRCRAFT_OPTIONS,
  LEG_OPTIONS,
  REGION_OPTIONS,
  RULES_OPTIONS,
  TIME_OPTIONS,
  VIBE_OPTIONS,
  aircraftDisabledReason,
  aircraftLabel,
  aircraftUnavailableReason,
  legCap,
  legsDisabledReason,
  legsUnavailableReason,
  randomBrief,
  timeDisabledReason,
  timeUnavailableReason,
  viableTimeBands,
} from "./dials.js";
import type { FlightOptions } from "./trpc.js";

const ALL_OPTIONS = {
  TIME_OPTIONS,
  REGION_OPTIONS,
  RULES_OPTIONS,
  VIBE_OPTIONS,
  AIRCRAFT_OPTIONS,
  LEG_OPTIONS,
};

describe("dial option lists", () => {
  it("give every option a unique value and a non-empty label", () => {
    for (const [name, options] of Object.entries(ALL_OPTIONS)) {
      const values = options.map((o) => o.value);
      expect(new Set(values).size, `${name} has duplicate values`).toBe(values.length);
      expect(options.every((o) => o.label.length > 0), `${name} has a blank label`).toBe(true);
    }
  });

  it("exposes the leg dial as the numeric strings 1–3 plus tour mode", () => {
    expect(LEG_OPTIONS.map((o) => o.value)).toEqual(["1", "2", "3", "tour"]);
  });
});

describe("aircraftLabel", () => {
  it("returns the display label for each aircraft category", () => {
    expect(aircraftLabel("small_prop")).toBe("Small prop");
    expect(aircraftLabel("airliner")).toBe("Airliner");
  });
});

describe("disabled-reason helpers", () => {
  it("timeDisabledReason names the aircraft and the time band", () => {
    const reason = timeDisabledReason("20min", "airliner");
    expect(reason).toContain("Airliner");
    expect(reason).toContain("20 min");
  });

  it("aircraftDisabledReason names the time band and lowercases the aircraft", () => {
    const reason = aircraftDisabledReason("airliner", "20min");
    expect(reason).toContain("20 min");
    expect(reason).toContain("airliner");
  });

  it("legsDisabledReason names the leg count, time band and aircraft", () => {
    const reason = legsDisabledReason(3, "45min", "small_prop");
    expect(reason).toContain("3 legs");
    expect(reason).toContain("45 min");
    expect(reason).toContain("small prop");
  });
});

const AIRCRAFT = ["small_prop", "turboprop", "regional_jet", "airliner"] as const;
const BANDS = ["20min", "45min", "1hr", "2hr", "3-5hr", "long_haul"] as const;

/**
 * A full options fixture in the server's shape, with realistic carve-outs:
 * jets can't fly the short bands, and the short bands cap the leg count.
 */
function makeOptions(): FlightOptions {
  const viability: Record<string, Record<string, boolean>> = {};
  const maxLegs: Record<string, Record<string, number>> = {};
  for (const a of AIRCRAFT) {
    viability[a] = {};
    maxLegs[a] = {};
    for (const t of BANDS) {
      viability[a][t] = true;
      maxLegs[a][t] = 3;
    }
  }
  viability.airliner!["20min"] = false;
  viability.airliner!["45min"] = false;
  maxLegs.airliner!["20min"] = 0;
  maxLegs.airliner!["45min"] = 0;
  maxLegs.small_prop!["20min"] = 1;
  maxLegs.small_prop!["45min"] = 2;
  return {
    dials: {
      timeBand: [...BANDS],
      region: ["anywhere", "europe", "caribbean"],
      rules: ["any", "VFR", "IFR"],
      vibe: ["any", "mountain", "coastal"],
      aircraft: [...AIRCRAFT],
      legCount: [1, 2, 3],
    },
    viability,
    maxLegs,
    tourLegs: 6,
  } as unknown as FlightOptions;
}

describe("viability helpers", () => {
  const options = makeOptions();

  it("viableTimeBands drops the bands the aircraft can't fly", () => {
    expect(viableTimeBands(options, "airliner")).toEqual([
      "1hr",
      "2hr",
      "3-5hr",
      "long_haul",
    ]);
    expect(viableTimeBands(options, "small_prop")).toEqual([...BANDS]);
  });

  it("legCap reads the time×aircraft cell verbatim", () => {
    expect(legCap(options, "small_prop", "20min")).toBe(1);
    expect(legCap(options, "small_prop", "1hr")).toBe(3);
  });

  it("timeUnavailableReason explains only a real conflict", () => {
    expect(timeUnavailableReason(options, "20min", undefined)).toBeUndefined();
    expect(timeUnavailableReason(options, "20min", "small_prop")).toBeUndefined();
    expect(timeUnavailableReason(options, "20min", "airliner")).toContain("Airliner");
  });

  it("aircraftUnavailableReason explains only a real conflict", () => {
    expect(aircraftUnavailableReason(options, "airliner", undefined)).toBeUndefined();
    expect(aircraftUnavailableReason(options, "airliner", "1hr")).toBeUndefined();
    expect(aircraftUnavailableReason(options, "airliner", "20min")).toContain("20 min");
  });

  it("legsUnavailableReason needs both dials set and a cap actually exceeded", () => {
    expect(legsUnavailableReason(options, 3, undefined, "small_prop")).toBeUndefined();
    expect(legsUnavailableReason(options, 3, "20min", undefined)).toBeUndefined();
    expect(legsUnavailableReason(options, 1, "20min", "small_prop")).toBeUndefined();
    expect(legsUnavailableReason(options, 3, "45min", "small_prop")).toContain("3 legs");
  });
});

describe("randomBrief", () => {
  const options = makeOptions();

  /** Tiny deterministic LCG in [0, 1) so the sweep is reproducible. */
  function lcg(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }

  it("never assembles an impossible time×aircraft×legs combination", () => {
    const { viability, maxLegs } = options;
    for (let seed = 1; seed <= 200; seed++) {
      const brief = randomBrief(options, lcg(seed));
      expect(viability[brief.aircraft][brief.timeBand]).toBe(true);
      expect(brief.legCount).toBeLessThanOrEqual(
        Math.max(maxLegs[brief.aircraft][brief.timeBand], 1),
      );
      expect(brief.tour).toBe(false);
    }
  });

  it("is deterministic for a given rng", () => {
    expect(randomBrief(options, lcg(7))).toEqual(randomBrief(options, lcg(7)));
  });
});
