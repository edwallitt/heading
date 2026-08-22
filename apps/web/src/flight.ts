import type { Flight } from "./trpc.js";

/**
 * Pure derivations from a Flight's legs — THE single encoding of the chain
 * invariant (leg N's arrival is leg N+1's departure; the origin appears once).
 * The card header, history rows, route map and anti-repeat list all project
 * from these instead of re-deriving the chain themselves.
 */

/** One airport the trip touches, in stop order. */
export interface FlightStop {
  icao: string;
  name: string;
  lat: number;
  lon: number;
}

/** Origin, then each leg's arrival — the ordered stops of the trip. */
export function flightStops(flight: Flight): FlightStop[] {
  const first = flight.legs[0];
  if (!first) return [];
  return [
    {
      icao: first.from_icao,
      name: first.from_name,
      lat: first.from_lat,
      lon: first.from_lon,
    },
    ...flight.legs.map((l) => ({
      icao: l.to_icao,
      name: l.to_name,
      lat: l.to_lat,
      lon: l.to_lon,
    })),
  ];
}

/** Total distance across all legs, NM. */
export function totalNm(flight: Flight): number {
  return flight.legs.reduce((sum, l) => sum + l.dist_nm, 0);
}

export type LngLat = [number, number];

/** A stop's role on the map: hollow origin, small mid dot, glowing destination. */
export type StopKind = "origin" | "mid" | "dest";

/** A named scenic navaid fix — marker + ident chip on the map. */
export interface RouteFix {
  ident: string;
  coord: LngLat;
}

/** One leg's drawable geometry: endpoints plus any VFR scenic waypoints. */
export interface LegPath {
  from: LngLat;
  to: LngLat;
  /** Every valid waypoint coordinate, as bends in the course line. */
  mids: LngLat[];
  /** Named navaids only — these get a fix marker and an ident chip. */
  fixes: RouteFix[];
}

export interface RouteGeometry {
  legPaths: LegPath[];
  /**
   * One continuous course line: origin, then each leg's mids + arrival. A
   * shared airport (leg N arrival = leg N+1 departure) appears once.
   */
  path: LngLat[];
  /** Airport nodes with labels: origin, each intermediate stop, destination. */
  stops: { coord: LngLat; icao: string; kind: StopKind }[];
}

/**
 * Re-express a path's longitudes so every hop takes the short way round —
 * successive points never differ by more than 180°. Renderers draw exactly
 * the coordinates given: a leg from 179.9 to −179.9 would otherwise render as
 * a ~360° line the wrong way around the globe, with fit-bounds zoomed out to
 * the whole world. Output longitudes may leave [−180, 180] (e.g. 180.4);
 * MapLibre wraps them onto the visible world copy.
 */
export function unwrapLons(path: LngLat[]): LngLat[] {
  let offset = 0;
  let prev: number | undefined;
  return path.map(([lon, lat]) => {
    if (prev !== undefined) {
      const d = lon + offset - prev;
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    const unwrapped: LngLat = [lon + offset, lat];
    prev = unwrapped[0];
    return unwrapped;
  });
}

/**
 * The route as drawable geometry. Pure; empty legs yield empty geometry.
 * Every coordinate — the course line, per-leg views, stop and fix markers —
 * comes from ONE unwrapped pass (see {@link unwrapLons}), so the markers and
 * the line always agree on which world copy they sit on.
 */
export function routeGeometry(legs: Flight["legs"]): RouteGeometry {
  const first = legs[0];
  if (!first) return { legPaths: [], path: [], stops: [] };

  const rawLegs = legs.map((leg) => ({
    leg,
    waypoints: leg.waypoints.filter(
      (w) => Number.isFinite(w.lat) && Number.isFinite(w.lon),
    ),
  }));

  const rawPath: LngLat[] = [[first.from_lon, first.from_lat]];
  for (const { leg, waypoints } of rawLegs) {
    for (const w of waypoints) rawPath.push([w.lon, w.lat]);
    rawPath.push([leg.to_lon, leg.to_lat]);
  }
  const path = unwrapLons(rawPath);

  // Re-thread the unwrapped line into per-leg views; each leg starts where the
  // previous one ended, so a shared airport keeps a single coordinate.
  let i = 0;
  const origin = path[i++]!;
  let from = origin;
  const legPaths: LegPath[] = rawLegs.map(({ waypoints }) => {
    const mids = waypoints.map(() => path[i++]!);
    const to = path[i++]!;
    const fixes: RouteFix[] = waypoints.flatMap((w, k) =>
      w.kind === "navaid" ? [{ ident: w.ident, coord: mids[k]! }] : [],
    );
    const lp: LegPath = { from, to, mids, fixes };
    from = to;
    return lp;
  });

  const stops: RouteGeometry["stops"] = [
    { coord: origin, icao: first.from_icao, kind: "origin" },
    ...legs.map((leg, idx) => ({
      coord: legPaths[idx]!.to,
      icao: leg.to_icao,
      kind: (idx === legs.length - 1 ? "dest" : "mid") as StopKind,
    })),
  ];

  return { legPaths, path, stops };
}
