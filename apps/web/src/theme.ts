/**
 * Theme values needed as *raw values* — canvas, SVG and marker `cssText`
 * contexts that can't use Tailwind classes. `COLORS` mirrors the palette in
 * `tailwind.config.js`; change the two together. Everything class-based keeps
 * using the Tailwind tokens directly.
 */
export const COLORS = {
  /** Page base — an unlit bezel. */
  ink: "#0E1419",
  /** Hairlines, dividers, borders. */
  line: "#2A3742",
  /** Placards, secondary text. */
  mute: "#8696A3",
  /** Primary text — soft instrument white. */
  chalk: "#EAEFF2",
  /** The EFIS course line — the single primary accent. */
  course: "#EC5FA4",
  courseDim: "#7A3056",
} as const;

/**
 * Whether the user asked for reduced motion, read ONCE at module load.
 * Deliberately a constant, not a live query: the app's animations are one-shot
 * flourishes (the course draw, the compass sweep), and every consumer must
 * agree for a given page load. `false` under SSR/tests keeps it deterministic.
 */
export const prefersReducedMotion: boolean =
  typeof window !== "undefined" &&
  Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
