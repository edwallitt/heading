import { describe, expect, it } from "vitest";
import { flightStops, routeGeometry, totalNm, unwrapLons } from "./flight.js";
import type { Flight } from "./trpc.js";

type Leg = Flight["legs"][number];

function leg(partial: Partial<Leg> & Pick<Leg, "from_icao" | "to_icao">): Leg {
  return {
    from_name: `${partial.from_icao} name`,
    to_name: `${partial.to_icao} name`,
    from_lat: 0,
    from_lon: 0,
    to_lat: 1,
    to_lon: 1,
    dist_nm: 100,
    cruise_level: "5500",
    waypoints: [],
    ...partial,
  } as Leg;
}

function makeFlight(legs: Leg[]): Flight {
  return { legs } as unknown as Flight;
}

describe("flightStops", () => {
  it("returns nothing for a flight with no legs", () => {
    expect(flightStops(makeFlight([]))).toEqual([]);
  });

  it("returns origin then arrival for a single hop, with names and coords", () => {
    const stops = flightStops(
      makeFlight([
        leg({
          from_icao: "LSZG",
          to_icao: "LSZS",
          from_name: "Grenchen",
          to_name: "Samedan",
          from_lat: 47.18,
          from_lon: 7.41,
          to_lat: 46.53,
          to_lon: 9.88,
        }),
      ]),
    );
    expect(stops).toEqual([
      { icao: "LSZG", name: "Grenchen", lat: 47.18, lon: 7.41 },
      { icao: "LSZS", name: "Samedan", lat: 46.53, lon: 9.88 },
    ]);
  });

  it("lists a shared airport once on a multi-leg chain", () => {
    const stops = flightStops(
      makeFlight([
        leg({ from_icao: "A", to_icao: "B" }),
        leg({ from_icao: "B", to_icao: "C" }),
      ]),
    );
    expect(stops.map((s) => s.icao)).toEqual(["A", "B", "C"]);
  });
});

describe("totalNm", () => {
  it("sums the leg distances", () => {
    const flight = makeFlight([
      leg({ from_icao: "A", to_icao: "B", dist_nm: 73 }),
      leg({ from_icao: "B", to_icao: "C", dist_nm: 84 }),
    ]);
    expect(totalNm(flight)).toBe(157);
  });
});

describe("routeGeometry", () => {
  it("returns empty geometry for no legs", () => {
    expect(routeGeometry([])).toEqual({ legPaths: [], path: [], stops: [] });
  });

  it("threads waypoints into the course line and lists stops with roles", () => {
    const legs: Leg[] = [
      leg({
        from_icao: "A",
        to_icao: "B",
        from_lon: 0,
        from_lat: 0,
        to_lon: 2,
        to_lat: 2,
        waypoints: [
          { ident: "WIL", kind: "navaid", lat: 1, lon: 1 },
          { ident: "WP1", kind: "user", lat: 1.5, lon: 1.5 },
        ] as Leg["waypoints"],
      }),
      leg({ from_icao: "B", to_icao: "C", from_lon: 2, from_lat: 2, to_lon: 4, to_lat: 4 }),
    ];
    const geo = routeGeometry(legs);

    // Path: origin, leg-1 waypoints, B (once), then C.
    expect(geo.path).toEqual([
      [0, 0],
      [1, 1],
      [1.5, 1.5],
      [2, 2],
      [4, 4],
    ]);
    expect(geo.stops).toEqual([
      { coord: [0, 0], icao: "A", kind: "origin" },
      { coord: [2, 2], icao: "B", kind: "mid" },
      { coord: [4, 4], icao: "C", kind: "dest" },
    ]);
    // Only the named navaid is a fix; the raw point is just a bend.
    expect(geo.legPaths[0]!.fixes.map((f) => f.ident)).toEqual(["WIL"]);
    expect(geo.legPaths[1]!.mids).toEqual([]);
  });

  it("marks the only arrival of a single hop as the destination", () => {
    const geo = routeGeometry([leg({ from_icao: "A", to_icao: "B" })]);
    expect(geo.stops.map((s) => s.kind)).toEqual(["origin", "dest"]);
  });

  it("drops waypoints with non-finite coordinates", () => {
    const geo = routeGeometry([
      leg({
        from_icao: "A",
        to_icao: "B",
        waypoints: [
          { ident: "BAD", kind: "navaid", lat: Number.NaN, lon: 1 },
        ] as Leg["waypoints"],
      }),
    ]);
    expect(geo.legPaths[0]!.mids).toEqual([]);
    expect(geo.legPaths[0]!.fixes).toEqual([]);
  });

  it("keeps a dateline-crossing route on one world copy", () => {
    // Pago Pago-ish → Nadi-ish: −170 to 177 the short way is westward, past
    // −180 — never a 347° line the wrong way around the globe.
    const geo = routeGeometry([
      leg({
        from_icao: "NSTU",
        to_icao: "NFFN",
        from_lon: -170,
        from_lat: -14,
        to_lon: 177,
        to_lat: -18,
      }),
    ]);
    expect(geo.path).toEqual([
      [-170, -14],
      [-183, -18],
    ]);
    expect(geo.stops[1]!.coord).toEqual([-183, -18]);
    expect(geo.legPaths[0]!.to).toEqual([-183, -18]);
  });
});

describe("unwrapLons", () => {
  it("carries an eastbound dateline crossing past 180 instead of jumping to −180", () => {
    expect(unwrapLons([[179.5, 0], [-179.5, 1]])).toEqual([
      [179.5, 0],
      [180.5, 1],
    ]);
  });

  it("unwinds the offset when the path comes back across", () => {
    expect(unwrapLons([[179.5, 0], [-179.5, 1], [178, 2]])).toEqual([
      [179.5, 0],
      [180.5, 1],
      [178, 2],
    ]);
  });

  it("leaves an ordinary path untouched", () => {
    expect(unwrapLons([[7.4, 47.2], [9.9, 46.5]])).toEqual([
      [7.4, 47.2],
      [9.9, 46.5],
    ]);
  });
});
