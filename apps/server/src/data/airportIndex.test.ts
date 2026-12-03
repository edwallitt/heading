import { describe, expect, it } from "vitest";
import type { Airport, Region, VibeTag } from "../types.js";
import { buildAirportIndex } from "./airportIndex.js";

/** Fixture airport — only the fields lookup and search actually read vary. */
function mk(
  ident: string,
  name: string,
  over: Partial<Airport> = {},
  vibe: VibeTag[] = [],
): Airport {
  return {
    ident,
    name,
    type: "medium_airport",
    iso_country: "XX",
    region: "europe" as Region,
    lat: 50,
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
    ...over,
  };
}

const index = buildAirportIndex([
  mk("EGLL", "London Heathrow", { type: "large_airport" }, ["urban", "notable"]),
  mk("EGLC", "London City", {}, ["urban", "notable"]),
  mk("EGLF", "Farnborough", { type: "small_airport", ifr_capable: false }),
  mk("KLON", "London Corbin", { type: "small_airport", ifr_capable: false }),
  mk("LFPG", "Paris Charles de Gaulle", { type: "large_airport" }),
]);

describe("AirportIndex.byIdent", () => {
  it("finds an airport by exact ident", () => {
    expect(index.byIdent("EGLL")?.name).toBe("London Heathrow");
  });

  it("is case- and whitespace-insensitive", () => {
    expect(index.byIdent(" egll ")?.ident).toBe("EGLL");
  });

  it("returns undefined for an unknown ident", () => {
    expect(index.byIdent("ZZZZ")).toBeUndefined();
  });
});

describe("AirportIndex.search", () => {
  it("ranks an exact ident match first", () => {
    expect(index.search("EGLC")[0]!.ident).toBe("EGLC");
  });

  it("ranks ident prefixes above name matches", () => {
    const idents = index.search("EGL").map((a) => a.ident);
    expect(idents.slice(0, 3).sort()).toEqual(["EGLC", "EGLF", "EGLL"]);
    expect(idents).not.toContain("KLON"); // name-only match, ranked below
  });

  it("matches on name and prefers the more prominent field", () => {
    // "London Heathrow" (large) beats "London City" (medium) and "London
    // Corbin" (small) — a name search should land on the airport you meant.
    const names = index.search("london").map((a) => a.ident);
    expect(names[0]).toBe("EGLL");
    expect(names).toContain("KLON");
  });

  it("is case-insensitive and ignores surrounding whitespace", () => {
    expect(index.search("  pariS  ")[0]!.ident).toBe("LFPG");
  });

  it("matches nothing for an empty query (the caller curates the idle list)", () => {
    expect(index.search("")).toEqual([]);
    expect(index.search("   ")).toEqual([]);
  });

  it("honours the limit", () => {
    expect(index.search("EGL", 2)).toHaveLength(2);
  });

  it("returns nothing when nothing matches", () => {
    expect(index.search("zzzz")).toEqual([]);
  });
});
