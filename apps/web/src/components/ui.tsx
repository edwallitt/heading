import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-course text-ink font-semibold border border-course hover:brightness-110 shadow-course disabled:bg-course-dim disabled:border-course-dim disabled:text-ink/60 disabled:shadow-none",
  secondary:
    "bg-panel text-chalk border border-line hover:border-mute hover:bg-panel-hi",
  ghost:
    "bg-transparent text-mute border border-transparent hover:text-chalk hover:border-line",
};

/**
 * The dial-segment vocabulary — the selected/idle field classes and the glowing
 * status dot — shared by SegmentedDial and the airport picker's closed field,
 * so the app's core control look is defined once. (Disabled styling stays with
 * SegmentedDial; it's the only control that greys out.)
 */
export const SEGMENT = {
  selected: "border-course bg-course/[0.08] text-chalk shadow-course",
  idle: "border-line bg-panel text-mute hover:border-mute hover:text-chalk",
  dotLit: "bg-course shadow-[0_0_8px_1px_rgba(236,95,164,0.8)]",
} as const;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  icon?: ReactNode;
}

/** Instrument-styled action button. */
export function Button({
  variant = "secondary",
  icon,
  children,
  className = "",
  ...rest
}: ButtonProps) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-md px-4 py-2.5 font-instrument text-sm tracking-wide transition disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

/**
 * Live UTC readout for the header. Every time the app prints is Zulu (golden
 * hour, METAR observations); this is what Zulu is *now*. Minute precision —
 * the interval just keeps it honest across the minute boundary.
 */
export function ZuluClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const mm = String(now.getUTCMinutes()).padStart(2, "0");
  return (
    <span
      className="rounded-lg border border-line bg-ink/70 px-2.5 py-1.5 font-instrument text-base font-semibold tabular-nums tracking-wide text-chalk"
      aria-label={`Current UTC time ${hh}:${mm} Zulu`}
    >
      {hh}:{mm}
      <span className="text-course">Z</span>
    </span>
  );
}

/** A single instrument readout: an uppercase placard over a value. */
export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <span className="placard">{label}</span>
      <span className="font-instrument text-lg font-medium tabular-nums text-chalk">
        {children}
      </span>
    </div>
  );
}
