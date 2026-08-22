import type { Flight } from "./trpc.js";

/**
 * Shareable-permalink codec. The full Flight (minus the recomputable `.pln`,
 * which the export pipeline rebuilds from the route) is JSON-encoded into the
 * URL hash — the app's only "save". No server, no storage; a pasted link
 * rehydrates the exact card without another Opus call.
 */

const VERSION = 1;
const PARAM = "f";

function toBase64Url(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): string {
  const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Drop the heavy export artifacts before sharing — the URL is the budget. */
function slim(flight: Flight): Flight {
  const copy: Flight = { ...flight };
  delete copy.pln;
  delete copy.pln_filename;
  delete copy.tour_md;
  delete copy.tour_md_filename;
  return copy;
}

/** Build a shareable URL for a flight (current origin + encoded hash). */
export function buildPermalink(flight: Flight): string {
  const payload = JSON.stringify({ v: VERSION, f: slim(flight) });
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = `${PARAM}=${toBase64Url(payload)}`;
  return url.toString();
}

/** Read a flight from the current URL hash, or null if absent/invalid. */
export function readPermalink(): Flight | null {
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash.startsWith(`${PARAM}=`)) return null;
  try {
    const data: unknown = JSON.parse(fromBase64Url(hash.slice(PARAM.length + 1)));
    if (!data || typeof data !== "object") return null;
    const { v, f } = data as { v?: number; f?: unknown };
    if (v !== VERSION || !isFlightLike(f)) return null;
    return normalizeWaypoints(f);
  } catch {
    return null;
  }
}

type LegWaypoint = Flight["legs"][number]["waypoints"][number];

/**
 * Normalise each leg's scenic waypoints to the structured shape. Links minted
 * before waypoints carried coordinates encode them as "lat,lon" strings —
 * convert those to user waypoints; keep valid objects; drop anything else.
 *
 * Exported for `history.ts`: a flight read back out of localStorage is the same
 * problem as a flight read out of a URL hash — stored by an older build, and
 * only as trustworthy as its shape.
 */
export function normalizeWaypoints(flight: Flight): Flight {
  let userCount = 0;
  const legs = flight.legs.map((leg) => {
    const raw: unknown = leg.waypoints;
    const waypoints: LegWaypoint[] = (Array.isArray(raw) ? raw : []).flatMap(
      (w: unknown): LegWaypoint[] => {
        if (typeof w === "string") {
          const parts = w.split(/[,\s]+/).map(Number);
          const [lat, lon] = parts;
          if (parts.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lon)) {
            return [];
          }
          return [{ ident: `WP${++userCount}`, kind: "user", lat: lat!, lon: lon! }];
        }
        if (w && typeof w === "object") {
          const wp = w as LegWaypoint;
          if (
            typeof wp.ident === "string" &&
            (wp.kind === "navaid" || wp.kind === "user") &&
            Number.isFinite(wp.lat) &&
            Number.isFinite(wp.lon)
          ) {
            return [wp];
          }
        }
        return [];
      },
    );
    return { ...leg, waypoints };
  });
  return { ...flight, legs };
}

/** Drop the hash without a reload or a new history entry. */
export function clearPermalink(): void {
  history.replaceState(null, "", window.location.pathname + window.location.search);
}

/**
 * Defensive shape guard — the hash (and stored history) is untrusted input,
 * and there is no error boundary between a `true` here and the render tree.
 * Every field the card dereferences without an optional chain must be checked:
 * a truncated or hand-edited link that slips through throws mid-render.
 */
export function isFlightLike(v: unknown): v is Flight {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  if (
    typeof f.overview !== "string" ||
    typeof f.why_this !== "string" ||
    typeof f.rules !== "string"
  ) {
    return false;
  }
  // The stats grid reads these directly (`est_block_min` through formatBlock,
  // `brief.aircraft` through the label map), and the relaxed notes map over
  // the array — all unconditionally.
  if (typeof f.est_block_min !== "number") return false;
  if (!Array.isArray(f.relaxed)) return false;
  const brief = f.brief as Record<string, unknown> | null | undefined;
  if (!brief || typeof brief !== "object" || typeof brief.aircraft !== "string") {
    return false;
  }
  if (!Array.isArray(f.legs) || f.legs.length === 0) return false;
  // Every leg must carry drawable endpoints and a printable distance — a
  // multi-leg link is only as valid as its weakest hop.
  return f.legs.every((raw) => {
    const leg = raw as Record<string, unknown>;
    return (
      typeof leg.from_icao === "string" &&
      typeof leg.to_icao === "string" &&
      typeof leg.from_lat === "number" &&
      typeof leg.from_lon === "number" &&
      typeof leg.to_lat === "number" &&
      typeof leg.to_lon === "number" &&
      typeof leg.dist_nm === "number"
    );
  });
}
