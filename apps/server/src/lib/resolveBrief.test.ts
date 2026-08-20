import { describe, expect, it } from "vitest";
import { TOUR_LEG_COUNT, type Brief } from "../types.js";
import { resolveBrief } from "./resolveBrief.js";

const base: Brief = {
  aircraft: "turboprop",
  timeBand: "45min",
  region: "europe",
  vibe: "any",
  rules: "any",
  legCount: 1,
};

describe("resolveBrief", () => {
  it("defers rules to the category default when rules are 'any'", () => {
    expect(resolveBrief(base).rules).toBe("VFR"); // turboprop default
    expect(resolveBrief({ ...base, aircraft: "airliner" }).rules).toBe("IFR");
  });

  it("keeps explicit rules over the default", () => {
    expect(resolveBrief({ ...base, rules: "IFR" }).rules).toBe("IFR");
  });

  it("maps vibe 'any' to no tags and a specific vibe to one tag", () => {
    expect(resolveBrief(base).vibeTags).toEqual([]);
    expect(resolveBrief({ ...base, vibe: "mountain" }).vibeTags).toEqual([
      "mountain",
    ]);
  });

  it("carries the aircraft runway/ceiling into the constraints", () => {
    const c = resolveBrief(base);
    expect(c.minRunwayFt).toBe(3000);
    expect(c.ceilingFt).toBe(25000);
    expect(c.distanceBand).not.toBeNull();
  });

  it("produces a null band for an impossible budget", () => {
    const c = resolveBrief({ ...base, aircraft: "airliner", timeBand: "20min" });
    expect(c.distanceBand).toBeNull();
  });

  it("tour: keeps the full single-hop band per leg and targets TOUR_LEG_COUNT", () => {
    const single = resolveBrief(base);
    const tour = resolveBrief({ ...base, tour: true, legCount: 3 });
    // The time dial sizes EACH leg — the band is never divided across legs.
    expect(tour.distanceBand).toEqual(single.distanceBand);
    expect(tour.legCount).toBe(TOUR_LEG_COUNT); // legCount is ignored
    expect(tour.tour).toBe(true);
    expect(resolveBrief(base).tour).toBe(false); // absent flag → not a tour
  });
});
