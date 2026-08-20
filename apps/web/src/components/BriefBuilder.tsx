import { Plane, Shuffle } from "lucide-react";
import {
  AIRCRAFT_OPTIONS,
  LEG_OPTIONS,
  REGION_OPTIONS,
  RULES_OPTIONS,
  TIME_OPTIONS,
  VIBE_OPTIONS,
  aircraftDisabledReason,
  legsDisabledReason,
  timeDisabledReason,
  type DialOption,
  type LegChoice,
} from "../dials.js";
import type { Brief, FlightOptions } from "../trpc.js";
import { AirportPicker, type OriginChoice } from "./AirportPicker.js";
import { SegmentedDial, type DialItem } from "./SegmentedDial.js";
import { Button } from "./ui.js";

/** Leg count is always concrete in the draft (defaults to a single hop). */
export type LegCount = NonNullable<Brief["legCount"]>;

export interface Draft {
  timeBand?: Brief["timeBand"];
  aircraft?: Brief["aircraft"];
  region: Brief["region"];
  rules: Brief["rules"];
  vibe: Brief["vibe"];
  legCount: LegCount;
  /** Tour mode — outranks `legCount`, which keeps its last concrete value. */
  tour: boolean;
  /**
   * Optional fixed departure. The draft holds the airport's name alongside its
   * ident so the field can show what was picked; only the ident goes in the brief.
   */
  origin?: OriginChoice;
  /** Optional fixed arrival — the mirror of `origin`. */
  destination?: OriginChoice;
}

/**
 * What the region and vibe dials narrow, given which ends are pinned. Pinning
 * one end turns them onto the other; pinning both leaves them nothing to do.
 */
function endpointHints(draft: Draft): { departure: string; arrival: string } {
  const { origin, destination } = draft;
  if (origin && destination) {
    return {
      departure: "Both ends pinned — Heading flies this exact route.",
      arrival: "Region and vibe no longer apply; only the aircraft's range can refuse it.",
    };
  }
  if (origin) {
    return {
      departure: "Region and vibe now narrow where you fly to.",
      arrival: "Optional — leave it and the dispatcher picks the arrival.",
    };
  }
  if (destination) {
    return {
      departure: "Optional — leave it and the dispatcher picks the departure.",
      arrival: "Region and vibe now narrow where you fly from.",
    };
  }
  return {
    departure: "Optional — leave it and the dispatcher picks the departure too.",
    arrival: "Optional — pin either end, or neither.",
  };
}

interface BriefBuilderProps {
  options: FlightOptions;
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  onGenerate: () => void;
  onSurprise: () => void;
  canGenerate: boolean;
  isPending: boolean;
}

/** Keep only the options the server actually accepts — labels are ours, the set isn't. */
function present<V extends string>(
  opts: DialOption<V>[],
  allowed: readonly string[],
): DialOption<V>[] {
  return opts.filter((o) => allowed.includes(o.value));
}

export function BriefBuilder({
  options,
  draft,
  onChange,
  onGenerate,
  onSurprise,
  canGenerate,
  isPending,
}: BriefBuilderProps) {
  const { dials, viability, maxLegs } = options;
  const hints = endpointHints(draft);

  const timeItems: DialItem<Brief["timeBand"]>[] = present(
    TIME_OPTIONS,
    dials.timeBand,
  ).map((o) => {
    const disabled = draft.aircraft ? !viability[draft.aircraft][o.value] : false;
    return {
      ...o,
      disabled,
      reason: disabled && draft.aircraft
        ? timeDisabledReason(o.value, draft.aircraft)
        : undefined,
    };
  });

  const aircraftItems: DialItem<Brief["aircraft"]>[] = present(
    AIRCRAFT_OPTIONS,
    dials.aircraft,
  ).map((o) => {
    const disabled = draft.timeBand ? !viability[o.value][draft.timeBand] : false;
    return {
      ...o,
      disabled,
      reason: disabled && draft.timeBand
        ? aircraftDisabledReason(o.value, draft.timeBand)
        : undefined,
    };
  });

  // Legs greys out only once time AND aircraft are chosen (max legs depends on
  // both). Picking legs first leaves them all enabled; the server's no-flight
  // path catches any combination that still can't be filled. Tour is exempt
  // from the cap: its legs are each a full single-hop band, so it's viable
  // wherever the time×aircraft cell itself is (which the other dials gate).
  const legItems: DialItem<LegChoice>[] = present(LEG_OPTIONS, [
    ...dials.legCount.map(String),
    ...(options.tourLegs ? ["tour"] : []),
  ]).map((o) => {
    if (o.value === "tour") return o;
    const n = Number(o.value);
    const capped =
      draft.timeBand && draft.aircraft
        ? maxLegs[draft.aircraft][draft.timeBand]
        : undefined;
    const disabled = capped !== undefined && n > capped;
    return {
      ...o,
      disabled,
      reason:
        disabled && draft.timeBand && draft.aircraft
          ? legsDisabledReason(n, draft.timeBand, draft.aircraft)
          : undefined,
    };
  });

  return (
    <section className="rounded-xl border border-line bg-panel/60 shadow-panel backdrop-blur-sm">
      <div className="flex flex-col gap-7 p-5 sm:p-7">
        <SegmentedDial
          placard={draft.tour ? "Time per leg" : "Time available"}
          items={timeItems}
          value={draft.timeBand}
          onChange={(v) => onChange({ timeBand: v })}
        />
        <SegmentedDial
          placard="Aircraft"
          items={aircraftItems}
          value={draft.aircraft}
          onChange={(v) => onChange({ aircraft: v })}
        />
        <div className="flex flex-col gap-2">
          <SegmentedDial
            placard="Legs"
            items={legItems}
            value={draft.tour ? "tour" : (`${draft.legCount}` as LegChoice)}
            onChange={(v) =>
              v === "tour"
                ? onChange({ tour: true })
                : onChange({ tour: false, legCount: Number(v) as LegCount })
            }
          />
          {draft.tour ? (
            <p className="text-xs leading-relaxed text-mute">
              A whole itinerary of ~{options.tourLegs} legs, dispatched in one go —
              the time dial now sizes <span className="text-chalk">each leg</span>,
              not the whole trip. Fly it at your own pace.
            </p>
          ) : null}
        </div>
        <div className="h-px bg-line" />
        <AirportPicker
          placard="Departure"
          value={draft.origin}
          onChange={(origin) => onChange({ origin })}
          hint={hints.departure}
        />
        <AirportPicker
          placard="Arrival"
          value={draft.destination}
          onChange={(destination) => onChange({ destination })}
          hint={hints.arrival}
        />
        <SegmentedDial
          placard="Region"
          items={present(REGION_OPTIONS, dials.region)}
          value={draft.region}
          onChange={(v) => onChange({ region: v })}
        />
        <SegmentedDial
          placard="Flight rules"
          items={present(RULES_OPTIONS, dials.rules)}
          value={draft.rules}
          onChange={(v) => onChange({ rules: v })}
        />
        <SegmentedDial
          placard="Vibe"
          items={present(VIBE_OPTIONS, dials.vibe)}
          value={draft.vibe}
          onChange={(v) => onChange({ vibe: v })}
        />
      </div>

      <div className="border-t border-line p-5 sm:p-7">
        <Button
          variant="primary"
          onClick={onGenerate}
          disabled={!canGenerate || isPending}
          icon={<Plane size={17} strokeWidth={2.2} />}
          className="w-full py-3 text-base"
        >
          {isPending ? "Dispatching…" : "Generate flight"}
        </Button>
        <div className="mt-3 flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            onClick={onSurprise}
            disabled={isPending}
            icon={<Shuffle size={15} />}
          >
            Surprise me
          </Button>
          <p className="text-right text-xs text-mute">
            {canGenerate
              ? "Or let the dispatcher pick everything."
              : "Pick a time and an aircraft — or let the dispatcher decide."}
          </p>
        </div>
      </div>
    </section>
  );
}
