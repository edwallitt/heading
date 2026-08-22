import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createAnthropicClient } from "./ai/client.js";
import { generateFlight } from "./ai/generateFlight.js";
import { NOTABLE_ICAOS } from "./data/notable.js";
import { withExports } from "./export/index.js";
import { flightOptions } from "./options.js";
import { createRateLimiter } from "./rateLimit.js";
import { briefSchema } from "./schema.js";
import { protectedProcedure, publicProcedure, router } from "./trpc.js";
import { createAwcWeatherProvider } from "./weather/metar.js";

/**
 * Backstop against a runaway loop hammering the token-spending path. Process-
 * local and best-effort (see `rateLimit.ts`); the Anthropic console spend limit
 * is the real ceiling.
 */
const generateLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 60 * 1000 });

/**
 * `flight.generate` input: the Brief plus an optional anti-repeat list of
 * recently shown airport idents (Phase 5). `excludeRecent` is a soft hint the
 * generator forwards to the model ("avoid these if possible"); it never gates
 * the candidate pool.
 *
 * Each entry must look like an ident: this list is interpolated verbatim into
 * the model prompt, and without the shape check it was the one free-text input
 * — arbitrary-length strings meant unbounded token spend per request, or
 * injected prompt instructions. Slightly looser than the brief's strict
 * four-letter rule so a stored history from older data can't fail a dispatch.
 */
const generateInput = briefSchema.extend({
  excludeRecent: z
    .array(z.string().regex(/^[A-Za-z0-9-]{2,8}$/))
    .max(20)
    .optional(),
});

/**
 * `system` router — health/diagnostic procedures.
 * `ping` proves the frontend↔backend tRPC pipe end-to-end.
 */
const systemRouter = router({
  ping: publicProcedure.query(() => ({
    message: "pong" as const,
    at: new Date().toISOString(),
  })),
});

/**
 * `flight` router — the AI dispatch surface (Phase 2).
 * `generate` resolves a Brief into a validated, flyable Flight (or a typed
 * no-flight result). It constructs the Anthropic client per call; the candidate
 * pool and enrichment come from our own libs, never the model.
 */
const flightRouter = router({
  // Brief-builder metadata: dial value lists + the time×aircraft viability
  // matrix that drives the client's progressive narrowing. Static and cheap.
  options: protectedProcedure.query(() => flightOptions()),
  // Typeahead source for the optional origin picker. Served from the same
  // in-memory index the generator uses (a linear scan of ~13k rows), so the
  // dropdown can never offer a departure the engine doesn't know.
  //
  // An idle picker (empty query) opens on the curated notable fields in their
  // authored order — Innsbruck, Courchevel, Paro — rather than on a blank list
  // or an alphabetical one. Suggesting a departure is the point of the dial.
  searchAirports: protectedProcedure
    .input(
      z.object({
        q: z.string().max(60).default(""),
        limit: z.number().int().min(1).max(50).default(20),
      }),
    )
    .query(async ({ input }) => {
      const { airportIndex } = await import("./data/index.js");
      const matches =
        input.q.trim() === ""
          ? [...NOTABLE_ICAOS]
              .map((ident) => airportIndex.byIdent(ident))
              .filter((a): a is NonNullable<typeof a> => a !== undefined)
              .slice(0, input.limit)
          : airportIndex.search(input.q, input.limit);
      return matches.map((a) => ({
        ident: a.ident,
        name: a.name,
        iso_country: a.iso_country,
        region: a.region,
      }));
    }),
  generate: protectedProcedure.input(generateInput).mutation(async ({ input }) => {
    if (!generateLimiter(Date.now())) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Rate limit reached — try again shortly.",
      });
    }
    const { excludeRecent, ...brief } = input;
    const result = await generateFlight(brief, {
      client: createAnthropicClient(),
      weather: createAwcWeatherProvider(),
      excludeRecent,
      // Fresh variety seed per request: the same dials stop producing the same
      // flight. Constraints and validation are seed-independent.
      seed: Math.floor(Math.random() * 0xffffffff),
    });
    // Attach Phase 3 export artifacts (SimBrief URL + VFR .pln) to a successful
    // flight. generateFlight's selection/validation logic is left untouched.
    return result.status === "ok"
      ? { ...result, flight: withExports(result.flight) }
      : result;
  }),
});

/** The application's root tRPC router. */
export const appRouter = router({
  system: systemRouter,
  flight: flightRouter,
});

/** Type-only export; flows through `@heading/shared` to `apps/web`. */
export type AppRouter = typeof appRouter;
