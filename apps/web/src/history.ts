import { isFlightLike, normalizeWaypoints } from "./permalink.js";
import type { Flight } from "./trpc.js";

/**
 * Local dispatch history. The app has no database, so the last few flights this
 * browser dispatched live in `localStorage` — enough to scroll back through the
 * session's flying without an account or a round trip.
 *
 * Unlike the permalink codec this keeps the `.pln`: there is no URL length to
 * respect here, and carrying it means a flight pulled out of history can still
 * be downloaded. Twenty entries of a few KB each stays far inside the quota.
 */

const KEY = "heading.history.v1";
const CAP = 20;

/** One dispatched flight, with when it was dispatched. */
export interface FlightRecord {
  /** Stable list key; unique per record, not per route. */
  id: string;
  /** ISO timestamp of the dispatch. */
  at: string;
  flight: Flight;
}

/**
 * A collision-resistant local id. Deliberately not `crypto.randomUUID()`, which
 * needs a secure context — the dev server reached over a LAN IP is not one, and
 * a 20-item local list has no need of cryptographic uniqueness.
 */
function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Read the stored history, dropping anything that no longer parses. */
export function loadHistory(): FlightRecord[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return []; // storage disabled (private mode, blocked cookies)
  }
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.flatMap((entry: unknown): FlightRecord[] => {
      if (!entry || typeof entry !== "object") return [];
      const r = entry as Record<string, unknown>;
      if (typeof r.id !== "string" || typeof r.at !== "string") return [];
      if (!isFlightLike(r.flight)) return [];
      return [{ id: r.id, at: r.at, flight: normalizeWaypoints(r.flight) }];
    });
  } catch {
    return [];
  }
}

function save(records: FlightRecord[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {
    // Quota or disabled storage — history is a convenience, never a blocker.
  }
}

/**
 * Prepend a freshly dispatched flight and return the new history.
 *
 * Only flights *this browser dispatched* are recorded — a flight opened from a
 * pasted permalink is someone else's, and recording it would also re-add itself
 * on every page reload. Don't "fix" that by recording shared flights too.
 */
export function recordFlight(flight: Flight, now = new Date()): FlightRecord[] {
  const record: FlightRecord = { id: newId(), at: now.toISOString(), flight };
  const next = [record, ...loadHistory()].slice(0, CAP);
  save(next);
  return next;
}

/** Drop one record by id and return the new history. */
export function removeFlight(id: string): FlightRecord[] {
  const next = loadHistory().filter((r) => r.id !== id);
  save(next);
  return next;
}

/** Empty the history. */
export function clearHistory(): FlightRecord[] {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // As above — nothing to do if storage is unavailable.
  }
  return [];
}

/** "just now", "12 min ago", "3 hr ago", "2 days ago" — coarse on purpose. */
export function relativeTime(iso: string, now = new Date()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const min = Math.floor((now.getTime() - then) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.floor(hr / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
