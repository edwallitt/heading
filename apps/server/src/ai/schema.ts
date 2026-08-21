import { z } from "zod";

/**
 * Strict schema for the MODEL's JSON output (Part A). The model returns only
 * the slice it's responsible for — the *index* of the trip it picked (so it
 * cannot invent an airport), the prose, and optional VFR waypoints (a flat,
 * fly-order list of navaid idents or "lat,lon" strings; the server assigns
 * each to a leg geometrically and drops off-course ones). It never returns
 * ICAO codes or distances; those are ours.
 *
 * `choiceIndex` range is checked in code against the actual candidate count
 * (the schema can't know it). It indexes the candidate CHAIN list — for a
 * single-leg brief a chain is just one origin→destination pair.
 */
export const modelPickSchema = z.object({
  choiceIndex: z.number().int().nonnegative(),
  overview: z.string().min(1),
  why_this: z.string().min(1),
  waypoints: z.array(z.string().min(1)).max(12).optional(),
  // Tour briefs only: a short title and one note per leg of the picked trip.
  // Lenient by design — `enrich` clamps the notes to the actual leg count and
  // templates a missing name, so imperfect extras never cost the whole reply.
  tour_name: z.string().min(1).max(80).optional(),
  leg_notes: z.array(z.string().min(1).max(200)).max(10).optional(),
});

/**
 * The model's one-shot escape hatch: reject the whole slate and ask for fresh
 * candidates. `reason` is telemetry-grade context only — never surfaced as
 * fact. The reroll budget (once per dispatch) is enforced in code, not here.
 */
export const modelRerollSchema = z.object({
  reroll: z.literal(true),
  reason: z.string().max(300).optional(),
});

// Reroll first: a pick reply carries no `reroll` key so it falls through, while
// a reroll reply would fail the pick schema's required fields.
export const modelOutputSchema = z.union([modelRerollSchema, modelPickSchema]);

export type ModelPick = z.infer<typeof modelPickSchema>;
export type ModelOutput = z.infer<typeof modelOutputSchema>;
