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
                className={`flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3 text-left transition hover:bg-panel-hi/50 sm:px-7 ${
                  active ? "bg-panel-hi/60" : ""
                }`}
              >
                <span className="min-w-0">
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
