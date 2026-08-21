import { Plane } from "lucide-react";
import {
  AIRCRAFT_OPTIONS,
  LEG_OPTIONS,
  REGION_OPTIONS,
  RULES_OPTIONS,
  TIME_OPTIONS,
  VIBE_OPTIONS,
  type DialOption,
  type LegChoice,
} from "../dials.js";
import type { Draft } from "./BriefBuilder.js";
import { Button } from "./ui.js";

/**
 * Compact overrides for values whose dial labels don't fit a strip slot
 * ("Surprise me" → "Surprise"). Anything unlisted uses its dial label.
 */
const COMPACT: Record<string, string> = {
  north_america: "N. Am",
  south_america: "S. Am",
  anywhere: "Any",
  caribbean: "Carib.",
  urban: "City",
  hub: "Hub",
  oceanic: "Ocean",
  "1": "Single",
  small_prop: "Prop",
  regional_jet: "Reg. jet",
};
/** Vibe "any" reads as Surprise; rules "any" must stay "Any" — key them apart. */
const VIBE_COMPACT: Record<string, string> = { any: "Surprise" };

/** Display label for a dial value, from the same lists the dials render. */
function labelOf<V extends string>(
  options: DialOption<V>[],
  value: V | undefined,
  compact: Record<string, string> = COMPACT,
): string | undefined {
  if (value !== undefined && compact[value]) return compact[value];
  return options.find((o) => o.value === value)?.label;
}

function Slot({ label, value }: { label: string; value: string | undefined }) {
  return (
    <div className="min-w-0 flex-1 border-r border-dashed border-line px-2 text-center last:border-r-0 sm:px-3">
      <span className="placard block text-[0.55rem]">{label}</span>
      {value ? (
        <span className="block truncate font-instrument text-xs font-semibold text-chalk sm:text-sm">
          {value}
        </span>
      ) : (
        <span
          className="block font-instrument text-xs tracking-[0.2em] text-line sm:text-sm"
          aria-label={`${label} not set`}
        >
          — —
        </span>
      )}
    </div>
  );
}

interface DispatchStripProps {
  draft: Draft;
  onGenerate: () => void;
  canGenerate: boolean;
  isPending: boolean;
}

/**
 * The dispatch strip — a flight-progress strip pinned to the bottom of the
 * viewport. Each dial the pilot sets fills a slot (unset slots read as
 * dashes), and Generate lives here, so the assembled brief and its trigger
 * are always in view no matter how far the dials have scrolled.
 */
export function DispatchStrip({
  draft,
  onGenerate,
  canGenerate,
  isPending,
}: DispatchStripProps) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-ink/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-deck items-center gap-2 px-4 py-2.5 sm:gap-3">
        <div
          className="flex min-w-0 flex-1 items-stretch rounded-lg border border-line bg-ink/60 py-1.5"
          role="group"
          aria-label="Assembled brief"
        >
          <Slot
            label={draft.tour ? "Time/leg" : "Time"}
            value={labelOf(TIME_OPTIONS, draft.timeBand)}
          />
          <Slot label="Aircraft" value={labelOf(AIRCRAFT_OPTIONS, draft.aircraft)} />
          <Slot
            label="Legs"
            value={labelOf(
              LEG_OPTIONS,
              (draft.tour ? "tour" : `${draft.legCount}`) as LegChoice,
            )}
          />
          <div className="hidden min-w-0 flex-1 sm:contents">
            <Slot label="Region" value={labelOf(REGION_OPTIONS, draft.region)} />
            <Slot label="Rules" value={labelOf(RULES_OPTIONS, draft.rules, {})} />
            <Slot
              label="Vibe"
              value={labelOf(VIBE_OPTIONS, draft.vibe, VIBE_COMPACT)}
            />
          </div>
        </div>
        <Button
          variant="primary"
          onClick={onGenerate}
          disabled={!canGenerate || isPending}
          icon={<Plane size={16} strokeWidth={2.2} />}
          className="shrink-0"
        >
          {isPending ? "Dispatching…" : "Generate"}
        </Button>
      </div>
    </div>
  );
}
