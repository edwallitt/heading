import { inBoundingBox } from "../lib/geo.js";
import type { Airport, BBox, Region } from "../types.js";

/**
 * Typed in-memory index over the baked airport set. Pure data structure: build
 * it from any `Airport[]` (the generated asset at boot, or fixtures in tests).
 *
 * A region map plus a bounding-box scan keep the candidate-pair query fast
 * without a database — queries never scan the whole set unless the region is
 * "anywhere".
 */
export class AirportIndex {
  readonly all: readonly Airport[];
  private readonly byRegionMap: Map<Region, Airport[]>;
  private readonly byIdentMap: Map<string, Airport>;

  constructor(airports: readonly Airport[]) {
    // Sort once by ident so every downstream query is deterministic.
    this.all = [...airports].sort((a, b) => a.ident.localeCompare(b.ident));
    this.byRegionMap = new Map();
    this.byIdentMap = new Map();
    for (const a of this.all) {
      let bucket = this.byRegionMap.get(a.region);
      if (!bucket) {
        bucket = [];
        this.byRegionMap.set(a.region, bucket);
      }
      bucket.push(a);
      this.byIdentMap.set(a.ident, a);
    }
  }

  /** One airport by ICAO ident (case-insensitive), or undefined if unknown. */
  byIdent(ident: string): Airport | undefined {
    return this.byIdentMap.get(ident.trim().toUpperCase());
  }

  /** Airports in a region, or the whole set when region is "anywhere". */
  inRegion(region: Region | "anywhere"): readonly Airport[] {
    if (region === "anywhere") return this.all;
    return this.byRegionMap.get(region) ?? [];
  }

  /**
   * Airports inside `box`, optionally restricted to a region. Scans the region
   * pool (or the whole set for "anywhere"), never more.
   */
  withinBox(box: BBox, region: Region | "anywhere" = "anywhere"): Airport[] {
    const pool = this.inRegion(region);
    return pool.filter((a) => inBoundingBox(a, box));
  }

  /**
   * Typeahead over ident and name, for the origin picker. Matches are ranked
   * exact ident → ident prefix → name prefix → name substring, and within a
   * rank the more prominent field wins (so "london" surfaces Heathrow before a
   * grass strip in London, Kentucky).
   *
   * An empty query matches nothing — what an idle picker should show is a
   * curation decision, made by the caller. A linear scan of the whole set is
   * sub-millisecond at this size, so there is no extra index to maintain.
   */
  search(query: string, limit = 20): Airport[] {
    const q = query.trim().toUpperCase();
    if (q === "") return [];

    const scored: { airport: Airport; rank: number }[] = [];
    for (const a of this.all) {
      const rank = matchRank(a, q);
      if (rank !== null) scored.push({ airport: a, rank });
    }
    scored.sort(
      (x, y) =>
        x.rank - y.rank ||
        prominence(y.airport) - prominence(x.airport) ||
        x.airport.ident.localeCompare(y.airport.ident),
    );
    return scored.slice(0, limit).map((s) => s.airport);
  }
}

/** Match strength of one airport against an upper-cased query; null = no match. */
function matchRank(a: Airport, q: string): number | null {
  if (a.ident === q) return 0;
  if (a.ident.startsWith(q)) return 1;
  const name = a.name.toUpperCase();
  if (name.startsWith(q)) return 2;
  if (name.includes(q)) return 3;
  return null;
}

/** Coarse "how likely is this the one you meant" score for ranking ties. */
function prominence(a: Airport): number {
  const size = a.type === "large_airport" ? 2 : a.type === "medium_airport" ? 1 : 0;
  return size * 2 + (a.ifr_capable ? 1 : 0);
}

/** Build an index from a plain airport array. */
export function buildAirportIndex(airports: readonly Airport[]): AirportIndex {
  return new AirportIndex(airports);
}
