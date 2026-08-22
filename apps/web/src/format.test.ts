import { describe, expect, it } from "vitest";
import {
  formatBlock,
  formatCruise,
  formatMhz,
  runwaySummary,
  weatherSummary,
  zulu,
  type StopFacility,
  type StopWeather,
} from "./format.js";

function weather(partial: Partial<StopWeather>): StopWeather {
  return {
    icao: "LSZS",
    raw: "LSZS 201750Z ...",
    category: "VFR",
    wind_dir_deg: null,
    wind_kt: null,
    gust_kt: null,
    visibility_sm: null,
    ceiling_ft: null,
    temp_c: null,
    observed_utc: null,
    ...partial,
  } as StopWeather;
}

describe("formatCruise", () => {
  it("uppercases flight levels and passes them through", () => {
    expect(formatCruise("fl090")).toBe("FL090");
    expect(formatCruise("FL120")).toBe("FL120");
  });

  it("groups plain feet", () => {
    expect(formatCruise("7500")).toBe("7,500 ft");
  });

  it("returns non-numeric levels untouched", () => {
    expect(formatCruise("unknown")).toBe("unknown");
  });
});

describe("weatherSummary", () => {
  it("joins wind, visibility, ceiling and temperature", () => {
    const line = weatherSummary(
      weather({
        wind_dir_deg: 40,
        wind_kt: 12,
        gust_kt: 22,
        visibility_sm: 10,
        ceiling_ft: 3500,
        temp_c: 18,
      }),
    );
    expect(line).toBe("040° 12G22 kt · 10 SM · ceil 3,500 ft · 18°C");
  });

  it("reports variable wind as VRB and no gust without a suffix", () => {
    expect(weatherSummary(weather({ wind_kt: 5 }))).toBe("VRB 5 kt");
  });

  it("reports zero wind as calm", () => {
    expect(weatherSummary(weather({ wind_kt: 0 }))).toBe("calm");
  });

  it("returns an empty line when the report carries nothing", () => {
    expect(weatherSummary(weather({}))).toBe("");
  });
});

describe("runwaySummary", () => {
  const facility = (partial: Partial<StopFacility>): StopFacility =>
    ({
      icao: "EGPR",
      longest_rwy_ft: 2776,
      rwy_surface: "asphalt",
      rwy_lighted: false,
      freqs: [],
      ...partial,
    }) as StopFacility;

  it("names only the length for an unremarkable surface", () => {
    expect(runwaySummary(facility({}))).toBe("2,776 ft");
  });

  it("names a noteworthy surface, and lighting only as a positive", () => {
    expect(runwaySummary(facility({ rwy_surface: "sand", rwy_lighted: true }))).toBe(
      "2,776 ft · sand · lit",
    );
  });
});

describe("formatMhz", () => {
  it("prints only the decimals a frequency needs", () => {
    expect(formatMhz(118.5)).toBe("118.5");
    expect(formatMhz(121.975)).toBe("121.975");
  });

  it("keeps one decimal on a whole-number frequency", () => {
    expect(formatMhz(118)).toBe("118.0");
  });
});

describe("zulu", () => {
  it("slices an ISO timestamp to HH:MMZ", () => {
    expect(zulu("2026-06-21T19:27:00.000Z")).toBe("19:27Z");
  });
});

describe("formatBlock", () => {
  it("prints minutes alone under an hour", () => {
    expect(formatBlock(40)).toBe("40 min");
  });

  it("prints whole hours without minutes", () => {
    expect(formatBlock(120)).toBe("2 hr");
  });

  it("prints compact hours and minutes otherwise", () => {
    expect(formatBlock(246)).toBe("4h 6m");
  });
});
