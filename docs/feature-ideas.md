# Feature ideas

Suggestions from a full codebase review (July 2026). Grouped into three buckets:
finish the half-built things, deepen the "dispatch" fantasy, and give the app
memory without a database.

**Top three picks:** home-base/journey mode (#8), wind-aware routing (#4), and
finishing the navaid waypoint path that's already ~80% built (#1).

---

## Finish what's already half-built (high payoff, low effort)

### 1. Named navaid routing ✅ *(shipped July 2026)*

~10,800 navaids load at boot and the `.pln` writer can resolve them by ident
(`export/waypoints.ts`) — but `validateWaypoints` in
`apps/server/src/ai/generateFlight.ts` only accepts raw `lat,lon` strings, so
the entire navaid path is dead weight. Feed each candidate chain's nearby
VOR/NDB idents into the prompt and accept them back. VFR briefs suddenly read
like real ones ("route via the WHISKEY VOR, then coast-crawl north") and the
`.pln` gets proper named waypoints instead of anonymous coordinates.

Bonus creative reuse: a navaid *on the field* is a decent
instrument-capability signal — better than the current `scheduled_service`
proxy for `ifr_capable`, which is flagged in-code as coarse.

### 2. Multi-leg scenic waypoints ✅ *(shipped July 2026)*

Waypoints are single-leg only; legs 2–3 always fly direct
(`generateFlight.ts`). Multi-leg tours are exactly the flights where scenic
routing matters most.

### 3. Server-side anti-repeat ✅ *(shipped July 2026)*

`excludeRecent` was only a "please avoid" hint in the prompt. It's now also a
ranking signal in `lib/candidatePairs.ts`: `CandidatePairOptions.excludeRecent`
adds a recency penalty as the *top* sort key at all three ranking sites — the
seed-pair sort in `runPipeline` (so fresh seeds get built into chains), the
leg-2+ hop sort in `rankedDestinations`, and the whole-chain sort in
`buildChains` (penalty = count of distinct chain airports in the recent set,
origins included). Freshness wins the tier; vibe/distance still order *within*
each recency tier. Kept honest-relaxation: it only reorders — never filters —
so the relaxation ladder and best-effort pool are untouched, and an empty list
is a byte-for-byte no-op (all current tests stayed green). The prompt hint
stays too — ranking + hint together beats either alone, and the demotion is
what finally makes the *fallback* path (`fallbackChoice` picks `chains[0]`,
never reads the prompt) fresh on regenerate.

---

## Deepen existing features

### 4. Wind-aware everything

METARs are already fetched for the whole pool but used only for category
demotion. The wind fields are sitting right there:

- Adjust block time for head/tailwind component so the numbers are honest.
- Prefer chains flown *downwind* when the budget is tight.
- Surface it in the card ("18 kt on the tail — you'll beat the block time").

Going further: Open-Meteo serves keyless winds-aloft at pressure levels, which
fits the no-API-key rule and gives real cruise-level winds instead of surface
wind as a proxy.

*Deferred December 2026 (after #30).* Checked Open-Meteo's terms: the free
tier fits (non-commercial; 600/min, 10k/day; many locations per request
supported), but the data is **CC BY 4.0 — a visible credit link ("Weather
data by Open-Meteo.com") is required wherever derived data is shown**, so
wind-corrected block times mean a card change on web *and* iOS/macOS. Design
worked out, if picked up: a `WindsProvider` seam like METAR (never throws,
5 s timeout, chunk by pressure level and point count, handle single-object
and null responses); fetch in parallel with METAR for the 30-chain pool;
cruise altitude from the same `cruiseLevelFor` enrich uses; one wind-aware
block-time function for legs, total, golden hour and prompt; demote chains
whose headwind pushes block time past the band's longest calm trip (wind
before VFR weather demotion — and note `diverseSlate` barely honours rank,
so make it a tier there or let the prompt's wind line do the work); skip
tours (legs flown days apart, like the tour log's no-live-weather rule).

### 5. TAFs for the golden-hour slot

The golden-hour strip proposes a departure hours from now, but the weather
chips show *current* METARs — the one time the weather is guaranteed stale is
the time the app tells the user to fly. AWC serves TAFs from the same keyless
API; decode the validity window covering the proposed departure and badge the
destination with the *forecast* category alongside the current one.

### 6. Fix the coastal vibe with real coastline data (+ restore Africa) ✅ *(shipped July 2026)*

Both halves done.

**Coastline data.** The ≤50 ft elevation proxy is gone. `build-airports.ts`
now bakes distance-to-coast from Natural Earth's `ne_10m_coastline` (a
gitignored build input, like the CSVs) via a 1° segment grid
(`scripts/lib/coastline.ts`) + planar point-to-segment distance
(`geo.segmentDistanceNm`). "coastal" = within 15 NM of ocean shoreline (chosen
so large lagoon atolls like Rangiroa read coastal while river valleys, which
sit >30 NM out, stay inland). Flip-set vs the old proxy: +1,711 gained
(cliff-top fields it missed — Madeira 192 ft, Mauritius 186 ft, the Dalmatian
islands — plus lagoon atolls), −872 dropped (mostly >50 NM inland —
Sepik/Fraser/Mackenzie river valleys and outback the proxy wrongly tagged).
Known limitation: NE 10m omits the tiniest atolls entirely (e.g. Eniwetok), so
a few strips still lose the coastal bias; lakeshore fields are also excluded by
design (NE coastline is ocean-only).

**Restore Africa.** `regions.ts` maps `AF → "africa"`; the asset regenerated
to +804 African fields and the region is a first-class dial.

### 7. Golden hour is one mode — make it a dial

"Arrive at golden hour" is lovely, but the same sun math (`lib/sun.ts`) gives:

- **Dawn patrol** — lift off in civil twilight, land in morning light.
- **Night VFR** — the city-skyline vibe at night is a different product.
- **Sunset chaser** — westbound at jet speeds you outrun the terminator, so a
  regional-jet leg can stretch golden hour across the whole flight. A
  computable, physical, magical thing no other tool tells you.

---

## New features that fit the architecture

### 8. Home base + journey mode (top pick)

Simmers overwhelmingly fly from a home field, and the app currently teleports
you somewhere random every time. Two layers, both stateless:

1. Let the user pin an origin ICAO (localStorage, one text input; the pool
   seeds from it in `candidatePairs.ts`).
2. The killer feature on top — **"continue the journey"**: the next brief
   departs wherever the last one landed. The open-chain machinery already does
   exactly this shape of work.

Suddenly Heading isn't a random-flight generator, it's an ongoing world tour
with a persistent line crawling across the map — the emotional difference is
enormous, and it costs a localStorage key.

### 9. Closed loops

The chain builder only does open A→B→C. "There and back" (A→B→A) and
triangles that end at origin are *the* classic sim-session shapes — you want
to end parked at your home hangar. It's a small variant of `extendChain`: the
last leg targets the origin, band-checked like any other leg.

### 10. Challenge modifiers

An optional "spice" dial using data that's already there:

- **Short-field** — destination `longest_rwy_ft` near the aircraft minimum.
- **High & hot** — field elevation + temperature from the METAR.
- **Crosswind work** — runway headings are now baked (`Airport.rwy_headings`,
  both ends of every open runway, July 2026), so this is just the crosswind
  component from live wind against the best-aligned runway. Note OurAirports
  only publishes headings for ~7,300 of the 12,997 baked fields, so the
  modifier has to degrade gracefully where they're missing.

The briefing prose gets to say "gusting 22 across runway 27 — earn it."

### 11. A curated bucket-list tag ✅ *(shipped July 2026)*

A hand-written list of famous airports (Innsbruck, Courchevel, St. Barth,
Paro, Madeira, Saba…) exposed as a `notable` vibe tag with a one-line hook
each. Tiny data, and it gives Opus real material — the briefings for these
write themselves. "Surprise me" occasionally hitting Lukla is worth more than
any algorithmic vibe.

Shipped as `data/notable.ts` (ICAO→hook map, tag applied at load — not baked
into the airport asset, since the list changes on a different cadence). 50
curated fields present in the dataset; the hook text is surfaced per-chain to
the prompt. Grew from 36 to 50 once Africa was restored (#6), adding Cape
Town, Kilimanjaro, Victoria Falls, Réunion, Zanzibar and the African majors.

### 12. Shareable dispatch card

The permalink reproduces the app, but sim communities share *images* on
Discord. Render the result card to a downloadable PNG (canvas, or an OG-image
endpoint on the Hono server so pasted links unfurl with the route map +
briefing). The magenta-on-dark glass-cockpit aesthetic would be instantly
recognizable in a feed — that's the growth loop.

### 13. Local logbook

No accounts, no DB — just a "Mark as flown" button writing to localStorage:
flights flown, NM covered, countries visited, airports lit up on a personal
map. Pairs perfectly with journey mode (#8) to make the whole thing feel like
a career instead of a slot machine.

The storage layer this needs now exists — see #18.

---

## From the August 2026 review (web + iOS)

### 18. Local dispatch log ✅ *(shipped August 2026)*

Neither client could get back to the previous flight, yet every `Flight` is
already self-contained and serialisable — that's exactly what the permalink
encodes. Now the last 20 dispatches persist locally on both clients, and
opening one re-renders the whole card from storage: no server call, no Opus
spend, works offline.

Shipped as `apps/web/src/history.ts` (+ `components/FlightHistory.tsx`) and
`ios/Heading/Models/FlightRecord.swift` (+ `Views/HistoryView.swift`, with
`LocalStore` gaining `saveHistory`/`loadHistory`).

Decisions worth keeping:

- **Only flights this device dispatched are logged.** A flight opened from a
  shared permalink is someone else's — and logging it would re-add itself on
  every reload of the link.
- **The `.pln` is kept**, unlike in the permalink codec. There's no URL length
  to respect locally, ~2 KB × 20 is nothing, and it means a flight pulled out of
  the log can still be downloaded. The card's existing
  "the .pln isn't carried in shared links" footnote stays correctly hidden.
- **Records carry their own id**, not the route. `Flight.id` on iOS *is* the
  route chain, so two dispatches of the same route would collide in `ForEach`
  and in navigation.
- **"Generate again" from a logged card re-runs that card's own brief**
  (`Flight.brief` is a verbatim echo of the input — `generateFlight.ts:439`),
  not whatever was dispatched last. On iOS the log sheet closes first, because
  the dispatch overlay lives on the root screen.

The July items remain open and unchanged: #4, #5, #7, #9, #10, #12, #13.

### 19. Generated tours ✅ *(shipped August 2026)*

Grew out of the "tour packs" idea, deliberately reshaped from hand-curated
packs to **generated itineraries**: pick *Tour* on the legs dial and the time
dial re-reads as **per leg** ("45 min" = every hop is ~45 minutes); one
dispatch returns a named ~6-leg open chain with an overview, a one-line note
per leg, and per-leg distance/block/cruise. No per-leg progress tracking, no
authored pack catalogue — a tour is a document, and the dispatch log keeps it.

Decisions worth keeping:

- **`Brief.tour` is a flag, not a leg count.** `resolveBrief` maps it to
  `distanceBand(minutes, aircraft, 1)` (the single-hop band, never divided)
  and `legCount = TOUR_LEG_COUNT` (6). `legCount` is ignored while set.
- **Best-effort length, floor of `TOUR_MIN_LEGS` (4)** — `extendChain` keeps a
  partial chain when the pool dries up, and ranking prefers fuller chains;
  below the floor it's a refusal, not a "tour". A pinned arrival disables the
  best-effort path (a short chain wouldn't end on the named field).
- **Model extras are decoration, never fatal.** `tour_name`/`leg_notes` are
  optional in the output schema; `enrich` clamps notes to the real leg count
  and templates a missing name from the endpoints ("Oban to Sumburgh") — an
  imperfect reply can't cost the flight.
- **`FlightLeg.block_min` is optional** only because flights stored before it
  existed (permalinks, history) lack it; every fresh leg carries it.
- **Tour viability needs no new matrix** — a tour leg is a single-hop band, so
  the option is viable exactly where `viability[aircraft][time]` already is;
  the `maxLegs` cap deliberately doesn't apply.
- **Surprise-me never picks tour** — a surprise is one sitting; a six-leg
  Opus dispatch is a choice.
- **Tour log export (added days later).** `export/markdown.ts` builds a
  Markdown checklist per tour — one `- [ ]` per leg (that's the progress
  tracking: it lives in the user's file, not the app), notes, per-stop
  runway/frequency table. Attached by `withExports` as `Flight.tour_md` +
  `tour_md_filename` (slugified tour name); stripped from permalinks like the
  `.pln` (URL length), kept in the dispatch log. Live weather deliberately
  omitted — legs are flown days apart, and a stale METAR stated as fact would
  break the "card can't lie" rule.
- **iOS/macOS parity shipped in the same release.** `Brief.tour` is `Bool?`
  omitted-when-nil on the wire; `FlightOptions.tourLegs` is optional so cached
  pre-tours options still decode (the Tour pill hides until a fresh fetch);
  `tour_name`/`note`/`block_min` are optional so stored history and permalinks
  from older builds keep decoding. Verified by compiling the app's own model
  files against a real server tour JSON (decode → re-encode → decode, plus a
  stripped "legacy" payload).

---

### 20. Route-finding quality: variety, band fit, journey shape ✅ *(shipped August 2026)*

Three ranking upgrades in `lib/candidatePairs.ts`, all soft (never filters, so
the relaxation ladder and best-effort pool are untouched):

- **Seeded variety.** `CandidatePairOptions.seed` — the router passes a fresh
  random seed per request; the origin sample becomes a seeded shuffle and
  ranking ties break by a stable FNV-1a jitter of (seed, idents) instead of
  alphabetically. Same seed → same result; **no seed → the legacy
  deterministic order** (tests and CLI harnesses unchanged). Fixes the same
  brief always producing the same flight (and the alphabetical bias toward
  `EK…` idents).
- **Band-centre fit.** Distance ranking is now `|dist − band centre|`
  (quantised to 0.1 NM — floating-point noise between genuinely-equal legs
  must not decide order), replacing nearest-first, which systematically
  undershot the time dial. Chains rank by total distance against
  `legs × centre`.
- **Chain geometry.** Hop choice adds a penalty (+1 each) for a hop that
  reverses the arriving track by >90° and for one landing within half the
  band floor of an earlier stop — tours press on instead of zigzagging.
  Applied between anti-repeat and vibe, so freshness still wins.

Smoke evidence (45-min small-prop coastal tour): four seeds → four different
coherent coastal sweeps; legs moved from hugging the band floor (56–57 NM) to
the centre (60–72 NM); the default tour reads Le Havre → La Rochelle in one
southwest line.

### 21. AI as taste authority: diverse slate + one-shot reroll ✅ *(shipped August 2026)*

The math stays the *feasibility* authority; these widen the AI's *taste* role.

- **Diverse slate.** The pipeline now builds 30 ranked chains and shows the
  model a 12-chain portfolio (`diverseSlate` in `lib/candidatePairs.ts`):
  top-ranked chain first (it stays the algorithmic fallback), then greedy
  max-novelty — new countries outweigh capped origin separation, ties keep
  rank. The prompt explicitly tells the model to prefer character over
  convenience. Fixes "ten near-clones from one corner of the map".
- **One-shot reroll.** The model may reply `{"reroll": true, "reason": …}`
  ONCE to reject the whole slate: the server rebuilds the pool under a
  different seed with every rejected airport demoted (soft, like anti-repeat),
  and the next prompt says the reroll is spent. The reroll call is *replaced*,
  not spent — a dispatch costs at most three model calls (1 reroll + 2 pick
  attempts), and a reroll-looping model still lands on the algorithmic
  fallback. Pool context (relaxed notes, weather) travels with whichever pool
  the pick came from.

Deliberately NOT done (yet): AI proposing ICAOs directly (feature idea — "AI
proposes, math validates"), and the offline AI-expanded character dataset that
would grow `notable.ts` into a real ranking signal.

### 22. Design pass: six refinements to the dusk panel ✅ *(shipped August 2026)*

From the design review (artifact: "Heading Design Pass"). All inside the
existing glass-cockpit system — no new colours, no new faces:

- **Dispatch strip** — a flight-progress strip pinned to the viewport bottom:
  each dial fills a slot (dashes when unset), Generate lives on it. The
  builder's own Generate button is gone; Surprise me stays in the panel.
  Compact per-value labels (`COMPACT`/`VIBE_COMPACT` in `DispatchStrip.tsx`)
  keep slots from truncating; region/rules/vibe slots hide below `sm`.
- **Zulu clock** in the header (`ZuluClock` in `ui.tsx`) — every printed time
  is Zulu; now the app shows what Zulu *is*.
- **Stop-centric rows** — the separate Live-weather and Field-data chip
  sections merged into one "Stops" row per airport (category + wind + runway
  + radios); either half absent degrades quietly (no METAR station, or a
  pre-facilities permalink).
- **Empty board** (`EmptyBoard` in `Panels.tsx`) — compass rose + invitation
  before the first dispatch.
- **Route glyphs** in the dispatch log — 44×26 px polyline from each stored
  flight's real leg coordinates; hollow origin, filled destination (the map
  markers' vocabulary).
- **Landing moment** — `animateCourse` in `RouteMap.tsx` draws the course
  line origin→destination (~1.4 s ease-out) as the card arrives, by extending
  the GeoJSON source per frame; skipped entirely under reduced motion.

---

## From the December 2026 recommendation-engine review

### 23. Ranking eval harness ✅ *(shipped December 2026)*

`scripts/eval-ranking.ts` (`pnpm --filter @heading/server eval-ranking`) runs a
fixed grid of 27 briefs × 5 seeds through the exact pool → slate path
`generateFlight` uses (`POOL_LIMIT`/`SLATE_SIZE` are exported from it so the
harness can't drift) and reports what the model gets to choose from: pool
size (min over seeds), distinct departures and countries in the slate, vibe
hit rate on leg destinations, notable share, band-centre fit, relaxation
counts. `--save <file>` / `--compare <file>` give before/after deltas;
`--filter <text>` narrows the grid. Deterministic, offline, no model calls,
<1 s. Metrics live in `scripts/lib/rankingMetrics.ts` (unit-tested).

It also prints a **tag audit**: known mountain fields vs high-but-flat
counter-examples. Note the truth set is the one the mountain threshold was
calibrated on — it guards against regressions, it doesn't independently
validate the tag. Grid labels are the comparison join key: append entries,
don't edit existing ones.

### 24. Mountain vibe from terrain relief ✅ *(shipped December 2026)*

The `elev > 3,000 ft` proxy tagged flat plateaus (Ankara, Amarillo,
Johannesburg) and missed the Alpine valley fields that *are* mountain flying —
Innsbruck (1,907 ft), Sion, Lugano, Salzburg, Bolzano. Europe had 28 mountain
fields; a small-prop 1 hr Europe mountain brief could find as few as 7 trips,
and the mountain tour dropped the vibe on 2 of 5 seeds.

Now `build-airports` bakes `Airport.relief_ft` — highest terrain within 10 NM
minus the field's elevation — from the public AWS Terrain Tiles (terrarium
PNGs, z7 ≈ 1 km pixels; `scripts/lib/terrain.ts`, with a dependency-free PNG
decoder in `scripts/lib/png.ts`). "mountain" = `relief_ft ≥ 3,000`.

Decisions worth keeping:

- **10 NM / 3,000 ft.** At 2,500 ft single hills next to flat fields crept in
  (Pisa, Ghedi, Karlsruhe); at 15 NM distant ranges did (Madrid's
  Guadarrama). Truth-set recall 21/21, counter-examples 0/7. Small islands
  with one peak (Saba, Nuuk) fall below — they read as oceanic/coastal anyway.
- **Baseline = max(listed elevation, DEM at the field).** OurAirports has ~90
  blank elevations (baked as 0, mostly Australian/Chinese plateau strips) and
  outright errors (Shigatse listed at 3,782 ft, really ~12,400). Measured from
  sea level those read as mountains. `elev_ft` itself is left as listed — it's
  printed on the card and in the `.pln`, and correcting it is a separate call.
- **Despiking.** The tiles carry rare single-pixel artefacts (a 4,000 m spike
  in the sea off Roxas, Philippines). Any pixel more than 1,000 m above all
  eight neighbours is clamped to the highest neighbour.
- **Tile cache.** ~2,600 tiles (~180 MB) auto-fetched into the gitignored
  `data/raw/terrain/` on first bake, like the frequencies CSV; later bakes make
  no network calls.

Result: 1,095 → 1,552 mountain fields (Europe 28 → ~270). Eval: Europe
mountain pool min 7 → 30, Asia 10 → 25, mountain tour vibe hits 60% → 100%
with no relaxation. **Cost:** slate departure diversity fell on dense mountain
briefs (Europe turboprop mountain 12.0 → 4.6 distinct departures, South
America small-prop 12.0 → 6.0): `buildChains` takes seeds in rank order and
stops at the pool limit, so one alpine origin with dozens of mountain
destinations fills the pool. Needs a per-origin cap/round-robin when seeding
the pool — next up alongside slate backfill (#3 of the review) and
vibe-aware origin sampling.

### 25. Slate backfill for thin pools ✅ *(shipped December 2026)*

The relaxation ladder stopped at the first rung with ≥ 3 chains, but the model
is shown up to 12 — so a rare vibe (notable, small prop, Europe) handed it 3–5
trips, and anti-repeat (which demotes, never removes) had "Generate again"
cycling the same handful.

`candidateChains` now keeps the primary rung exactly as before, then tops the
pool up to its limit from the looser rungs, appended after (never outranking a
stricter chain), deduped by route in either direction. Each chain carries
`relaxed` — the steps it needed. `diverseSlate` draws from the least-relaxed
tier first, so a near-miss can't displace an exact match however novel its
country. The prompt marks near-misses per line ("relaxed: the vibe filter was
dropped") and asks the model to prefer unmarked trips; `Flight.relaxed` is the
*picked* chain's steps, so the card stays honest either way.

Eval: Europe small-prop notable pool 9.6 → 30, slate departures 5.4 → 11.4
(about half the slate backfilled; every strict match still leads). Briefs
with ≥ 12 strict matches are untouched.

### 26. Per-origin cap on the chain pool ✅ *(shipped December 2026)*

#24's denser mountain tagging exposed a pool-building flaw: `buildChains`
extends seeds in rank order and stops at the pool limit, so one origin with
dozens of good neighbours (an Alpine field, every hop scoring vibe 2) filled
all 30 slots and `diverseSlate` had nothing to diversify. Now past
`MAX_CHAINS_PER_ORIGIN` (3) a seed is *deferred* — extended only if the pool
would otherwise come up short, so the pool never shrinks. Pinned departures
(and the mirrored pinned arrival) are exempt: every chain shares that origin.

Eval (slate departures): Europe turboprop mountain 4.6 → 11.2, South America
small-prop mountain 6.0 → 12.0, Europe mountain tour 5.8 → 11.8 — the #24
regression recovered and then some (pre-#24 those were 12.0 / 12.0 / 7.4).
Pool size, vibe hits and band fit unchanged.

### 27. Vibe-aware origin sampling ✅ *(shipped December 2026)*

The vibe gates *destinations*, but origins were 60 uniform draws from the
region — for a sparse vibe (notable: ~50 fields worldwide) most draws had no
tagged field in range, so the strict pool came up thin and #25's backfill
filled half the slate with near-misses. `originCandidates` now, when a vibe
is set, draws first from origins with at least one tagged, filter-passing
field inside the distance band (`vibeReachableOrigins` — searched outward
from the tagged fields, the scarce side), then tops up from the rest of the
region so the sample size is unchanged. No vibe, or a pinned departure:
exactly as before.

Eval: Europe small-prop notable vibe hits 32% → 100%, backfill 50% → 0%;
North America turboprop notable slate departures 8.6 → 12.0; band fit
improved across most vibe briefs (more qualifying pairs to rank).

**Dense vibes skip it** (`DENSE_VIBE_SHARE` = 25% of the origin pool tagged):
the search is O(tagged × region), and a worldwide long-haul hub brief (hub ≈
73% of the jet pool) took ~850 ms per pool build → 28 ms with the skip. Dense
vibes already hit 100% under uniform sampling; coastal gives back its small
band-fit gain. The eval grid now includes worldwide hub/coastal/mountain
briefs to keep this path measured.

### 28. Richer stop facts in the prompt ✅ *(shipped December 2026)*

The model saw each stop as ident, name, country and runway — nothing to tell
a Dolomites valley strip from a plains airfield. `formatStop` in
`ai/buildPrompt.ts` now adds airport size, field elevation, and the terrain
rising within 10 NM (`relief_ft`, from #24, when ≥ 1,000 ft):
`LIDB Belluno … (IT, small, elev 1240 ft, terrain +6572 ft, rwy 2664 ft)`.
The system prompt explains the fields and forbids inventing others. A
12-chain prompt stays ~3 KB.

### 29. Weighted soft-rank score + airport interest ✅ *(shipped December 2026)*

Two of the review's items, built together because the second plugs into the
first.

**Weighted score (#5).** All three ranking sites (seed pairs, extension
hops, whole chains) sorted lexicographically: vibe strictly before band fit,
so a trip one vibe point better won even on the band's edge. Now they share
one score — `0.5 × vibe + 0.25 × interest − 1.0 × fit error`, fit normalised
to 0 at the band centre and 1 at its edge (`SCORE_WEIGHTS`, `legScore`,
`chainScore` in `lib/candidatePairs.ts`). The *promises* stay strict tiers
above it: anti-repeat, tour fullness, hop geometry. Chains score per leg so
lengths compare; fit stays 0.1 NM-quantised so float noise can't order equal
legs.

**Interest (#4).** With vibe "any" (the default) the old ranking had no
taste at all — airliner briefs essentially never surfaced a notable field.
`airportInterest` (0–1) uses baked data only: notable = 1; otherwise terrain
relief (up to 0.5 at 8,000 ft) + 0.15 coastal + 0.15 island.

**Calibration.** Interest weight 0.5 vs 0.25: at 0.5 the slate's notable
share rose further (airliner Europe "any" 0 → 38%) but band fit cost tripled
and top-pick variety dipped; 0.25 keeps most of the gain for little cost.
Shipped 0.25. Eval vs pre-score: notable share overall 21% → 29%; airliner
Europe "any" 0 → 22%, Europe regional-jet hub 3 → 28%; mean fit 0.12 → 0.12;
slate departures 11.1 → 11.0. Worldwide long-haul hub rose to ~65% notable —
checked: spread across ~8 different fields (Paro, Gran Canaria, Nairobi,
Walvis Bay…), not one field repeated; long-haul pools simply have little
else to tell trips apart.

Known, pre-existing: pinned-departure briefs show 1/5 distinct top picks
across seeds (one origin, best fit wins every time) — the slate still
diversifies, so it only affects the no-model fallback.

### 30. Beam-search chain extension ✅ *(shipped December 2026)*

`extendChain` grew chains greedily — each next stop the best-ranked one from
where you stand — so a pinned-arrival multi-leg trip whose best middle stop
couldn't reach the arrival lost the whole seed. Biggin Hill → Amsterdam in 3
legs found **no** route (a refusal); Innsbruck → Nice found 14.

Now it keeps `BEAM_WIDTH` (3) partial routes per step, each extended by its
best 3 next stops, ranked by the same keys as a single hop — anti-repeat,
geometry (now accumulated along the route), then the weighted chain score —
so width 1 is exactly the old greedy builder. With a pinned arrival the stop
before the forced last hop is chosen only among fields that can reach it
(lookahead). Tours still keep the best partial at ≥ `TOUR_MIN_LEGS`.

`chainScore`'s fit term moved from total distance vs `legs × centre` to the
**mean per-leg** fit error: the beam immediately found routes where a long
leg and a short one cancelled out.

Eval: EGKB → EHAM (3 legs) 0 → 30 routes; LOWI → LFMN 14 → 30 (fit 0.35 →
0.18); every multi-leg/tour brief's band fit improved (e.g. Europe mountain
tour −0.03, NA mountain 3-leg −0.07). Cost: the Caribbean tour's top-ranked
chain repeats more across seeds (4/5 → 2/5 distinct) — a ~146-airport region
where the beam keeps finding the same best tour; the slate still varies.
Runtime unchanged (~1.7 s for the 35-brief grid).

## From the December 2026 calculation-engine review

A two-reviewer pass (search/ranking and physics/realism), debated down to the
items below. Golden-hour timing for tours was raised and deliberately not
taken.

### 31. Cruise levels: field floor, magnetic semicircular rule, IFR geometry ✅ *(shipped December 2026)*

`lib/cruiseLevel.ts` replaces the inline `cruiseLevelFor`:

- **Floor above the fields.** VFR never cruises below the higher field +
  1,000 ft (IFR + 2,000 ft), rounding *up* to the next legal level, capped by
  the ceiling. KEGE → KGUC was 4,500 ft MSL (3,180 ft below Gunnison); now
  9,500. En-route terrain isn't baked — endpoints only.
- **Magnetic track.** `Airport.mag_var_deg` (new bake field, nearest navaid's
  published variation, 2 of 12,997 airports have none within 400 NM → 0).
  Both rules use magnetic track as FAA 91.159/91.179 and SERA require.
- **IFR.** Target = `ifr_optimum_ft` (new profile field) × min(1, dist / 2 ×
  climb_descent_nm), odd/even thousands by direction (RVSM 290–410 alike),
  feet at or below a per-region transition altitude (18,000 North America and
  Caribbean, 10,000 Oceania, 6,000 elsewhere), FL above. EGLL → EGPH was FL170
  with the wrong parity; now FL360.

Measured on real pools (`candidateChains`, 6 regions × bands × 3 seeds):
cruise at or below a field 6.8% → 0.6% (small prop), 15.5% → 1.9% (small prop,
mountain), turboprop to 0%; wrong magnetic parity ~4.5% VFR and ~49% airliner
IFR → 0%. The residue is small props at fields above ~9,000 ft, where the
10,000 ft ceiling caps the level: the honest fix there is gating or a card
flag (not done — would need a new `RelaxationStep` across web + iOS).

### 32. Scenic waypoints: fly order, cumulative detour, routed distance ✅ *(shipped December 2026)*

Waypoints are ordered by position along the leg (not distance from the
origin), and the leg's waypoints *together* must stay within one corridor
(`corridorNm`) of extra distance — the worst offender is dropped until they
do. `dist_nm` is now the routed distance (`routedDistanceNm`), so block time,
the trip total and golden hour describe what the .pln flies. Cruise level
still uses the direct leg.

### 33. Relaxation labels from the chain, not the rung ✅ *(shipped December 2026)*

`candidateChains` labels every chain by what it actually bends (same
predicates as the strict rung: region on the departure and every destination,
vibe on destinations, pinned endpoints exempt); the pool's `relaxed` is the
steps every chain shares. EGKB → LFOB (2 legs) no longer claims "region
widened"; airliner long-haul Caribbean hub no longer claims "vibe dropped".
The threshold for pinned briefs is unchanged (a separate ranking change).
Pinned multi-leg refusals now say *which way* the route misses: too short for
the legs (less time / fewer legs) or too far (more time).

### 34. Slate: no near-duplicate corridors, spread at the free end ✅ *(shipped December 2026)*

`diverseSlate` skips a chain sharing ≥ 2 stops with one already on the slate
(pool-wide common stops — pinned ends — aside) while the tier has another, and
measures separation at each chain's first non-pinned stop. Eval
(`eval-after-labels` → `eval-after-slate`, new `stops`/`ovlp` columns):
overlap pairs Europe mountain tour 8.0 → 1.6, Caribbean tour 9.0 → 4.8,
coastal tour 1.6 → 0, NA mountain 3-leg 2.2 → 0; distinct stops +3 to +10.
Cost: pinned-departure slates trade band fit for geographic spread (LOWI fit
0.13 → 0.30, EGLL +0.06, EGKB → EHAM +0.10 — still inside the band); notable
share −7 pts on two tours. Single-leg unpinned briefs unchanged.

## Small bug ✅ *(fixed July 2026)*

`regenerating`/`retrying` were hardcoded to `false` in `apps/web/src/App.tsx`,
so the "Generate again" spinner path in `ResultCard` could never trigger. Root
cause was deeper than the hardcoded flag: while `generate.isPending`, App
renders the full-screen `<Dispatching />` and unmounts `ResultCard` entirely,
so the inline spinner was structurally dead. Fixed by deleting the dead path —
`<Dispatching />` already gives regen feedback. (The `retrying` prop stays: the
options-error panel genuinely uses it; only the generate-error `false` was
inert, and it's honest as-is.)

## Suggested sequencing

- **"Your journey" release:** #8 + #9 + #13
- **"Real airmanship" release:** #1 + #4 + #5
- **Quiet data upgrades** that make everything else better: #6 + #11
