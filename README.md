# Heading

**An AI flight-picker for Microsoft Flight Simulator 2024.** Tell it what you've
got — the time, the aircraft, the mood — and it dispatches a real, flyable
flight worth firing up the sim for: a named origin and destination, an evocative
briefing, a styled route map, and one-tap handoff to SimBrief or a downloadable
`.pln`.

It exists to answer the simmer's recurring question — *"I've got 90 minutes and
a turboprop, where should I actually go?"* — without the paralysis of a blank map.

🔗 https://github.com/edwallitt/heading

---

## How it works

You set six dials. The backend turns them into hard constraints, builds a pool
of **real, pre-validated** airport chains (one hop, or an open A→B→C tour) from
baked OurAirports data, and asks Claude **Opus** to pick the one that best fits
and write the briefing. Every number you see — distance, block time, cruise level
— is computed by the app's own libraries, never trusted from the model. The
result is enriched with a SimBrief dispatch URL and, for VFR, a self-generated
MSFS 2024 flight plan.

```
six dials ─▶ constraints ─▶ candidate pool ─▶ Opus picks + writes ─▶ enrich ─▶ exports
             (per-leg        (real chains,     (one call, one        (our math)  (SimBrief
              distance,       soft-ranked by    retry, then                       URL + VFR
              runway, rules…) vibe)             algorithmic fallback)             .pln)
```

### The six dials

| Dial | Options |
| --- | --- |
| **Time available** | 20 min · 45 min · 1 hr · 2 hr · 3–5 hr · long haul |
| **Aircraft** | small prop · turboprop · regional jet · airliner |
| **Legs** | single hop · 2 legs · 3 legs · tour (~6 legs) |
| **Region** | anywhere · N./S. America · Europe · Africa · Asia · Oceania · Caribbean |
| **Flight rules** | any · VFR · IFR |
| **Vibe** | mountains · coastal · city skylines · notable · hub to hub · long overwater · surprise me |

Pick **2 or 3 legs** for an open chain (A→B→C) — a multi-stop trip where you land
at every stop. The time budget is shared across the whole trip, so each leg is
shorter (and each carries its own taxi/climb/descent overhead).

Pick **tour** and the time dial changes meaning: it sizes **each leg** instead of
the whole trip. One dispatch returns a whole multi-session itinerary of around
six legs — a named tour with an overview, a one-line dispatcher's note per leg,
and a per-leg distance/block/cruise breakdown — meant to be flown at your own
pace across as many sim sessions as you like.

Incompatible combinations grey out live as you pick (an airliner can't fit a
20-minute flight; three legs won't fit a short budget) — the narrowing rules come
from the server, never hardcoded in the UI.

The last two vibes are **operational** rather than scenic: they describe the
character of the flying, not the view, so a jet brief gets something out of the
dial that "mountains" can't give it. *Hub to hub* selects big instrument fields
with scheduled service; *long overwater* selects island and archipelago
operations, where the sector crosses open sea. Like every vibe they stay
available to all four aircraft — vibe is the one soft constraint, and the
pipeline relaxes it rather than refusing a brief.

### Features

- **Brief builder** with live progressive narrowing and large, touch-friendly controls.
- **Single or multi-leg** — a single hop, or an open 2–3 leg chain (A→B→C) with a
  per-leg breakdown (distance and cruise altitude for each hop).
- **Tours** — an itinerary of ~6 legs, each sized to the time dial, generated in
  one dispatch: a model-written tour name, an overview of the whole journey, and
  a note per leg, with all the usual weather/field/export enrichment. No progress
  tracking by design — a tour is a document; the dispatch log keeps it.
- **Tour log (.md)** — every tour is downloadable as a Markdown checklist: the
  summary, one tick-box per leg with its note and numbers, and a per-stop table
  of runways and frequencies. Tick legs off in any Markdown editor as you fly
  the tour across sessions. (Like the `.pln`, it isn't carried in shared links.)
- **Hero result card** — the route (origin → destination, or the full chain), the
  briefing prose, the one-line *why*, cruise level, block time, rules and aircraft
  as instrument readouts.
- **Route map** (MapLibre GL on OpenFreeMap's dark style) drawn as instrumentation:
  a magenta course line with a heading dart on each leg, every stop labelled, fit
  to the route.
- **Scenic VFR routing via real navaids** — for every VFR leg (multi-leg
  included), the prompt offers Opus real VOR/NDB beacons that sit near that
  trip's route (baked OurAirports navaid data), and whatever it picks is
  validated geometrically: each waypoint is assigned to the leg it detours
  least, and anything off-course is dropped. Named fixes show on the map, in
  the card ("via WIL · WP1"), and as proper VOR/NDB waypoints in the `.pln`.
- **Live weather** — the latest METAR for every stop (from
  [aviationweather.gov](https://aviationweather.gov), no key), decoded to a
  flight-category badge plus wind/vis/ceiling/temp. The model sees the same
  reports, so the briefing can cite real conditions — and for a VFR brief,
  trips with IFR/LIFR stops are demoted, never silently picked.
- **Field data** — per stop, the longest runway (named surface when it's
  something worth knowing — a grass strip, a gravel bar, Barra's beach) and the
  published COM frequencies to tune: ATIS, clearance, ground, tower. Baked
  OurAirports data rendered directly by the app, never routed through the model,
  so the numbers on the card can't be invented.
- **Golden-hour dispatch** — a suggested sim departure time (pure sun math, no
  API) that touches you down at the destination just as the golden hour begins,
  with the sunset time alongside.
- **Open in SimBrief** and, for VFR, **Download `.pln`** (loads in MSFS 2024).
- **Shareable permalink** — the whole flight encoded into the URL. Paste a link
  and it reproduces the exact card, map and all, with no new AI call.
- **Dispatch log** — the last 20 flights this device generated, kept locally
  (`localStorage` on the web, `UserDefaults` on iOS/macOS). Open any of them to get the
  whole card back — map, weather, field data, `.pln` and all — with no server
  call and no new AI spend, or re-run its brief for a fresh take on the same
  dials. Only flights *you* dispatched are logged, never one opened from a
  shared link.
- **Surprise me** — a random but always-viable brief, dispatched in one tap.
- **Anti-repeat** — *Generate again* avoids recently shown airports.
- **Honest relaxation** — if the vibe or region had to be loosened to find a
  match, the card says so.

Stateless by design: **no database**. Nothing is stored server-side — the only
things that persist are the shareable link and each device's own local log.

---

## Tech stack

- **Web** (`apps/web`) — React + Vite + TypeScript, TanStack Query, Tailwind v3,
  MapLibre GL JS. "Glass cockpit at dusk" design system (tokens in
  `tailwind.config.js`).
- **iOS & macOS** (`ios/`) — one native SwiftUI target building for both, with
  MapKit route maps. A pure client of the same tRPC API; see
  [`ios/README.md`](ios/README.md).
- **Server** (`apps/server`) — Hono + tRPC over HTTP at `/trpc`; Anthropic SDK
  (Claude Opus) for dispatch; pure libraries for geo, block-time, VFR altitude,
  SimBrief and `.pln` export.
- **Shared** (`packages/shared`) — the tRPC `AppRouter` *type*, so the web client
  is fully typed without importing server logic.
- Reference data is baked at build time from [OurAirports](https://ourairports.com/data/)
  into committed JSON; map tiles are from [OpenFreeMap](https://openfreemap.org)
  (no API key); live METARs come from the
  [AWC data API](https://aviationweather.gov/data/api/) (no API key, and a
  weather outage degrades to a card without the weather strip — never a failed
  dispatch).

### Monorepo layout

```
apps/
  server/   tRPC API, AI dispatch, constraint engine, exports, baked data
  web/      Vite + React brief builder and result card
packages/
  shared/   AppRouter type re-export (web ← shared ← server)
ios/        native SwiftUI client — one target, iOS + macOS
```

---

## Local development

### Prerequisites

- Node `>=22` (an `.nvmrc` is provided — run `nvm use`)
- pnpm `9.x`

### Install

```bash
pnpm install
```

### Run (dev)

Starts the server and web app together:

```bash
pnpm dev
```

- Web: http://localhost:5173
- Server: http://localhost:3001 (tRPC at `/trpc`)

### AI key

The server reads `ANTHROPIC_API_KEY` from its environment for the Opus dispatch
call. Export it in your shell before `pnpm dev`:

```bash
export ANTHROPIC_API_KEY=sk-ant-...
pnpm dev
```

Without a key, `flight.generate` still returns a complete flight via the
**algorithmic fallback** (top-ranked pair + a templated briefing) — handy for
working on the UI offline. `.env` is git-ignored; see `.env.example` for all
supported variables (`PORT`, `VITE_TRPC_URL`).

### Other commands

```bash
pnpm typecheck                      # strict type-check, every package
pnpm build                          # build shared → server → web
pnpm --filter @heading/server test  # server unit tests (vitest)
```

### CLI harnesses

Sanity-check the pipeline from the terminal (from `apps/server`):

```bash
pnpm --filter @heading/server try-brief "turboprop,45min,europe,mountains,VFR"  # constraints → candidate pairs
pnpm --filter @heading/server generate  "turboprop,45min,europe,mountains,VFR"  # full dispatch (needs the key for prose)
pnpm --filter @heading/server export    "turboprop,45min,europe,mountains,VFR"  # write a .pln locally
pnpm --filter @heading/server eval-ranking --save .out/base.json     # pool/slate quality over a fixed brief grid
pnpm --filter @heading/server eval-ranking --compare .out/base.json  # …and the deltas after a ranking/data change
```

The baked airport/navaid datasets are regenerated with `build-airports` and
`build-navaids` (raw OurAirports CSVs and the Natural Earth `ne_10m_coastline`
GeoJSON used for the coastal vibe are git-ignored; the generated JSON is
committed). `build-airports` needs `airports.csv` and `runways.csv` placed in
`apps/server/data/raw/` by hand; it downloads `airport-frequencies.csv` itself
on first run, the same way `build-navaids` fetches its CSV. It also fetches the
AWS Terrain Tiles behind the mountain vibe (~2,600 tiles, ~180 MB, cached in
`data/raw/terrain/`) on first run; later bakes reuse the cache.

---

A personal project — built for one simmer's hangar, shared in case it's useful
to yours.
