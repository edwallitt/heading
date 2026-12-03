import { describe, expect, it } from "vitest";
import { getAircraft } from "../data/aircraft.js";
import type { Airport } from "../types.js";
import { formatStop } from "./buildPrompt.js";

const field = (over: Partial<Airport> = {}): Airport => ({
  ident: "LOWI",
  name: "Innsbruck Airport",
  type: "medium_airport",
  iso_country: "AT",
  region: "europe",
  lat: 47.26,
  lon: 11.34,
  elev_ft: 1907,
  longest_rwy_ft: 6562,
  longest_paved_rwy_ft: 6500,
  ifr_capable: true,
  rwy_headings: [],
  rwy_lighted: true,
  rwy_surface: "asphalt",
  freqs: [],
  relief_ft: 6987,
  mag_var_deg: 0,
  vibe_tags: ["mountain"],
  ...over,
});

describe("formatStop", () => {
  it("gives the model size, elevation, surrounding terrain and runway", () => {
    expect(formatStop(field(), getAircraft("small_prop"))).toBe(
      "LOWI Innsbruck Airport (AT, medium, elev 1907 ft, terrain +6987 ft, rwy 6562 ft)",
    );
  });

  it("omits negligible terrain and quotes paved length for jets", () => {
    expect(formatStop(field({ relief_ft: 400, type: "large_airport" }), getAircraft("airliner"))).toBe(
      "LOWI Innsbruck Airport (AT, large, elev 1907 ft, rwy 6500 ft)",
    );
  });
});
