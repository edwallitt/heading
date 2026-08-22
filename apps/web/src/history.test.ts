// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearHistory,
  loadHistory,
  recordFlight,
  relativeTime,
  removeFlight,
} from "./history.js";
import type { Flight } from "./trpc.js";

const KEY = "heading.history.v1";

/** A flight carrying the fields the shape guard checks. */
function makeFlight(from = "LSZG", to = "LSZS"): Flight {
  return {
    overview: "A short scenic hop.",
    why_this: "Good weather, easy nav.",
    rules: "VFR",
    brief: { aircraft: "small_prop" },
    relaxed: [],
    est_block_min: 52,
    legs: [
      {
        from_icao: from,
        to_icao: to,
        from_name: "Grenchen",
        to_name: "Samedan",
        from_lat: 47.18,
        from_lon: 7.41,
        to_lat: 46.53,
        to_lon: 9.88,
        dist_nm: 92,
        cruise_level: "9500",
        waypoints: [],
      },
    ],
    pln: "<xml>heavy</xml>",
    pln_filename: "LSZG-LSZS.pln",
  } as unknown as Flight;
}

describe("history", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips a dispatched flight", () => {
    recordFlight(makeFlight());
    const [record] = loadHistory();
    expect(record?.flight.legs[0]?.from_icao).toBe("LSZG");
    expect(record?.id).toBeTruthy();
    expect(Number.isFinite(Date.parse(record!.at))).toBe(true);
  });

  it("keeps the .pln, unlike the permalink codec", () => {
    recordFlight(makeFlight());
    expect(loadHistory()[0]?.flight.pln).toBe("<xml>heavy</xml>");
  });

  it("returns newest first", () => {
    recordFlight(makeFlight("EGPH", "EGPO"));
    recordFlight(makeFlight("LFPG", "LFMN"));
    expect(loadHistory().map((r) => r.flight.legs[0]?.from_icao)).toEqual([
      "LFPG",
      "EGPH",
    ]);
  });

  it("mints a distinct id per record, even for the same route", () => {
    recordFlight(makeFlight());
    recordFlight(makeFlight());
    const [a, b] = loadHistory();
    expect(a?.id).not.toBe(b?.id);
  });

  it("caps the log at 20 entries", () => {
    for (let i = 0; i < 25; i++) recordFlight(makeFlight(`AA${i}`, "ZZZZ"));
    const records = loadHistory();
    expect(records).toHaveLength(20);
    expect(records[0]?.flight.legs[0]?.from_icao).toBe("AA24");
  });

  it("survives corrupt storage", () => {
    localStorage.setItem(KEY, "{not json");
    expect(loadHistory()).toEqual([]);
  });

  it("drops entries that no longer match the flight shape", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify([
        { id: "a", at: new Date().toISOString(), flight: { legs: [] } },
        { id: "b", at: new Date().toISOString(), flight: makeFlight() },
        { id: "c", flight: makeFlight() }, // no timestamp
      ]),
    );
    expect(loadHistory().map((r) => r.id)).toEqual(["b"]);
  });

  it("removes one record and clears the rest", () => {
    recordFlight(makeFlight("EGPH", "EGPO"));
    recordFlight(makeFlight("LFPG", "LFMN"));
    const [newest] = loadHistory();
    expect(removeFlight(newest!.id).map((r) => r.flight.legs[0]?.from_icao)).toEqual([
      "EGPH",
    ]);
    expect(clearHistory()).toEqual([]);
    expect(loadHistory()).toEqual([]);
  });

  describe("disabled storage (private mode / blocked cookies)", () => {
    // History is a convenience, never a blocker: every storage failure —
    // read, write, or remove — must degrade to "no history", not a throw.
    afterEach(() => vi.restoreAllMocks());

    it("loads as empty when reading storage throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });
      expect(loadHistory()).toEqual([]);
    });

    it("still returns the new record when writing storage throws", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("quota");
      });
      const records = recordFlight(makeFlight());
      expect(records).toHaveLength(1); // caller gets the record; storage is best-effort
    });

    it("clears to empty even when removing the key throws", () => {
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new Error("denied");
      });
      expect(clearHistory()).toEqual([]);
    });
  });

  it("describes ages coarsely", () => {
    const now = new Date("2026-08-09T12:00:00Z");
    const ago = (min: number) =>
      relativeTime(new Date(now.getTime() - min * 60_000).toISOString(), now);
    expect(ago(0)).toBe("just now");
    expect(ago(12)).toBe("12 min ago");
    expect(ago(3 * 60)).toBe("3 hr ago");
    expect(ago(26 * 60)).toBe("yesterday");
    expect(ago(3 * 24 * 60)).toBe("3 days ago");
  });
});
