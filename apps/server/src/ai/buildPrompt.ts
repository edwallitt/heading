import type { AircraftProfile } from "../data/aircraft.js";
import { NOTABLE_HOOKS } from "../data/notable.js";
import { chainIdents, type CandidateChain } from "../lib/candidatePairs.js";
import { describeWeather } from "../weather/metar.js";
import type { Airport, AirportWeather, Brief, RelaxationStep, Rules } from "../types.js";

export interface BuildPromptInput {
  brief: Brief;
  chains: CandidateChain[];
  relaxed: RelaxationStep[];
  aircraft: AircraftProfile;
  /** Resolved flight rules (drives whether VFR waypoints are invited). */
  rules: Rules;
  /** Idents to avoid if possible (anti-repeat; Phase 5 wires the source). */
  excludeRecent?: string[];
  /**
   * Per-chain scenic navaid suggestions, aligned with `chains` by index (VFR
   * briefs only). Each entry is prompt-ready, e.g. `"WIL (VOR-DME)"`.
   */
  navaidsByChain?: string[][];
  /** Latest METARs by ident, for the stations in the pool that reported. */
  weather?: Map<string, AirportWeather>;
  /** On a retry, the validation error from the previous attempt. */
  previousError?: string;
  /**
   * True once the model's one-shot reroll is spent (this prompt shows the
   * fresh slate, or the reroll came back empty) — the prompt must say so.
   */
  rerollUsed?: boolean;
}

const SYSTEM = `You are a flight dispatcher for a Microsoft Flight Simulator pilot.

You are given a numbered list of REAL, pre-validated trips. Each trip is one or more legs; a multi-leg trip is an open chain (A→B→C) where you land at every stop. The list is deliberately diverse — different countries and corners of the search area — so there is a real choice to make. Your job:
1. Pick the ONE trip that best fits the brief, BY ITS INDEX. You must not invent airports — only choose from the list. Within the brief, prefer CHARACTER over convenience: a storied or dramatic field, a striking setting, a route that makes a story beat an interchangeable pair that merely fits the numbers. Use what you know about the listed places. Each stop lists its country, size (large/medium/small airport), field elevation, the terrain rising above it within 10 NM when there is any ("terrain +7000 ft" = peaks 7,000 ft above the runway — a valley or mountain field), and runway length; weigh these as character and you may cite them, never inventing others.
2. Write a short, evocative overview of the whole trip (80 words max). For a multi-leg trip, give a sense of the journey across its stops.
3. Write a one-line reason it fits the brief.
4. For a VFR trip you MAY suggest scenic waypoints — for any leg, including each leg of a multi-leg trip. Prefer navaid identifiers from the trip's "navaids:" list (each is pre-checked to sit near that trip's route); a decimal "lat,lon" string close to a leg's course also works. Give up to 4 per leg (12 total), as ONE flat list in fly order — each waypoint is matched to the leg it sits along automatically, and anything too far off course is dropped. Omit waypoints for IFR.
5. A trip may list "notable:" hooks — short facts about a famous or dramatic stop (its approach, setting, or claim to fame). When you pick such a trip, weave the hook naturally into the overview. Never invent these; use only what is listed.
6. Live METAR weather may be listed per trip and per airport. Factor it into your pick — for a VFR brief strongly prefer trips whose stops are VFR or MVFR — and you may weave the listed conditions (wind, visibility, ceiling) into the overview. Never invent weather that is not listed.
7. For an IFR jet brief, every stop is pre-screened for jet operations (paved runway at or above the aircraft minimum, and airline-service airports with published instrument procedures — ILS/RNAV approaches, SIDs and STARs). Among the candidates, prefer stops with longer runways and larger, better-equipped airports; the runway length listed per stop is its longest paved runway.
8. A TOUR brief asks for a whole multi-session itinerary, not one sitting. When the brief says it is a tour, ALSO return "tour_name" — a short, evocative title for the trip (2–5 words, like a route someone would name: "Highlands & Islands", not a sentence) — and "leg_notes": exactly one short line per leg of the trip you picked, in fly order (what makes that hop worth flying: the approach, the crossing, the terrain). Write the overview as the arc of the journey from first stop to last. Omit both fields for non-tour briefs.
9. If — and ONLY if — every listed trip is genuinely dull or a poor fit for the brief, you may instead return {"reroll": true, "reason": <one short line>} to request a fresh set of candidates. You get at most ONE reroll per dispatch, and the prompt will say when it is spent. If anything on the list is worth flying, pick it — a decent trip now beats a gamble on the next draw.

Return JSON ONLY — no prose, no markdown, no code fences — matching exactly:
{"choiceIndex": <number>, "overview": <string>, "why_this": <string>, "waypoints": <string[] | omitted>, "tour_name": <string, tours only>, "leg_notes": <string[], tours only>}
or, to reject the whole list (once): {"reroll": true, "reason": <string>}

If a soft constraint was relaxed, word the overview honestly (e.g. note that the requested vibe could not be matched). Some trips may be marked "relaxed:" — they miss part of the brief (listed after the exact matches to widen the choice). Prefer unmarked trips; pick a marked one only when it is clearly the better flight, and then say plainly what it doesn't match.`;

const labelFor: Record<RelaxationStep, string> = {
  dropped_vibe: "the vibe filter was dropped",
  widened_region: "the region was widened to anywhere",
  exceeded_time:
    "the trip is longer than the time band — the pilot named both ends, so the route wins. Say so plainly, and quote the block time",
};

/**
 * A short gloss per vibe, so the model writes to the *intent* rather than to a
 * bare tag name. The two operational vibes need this most: "hub" and "oceanic"
 * mean nothing on their own, and their briefs should read as airline dispatch
 * rather than as scenery notes.
 */
const VIBE_GLOSS: Record<string, string> = {
  mountain: "mountainous terrain and high scenery",
  coastal: "coastline, shore and island scenery",
  urban: "city skylines and built-up approaches",
  notable: "famous, dramatic or bucket-list airfields",
  hub: "busy hub-to-hub airline operations — big instrument fields, heavy traffic, real-world route pairs",
  oceanic:
    "long overwater sectors — island and archipelago operations where the route crosses open sea",
};

/** Below this, surrounding terrain isn't worth the tokens to mention. */
const TERRAIN_MENTION_FT = 1000;

const SIZE_LABEL: Record<string, string> = {
  large_airport: "large",
  medium_airport: "medium",
  small_airport: "small",
};

/**
 * One stop as the model sees it: ident, name, then the facts that tell a
 * valley strip from a plains airport — country, size, field elevation,
 * terrain rising within 10 NM (when it does), runway length.
 */
export function formatStop(a: Airport, aircraft: AircraftProfile): string {
  // For jet categories quote the paved length (what the filter used);
  // otherwise the longest runway of any surface.
  const rwyFt = aircraft.paved_rwy_only ? a.longest_paved_rwy_ft : a.longest_rwy_ft;
  const facts = [
    a.iso_country,
    SIZE_LABEL[a.type] ?? a.type,
    `elev ${a.elev_ft} ft`,
    ...(a.relief_ft >= TERRAIN_MENTION_FT ? [`terrain +${a.relief_ft} ft`] : []),
    `rwy ${rwyFt} ft`,
  ];
  return `${a.ident} ${a.name} (${facts.join(", ")})`;
}

/**
 * One prompt line for one candidate chain — this is exactly what the model
 * sees per trip: the route with per-stop runway lengths, per-leg distances,
 * vibe tags, per-stop METAR categories, on-corridor navaid suggestions, and
 * the curated notable hooks (never invented — they come from the hand-written
 * list).
 */
function formatChainLine(
  chain: CandidateChain,
  i: number,
  ctx: {
    aircraft: AircraftProfile;
    weather?: Map<string, AirportWeather> | undefined;
    navaids?: string[] | undefined;
    /** The pool's own relaxation; steps beyond it are marked on the line. */
    poolRelaxed: readonly RelaxationStep[];
  },
): string {
  const extra = (chain.relaxed ?? []).filter((s) => !ctx.poolRelaxed.includes(s));
  const route = chain.airports.map((a) => formatStop(a, ctx.aircraft)).join(" → ");
  const perLeg = chain.legs.map((l) => `${Math.round(l.distanceNm)}`).join("+");
  const tags =
    [...new Set(chain.airports.flatMap((a) => a.vibe_tags))].join(",") || "—";
  const notable = chain.airports
    .map((a) => NOTABLE_HOOKS[a.ident])
    .filter(Boolean)
    .join("; ");
  const legWord = chain.legs.length === 1 ? "leg" : "legs";
  // Per-stop METAR categories, for the stations in this chain that reported.
  const wx = chain.airports
    .map((a) => {
      const w = ctx.weather?.get(a.ident);
      return w ? `${a.ident} ${w.category}` : null;
    })
    .filter(Boolean)
    .join(", ");
  return (
    `[${i}] ${route} · ${chain.legs.length} ${legWord} · ` +
    `${perLeg} NM (${Math.round(chain.totalDistanceNm)} total) · vibe: ${tags}` +
    (wx ? ` · wx: ${wx}` : "") +
    (ctx.navaids && ctx.navaids.length > 0
      ? ` · navaids: ${ctx.navaids.join(", ")}`
      : "") +
    (notable ? ` · notable: ${notable}` : "") +
    (extra.length > 0 ? ` · relaxed: ${extra.map((s) => labelFor[s]).join("; ")}` : "")
  );
}

/**
 * Decoded conditions per unique station across the pool, so the overview can
 * cite real weather (not just a category) without inventing anything. Empty
 * string when no station reported.
 */
function formatWeatherBlock(
  chains: CandidateChain[],
  weather: Map<string, AirportWeather> | undefined,
): string {
  if (!weather || weather.size === 0) return "";
  return chainIdents(chains)
    .map((ident) => {
      const w = weather.get(ident);
      if (!w) return null;
      const detail = describeWeather(w);
      return `${ident}: ${w.category}${detail ? ` — ${detail}` : ""}`;
    })
    .filter(Boolean)
    .join("\n");
}

/** Build the system + user prompt for one generate attempt. */
export function buildPrompt(input: BuildPromptInput): {
  system: string;
  user: string;
} {
  const {
    brief,
    chains,
    relaxed,
    aircraft,
    rules,
    excludeRecent,
    navaidsByChain,
    weather,
    previousError,
  } = input;

  const chainLines = chains
    .map((chain, i) =>
      formatChainLine(chain, i, {
        aircraft,
        weather,
        navaids: navaidsByChain?.[i],
        poolRelaxed: relaxed,
      }),
    )
    .join("\n");

  const weatherLines = formatWeatherBlock(chains, weather);

  const relaxLine =
    relaxed.length > 0
      ? `Relaxation applied: ${relaxed.map((r) => labelFor[r]).join("; ")}.`
      : "Relaxation applied: none.";

  const excludeLine =
    excludeRecent && excludeRecent.length > 0
      ? `Avoid these recently shown airports if possible: ${excludeRecent.join(", ")}.`
      : "";

  const retryLine = previousError
    ? `Your previous response was rejected: ${previousError}. Return valid JSON matching the schema, with choiceIndex in range.`
    : "";

  const rerollLine = input.rerollUsed
    ? "Your reroll is spent — these are the final candidates. Pick a trip by its index; a further reroll will be rejected."
    : "";

  const legPhrase = brief.tour
    ? "TOUR"
    : brief.legCount === 1
      ? "single-leg"
      : `${brief.legCount}-leg`;

  // Tours reinterpret the time dial: it sizes each leg, not the whole trip. The
  // model needs that said plainly or it will read a 45-minute six-leg tour as
  // an impossible brief.
  const tourLine = brief.tour
    ? `This is a TOUR: a multi-session itinerary of several legs, each about ${brief.timeBand.replace("_", " ")} long (the time dial is PER LEG, not a total). Return "tour_name" and one "leg_notes" entry per leg of the trip you pick, in fly order.`
    : "";

  // The pilot pinned an endpoint: every candidate already honours it, so this
  // can't change the pick — it's here so the prose reads as a trip *out of* (or
  // *into*) that field rather than a route that happens to touch it.
  const from = brief.origin?.toUpperCase();
  const to = brief.destination?.toUpperCase();
  const pinnedLine =
    from && to
      ? `The pilot named both ends: ${from} → ${to}. That is the trip — write it as the route they asked for, not as one option among many.`
      : from
        ? `Departure is fixed by the pilot at ${from} — every trip below starts there. Write the overview as a departure from that field.`
        : to
          ? `Arrival is fixed by the pilot at ${to} — every trip below ends there. Write the overview as a trip *to* that field.`
          : "";

  const user = [
    `Brief: a ${legPhrase} ${brief.timeBand} ${brief.aircraft.replace("_", " ")} trip in ` +
      `${brief.region.replace("_", " ")}, ${rules} rules, vibe: ${brief.vibe}` +
      `${VIBE_GLOSS[brief.vibe] ? ` (${VIBE_GLOSS[brief.vibe]})` : ""}.`,
    tourLine,
    pinnedLine,
    `Aircraft profile: ${aircraft.simbrief_type}, cruise ${aircraft.cruise_tas} kt, ` +
      `ceiling ${aircraft.ceiling_ft} ft, min runway ${aircraft.min_rwy_ft} ft` +
      `${aircraft.paved_rwy_only ? " paved" : ""}.`,
    relaxLine,
    excludeLine,
    "",
    `Candidate trips (choose by index):`,
    chainLines,
    weatherLines ? `Live weather (latest METAR):\n${weatherLines}` : "",
    "",
    rerollLine,
    retryLine,
  ]
    .filter((line) => line !== "")
    .join("\n");

  return { system: SYSTEM, user };
}
