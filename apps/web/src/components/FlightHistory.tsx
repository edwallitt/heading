import { History, Trash2, X } from "lucide-react";
import { aircraftLabel } from "../dials.js";
import { relativeTime, type FlightRecord } from "../history.js";
import type { Flight } from "../trpc.js";
import { Button } from "./ui.js";

/** Origin then each arrival — the ordered stops, same as the result card's header. */
function stops(flight: Flight): string[] {
  const first = flight.legs[0];
  if (!first) return [];
  return [first.from_icao, ...flight.legs.map((l) => l.to_icao)];
}

function totalNm(flight: Flight): number {
  return Math.round(flight.legs.reduce((sum, l) => sum + l.dist_nm, 0));
}

/**
 * A 44×26 px trace of the actual route, from the leg coordinates every stored
 * flight already carries: hollow-ring origin, filled-magenta destination —
 * the same vocabulary as the route map's markers. A one-hop dash, a dogleg
 * and a six-leg tour read as different species before a single ICAO is read.
 */
function RouteGlyph({ flight }: { flight: Flight }) {
  const legs = flight.legs;
  const first = legs[0];
  if (!first) return null;

  const pts: [number, number][] = [
    [first.from_lon, first.from_lat],
    ...legs.map((l): [number, number] => [l.to_lon, l.to_lat]),
  ];
  // Local equirectangular projection: fine at route scale, and a glyph.
  const meanLat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const k = Math.cos((meanLat * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * k);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(Math.max(...xs) - minX, 1e-6);
  const spanY = Math.max(Math.max(...ys) - minY, 1e-6);
  const W = 44;
  const H = 26;
  const PAD = 4;
  const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
  const ox = (W - scale * spanX) / 2;
  const oy = (H - scale * spanY) / 2;
  const toXY = (i: number): [number, number] => [
    ox + (xs[i]! - minX) * scale,
    H - (oy + (ys[i]! - minY) * scale), // north up
  ];
  const xy = pts.map((_, i) => toXY(i));
  const [x0, y0] = xy[0]!;
  const [x1, y1] = xy[xy.length - 1]!;

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="shrink-0">
      <polyline
        points={xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
        fill="none"
        stroke="#EC5FA4"
        strokeWidth={1.5}
        strokeLinejoin="round"
        opacity={0.9}
      />
      <circle cx={x0} cy={y0} r={2} fill="#0E1419" stroke="#8696A3" strokeWidth={1} />
      <circle cx={x1} cy={y1} r={2} fill="#EC5FA4" />
    </svg>
  );
}

interface FlightHistoryProps {
  records: FlightRecord[];
  /** Id of the record currently on screen, if any — highlighted in the list. */
  activeId?: string;
  onOpen: (record: FlightRecord) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

/**
 * The local dispatch log: every flight this browser generated, newest first.
 * Selecting one re-renders its card from storage — no server call, no new
 * Opus spend.
 */
export function FlightHistory({
  records,
  activeId,
  onOpen,
  onRemove,
  onClear,
}: FlightHistoryProps) {
  if (records.length === 0) return null;

  return (
    <section className="rounded-xl border border-line bg-panel/60 shadow-panel">
      <div className="flex items-center justify-between border-b border-line px-5 py-3 sm:px-7">
        <span className="flex items-center gap-2">
          <History size={14} className="text-mute" />
          <span className="placard">Recent dispatches</span>
          <span className="font-instrument text-xs tabular-nums text-mute/70">
            {records.length}
          </span>
        </span>
        <Button
          variant="ghost"
          icon={<Trash2 size={13} />}
          onClick={onClear}
          className="px-2 py-1 text-xs"
        >
          Clear
        </Button>
      </div>

      <ul className="divide-y divide-line">
        {records.map((r) => {
          const chain = stops(r.flight);
          const active = r.id === activeId;
          return (
            <li key={r.id} className="flex items-stretch">
              <button
                type="button"
                onClick={() => onOpen(r)}
                aria-current={active ? "true" : undefined}
                className={`flex min-w-0 flex-1 items-center gap-3 px-5 py-3 text-left transition hover:bg-panel-hi/50 sm:px-7 ${
                  active ? "bg-panel-hi/60" : ""
                }`}
              >
                <RouteGlyph flight={r.flight} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-1.5 font-instrument text-sm tracking-wide text-chalk">
                    {chain.map((icao, idx) => (
                      <span key={`${icao}-${idx}`}>
                        {idx > 0 ? <span className="mr-1.5 text-course/70">→</span> : null}
                        {icao}
                      </span>
                    ))}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-mute">
                    {r.flight.tour_name ? `${r.flight.tour_name} · ` : ""}
                    {aircraftLabel(r.flight.brief.aircraft)} · {r.flight.rules} ·{" "}
                    {relativeTime(r.at)}
                  </span>
                </span>
                <span className="shrink-0 font-instrument text-xs tabular-nums text-mute">
                  {totalNm(r.flight).toLocaleString()} NM
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRemove(r.id)}
                aria-label={`Remove ${chain.join(" to ")} from history`}
                className="shrink-0 px-4 text-mute/50 transition hover:text-chalk"
              >
                <X size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
