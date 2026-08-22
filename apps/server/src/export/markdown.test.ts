import { describe, expect, it } from "vitest";
import type { Flight } from "../types.js";
import { withExports } from "./index.js";
import { buildTourMarkdown } from "./markdown.js";

/** A fixed, deterministic two-leg tour (short for test legibility). */
const TOUR_FLIGHT: Flight = {
  brief: {
    aircraft: "small_prop",
    timeBand: "45min",
    region: "europe",
    vibe: "coastal",
    rules: "VFR",
    legCount: 1,
    tour: true,
  },
  aircraft_type: "C172",
  cruise_level: "4500",
  est_block_min: 246,
  rules: "VFR",
  overview: "Two short hops up the coast.",
  why_this: "Coastal all the way.",
  tour_name: "Highlands & Islands",
  legs: [
    {
      from_icao: "EGEO",
      to_icao: "EGPR",
      from_name: "Oban",
      to_name: "Barra",
      from_lat: 56.46,
      from_lon: -5.4,
      to_lat: 57.02,
      to_lon: -7.44,
      from_elev_ft: 20,
      to_elev_ft: 5,
      dist_nm: 73,
      cruise_level: "4500",
      block_min: 48,
      note: "The beach arrival — the tide sets your window.",
      waypoints: [
        { ident: "OBN", kind: "navaid", name: "Oban", type: "NDB", lat: 56.4, lon: -5.5 },
      ],
    },
    {
      from_icao: "EGPR",
      to_icao: "EGPO",
      from_name: "Barra",
      to_name: "Stornoway",
      from_lat: 57.02,
      from_lon: -7.44,
      to_lat: 58.21,
      to_lon: -6.33,
      from_elev_ft: 5,
      to_elev_ft: 26,
      dist_nm: 84,
      cruise_level: "FL050",
      block_min: 50,
      waypoints: [],
    },
  ],
  relaxed: ["dropped_vibe"],
  source: "llm",
  facilities: [
    {
      icao: "EGEO",
      longest_rwy_ft: 4131,
      rwy_surface: "asphalt",
      rwy_lighted: false,
      freqs: [{ type: "TWR", mhz: 118.05 }],
    },
    {
      icao: "EGPR",
      longest_rwy_ft: 2776,
      rwy_surface: "sand",
      rwy_lighted: true,
      freqs: [],
    },
  ],
};

const NOW = new Date("2026-08-20T18:00:00Z");

describe("buildTourMarkdown", () => {
  const result = buildTourMarkdown(TOUR_FLIGHT, NOW)!;

  it("titles the log with the tour name and stamps the dispatch date", () => {
    expect(result.markdown).toMatch(/^# Highlands & Islands\n/);
    expect(result.markdown).toContain(
      "A 2-leg VFR tour for a small prop (C172) — 157 NM, about 4 hr 6 min total block. Dispatched 20 Aug 2026.",
    );
  });

  it("renders one checkbox per leg so the file works as a checklist", () => {
    expect(result.markdown.match(/^- \[ \] /gm)).toHaveLength(2);
    expect(result.markdown).toContain(
      "- [ ] **Leg 1 · EGEO → EGPR** — Oban to Barra · 73 NM · 48 min · 4,500 ft",
    );
    expect(result.markdown).toContain(
      "- [ ] **Leg 2 · EGPR → EGPO** — Barra to Stornoway · 84 NM · 50 min · FL050",
    );
  });

  it("carries the leg note and waypoints as sub-items", () => {
    expect(result.markdown).toContain("  - The beach arrival — the tide sets your window.");
    expect(result.markdown).toContain("  - via OBN (Oban)");
  });

  it("tabulates per-stop field data and honest-relaxation notes", () => {
    expect(result.markdown).toContain("| EGEO | Oban | 4,131 ft | TWR 118.05 |");
    // Sand is a noteworthy surface, and "lit" only ever appears as a positive.
    expect(result.markdown).toContain("| EGPR | Barra | 2,776 ft · sand · lit | — |");
    expect(result.markdown).toContain("*No airfields matched the requested vibe nearby — vibe relaxed.*");
  });

  it("leaves live weather out — the legs are flown days apart", () => {
    expect(result.markdown).not.toMatch(/METAR|weather:/i);
  });

  it("slugifies the tour name into the filename", () => {
    expect(result.filename).toBe("highlands-islands.md");
  });

  it("falls back to the route endpoints when the name has no usable slug", () => {
    const odd = buildTourMarkdown({ ...TOUR_FLIGHT, tour_name: "···" }, NOW)!;
    expect(odd.filename).toBe("EGEO-EGPO-tour.md");
  });

  it("returns null for a non-tour flight", () => {
    const { tour_name: _dropped, ...rest } = TOUR_FLIGHT;
    expect(buildTourMarkdown(rest as Flight, NOW)).toBeNull();
  });
});

describe("withExports tour log", () => {
  it("attaches the tour log to a tour flight, alongside the VFR .pln", () => {
    const out = withExports(TOUR_FLIGHT, NOW);
    expect(out.tour_md).toContain("# Highlands & Islands");
    expect(out.tour_md_filename).toBe("highlands-islands.md");
    expect(out.simbrief_url).toBeTruthy();
  });

  it("attaches the tour log to an IFR tour (no .pln, log still present)", () => {
    const out = withExports({ ...TOUR_FLIGHT, rules: "IFR" }, NOW);
    expect(out.pln).toBeUndefined();
    expect(out.tour_md).toContain("# Highlands & Islands");
  });

  it("attaches nothing tour-shaped to a plain flight", () => {
    const { tour_name: _dropped, ...rest } = TOUR_FLIGHT;
    const out = withExports(rest as Flight, NOW);
    expect(out.tour_md).toBeUndefined();
    expect(out.tour_md_filename).toBeUndefined();
  });
});
