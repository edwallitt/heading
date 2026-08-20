# Heading — iOS & macOS

A native SwiftUI companion to the [Heading](../README.md) web app: set the same
six dials, and it dispatches a real, flyable MSFS 2024 flight — briefing, route
map, live weather, golden-hour timing and one-tap SimBrief hand-off — as a
proper iPhone app *and* a proper Mac app.

**One target, two platforms.** The same `Heading` scheme builds for iOS and for
macOS (a real AppKit-backed Mac app, not Catalyst and not "Designed for iPad").
The directory is still called `ios/` for continuity.

It is a **pure client**: it talks to the existing Heading backend (the deployed
Fly app by default) over the same tRPC HTTP API the web uses. No airport data,
AI or geo maths lives here — every number and coordinate is computed server-side
and rendered natively. Built for the latest OS/hardware; not intended for the
App Store.

## What it does

- **Six-dial brief builder** with live progressive narrowing — time and aircraft
  mutually grey each other out, and both gate the leg count, driven by the
  server's viability matrices (never hardcoded). Tap a greyed pill to see why.
- **Tours** — pick *Tour* on the legs dial and the time dial re-reads as **per
  leg**: one dispatch returns a named ~6-leg itinerary (the server's `tourLegs`
  drives the pill and the copy) with a tour title on the card, a one-line note
  and block time per leg, and the total block in the readouts. Flown at your own
  pace; the dispatch log keeps it like any flight. **Save tour log (.md)**
  exports the server-built Markdown checklist — share sheet on iOS, a save
  panel (and a *File → Save Tour Log…* menu item) on the Mac.
- **Optional departure and arrival** — searchable ICAO pickers over the server's
  baked airport set (`flight.searchAirports`), so the dial can't offer a field
  the engine doesn't know. Pin one end and the region/vibe dials narrow the
  other; pin both and it flies that exact route, reporting an overrun of the
  time band rather than refusing it.
- **Generate**, **Surprise me** (a random but always-viable brief), and
  **Generate again** with server-side anti-repeat (`excludeRecent`).
- **Result card** — route header, a **native MapKit** route map (dashed magenta
  course line, labelled stops, scenic navaid fixes), the Opus briefing and
  "why this one", instrument readouts (cruise, block time, rules, aircraft),
  a per-leg breakdown for multi-leg tours, and relaxed-constraint notes.
- **Live weather** per stop with VFR/MVFR/IFR/LIFR badges, and the
  **golden-hour** dispatch callout.
- **Open in SimBrief**, **Share link** (a permalink that reopens the exact card
  in the web app), and **Save .pln** (VFR — share the MSFS 2024 flight plan to
  Files/AirDrop).
- **Dispatch log** (clock icon) — the last 20 flights this phone generated, held
  in `UserDefaults`. Tap one to get its whole card back, offline and with no
  Anthropic spend, or *Fly this brief again* to re-run its dials. Swipe to
  delete; only flights dispatched on this device are logged.

### What the Mac does differently

MSFS 2024 doesn't run on macOS, so the Mac build is a planning/EFB surface: you
dispatch on the Mac and fly on the Windows box. Everything above still applies,
plus:

- **The dispatch log is the sidebar**, not a sheet — always beside the card,
  which is what a log is for. Each window keeps its own selection, so two briefs
  can sit side by side (⌘N).
- **Menu bar and keyboard shortcuts** — ⌘↩ generate, ⌘R generate again,
  ⇧⌘S surprise me, ⌘S save the `.pln`, ⇧⌘C copy the share link, ⇧⌘N new brief.
- **A real save panel** for the `.pln` (⌘S / *Save .pln…*), so the plan can go
  straight to iCloud Drive or a share the sim box can reach — rather than the
  phone's temp-file share sheet.
- **Settings is the standard ⌘, scene**, not a modal sheet.

## Requirements

- **Xcode 16 or later** (built and tested with Xcode 26.3). The project uses
  file-system-synchronized folders, so new Swift files under `Heading/` are
  picked up automatically — no `.pbxproj` edits. (Build settings such as
  `CODE_SIGN_ENTITLEMENTS` still are `.pbxproj` edits.)
- Deployment targets **iOS 26.0** and **macOS 26.0**.

## Run it on your iPhone

1. `open ios/Heading.xcodeproj`
2. Select the **Heading** target → **Signing & Capabilities**:
   - Set **Team** to your Apple ID (Xcode → Settings → Accounts if you haven't
     added one — a free account is fine for on-device runs).
   - Change **Bundle Identifier** from `dev.heading.Heading` to something unique
     to you, e.g. `com.yourname.Heading` (a free Apple ID needs a unique ID).
3. Plug in your iPhone (or use it wirelessly), pick it as the run destination,
   and press **⌘R**. First run: on the phone, trust the developer profile under
   **Settings → General → VPN & Device Management**.
4. In the app, tap the **gear → Access token** and enter the shared
   `APP_ACCESS_TOKEN` (the same secret the web app prompts for — it's a Fly
   secret on `heading-sim`). The server origin defaults to
   `https://heading-sim.fly.dev`; leave it unless you run your own.

Without a token the app shows a "Connect to Heading" gate — every dispatch spends
an Anthropic token server-side, so the backend requires it.

## Run it on your Mac

1. `open ios/Heading.xcodeproj`
2. Pick **My Mac** as the run destination and press **⌘R**. (Signing works with
   the same team as the iOS build; there is nothing extra to configure.)
3. **⌘,** → **Access token**, and enter the shared `APP_ACCESS_TOKEN` as above.

The Mac app is sandboxed. `Heading.entitlements` grants exactly two things it
can't work without — `network.client` (every tRPC call fails silently without it)
and `files.user-selected.read-write` (the `.pln` save panel). The file is applied
only to the macOS SDK, via `CODE_SIGN_ENTITLEMENTS[sdk=macosx*]`.

To build without signing, e.g. as a quick correctness check:

```bash
cd ios
xcodebuild -project Heading.xcodeproj -scheme Heading \
  -destination 'platform=macOS' -configuration Debug \
  CODE_SIGNING_ALLOWED=NO build
```

Swap the destination for `'generic/platform=iOS'` for the phone. **Both should
be run after any change to a shared view** — the seam is easy to break in one
direction only. Note that the editor/LSP reports `Cannot find type 'X' in scope`
for every project symbol because the indexer isn't wired to the Xcode project;
that is pure noise, and `xcodebuild` is the only authority.

### Pointing at a local backend

Running the server locally (`pnpm dev` in the repo root)? In **Settings** set the
origin to your machine's LAN address as a **numeric IP**, e.g.
`http://192.168.1.x:3001`. Note that local dev has no `APP_ACCESS_TOKEN` (the gate
is off, as long as there's no built `apps/web/dist`), so the token can be left
blank.

Use the numeric IP, not a hostname: App Transport Security exempts plain-HTTP to
**IP-address literals**, so `http://192.168.1.x:3001` connects with no changes. A
hostname such as `http://mymac.local:3001` would be *blocked* by ATS (that path
needs an `NSAllowsLocalNetworking` Info.plist entry, which this app doesn't set).
A public backend must be HTTPS.

## Layout

```
Heading.entitlements        macOS sandbox: network client + user-selected files
Tools/
  make-mac-icon.swift       derives the macOS icon set from the iOS artwork
Heading/
  HeadingApp.swift          app entry: WindowGroup per platform, Mac commands + Settings
  AppModel.swift            @Observable state: draft, connection, dispatch, anti-repeat
  Platform.swift            the iOS/macOS seam — pasteboard, nav chrome, input, presentation
  Theme.swift               "glass cockpit at dusk" design tokens + backdrop
  Models/
    Dials.swift             the six dial enums (raw values = server wire contract)
    Airport.swift           one search result row (departure / arrival pickers)
    Flight.swift            Flight / FlightLeg / Waypoint / weather / golden hour
    FlightRecord.swift      one logged dispatch (flight + when)
    FlightOptions.swift     dial metadata + viability/maxLegs narrowing helpers
  Networking/
    HeadingClient.swift     hand-rolled tRPC-v11 batch client over URLSession
    AppConfig.swift         origin + token (Keychain), builds the client
    Keychain.swift          token storage
    LocalStore.swift        UserDefaults cache: dials, anti-repeat, dispatch log
    Permalink.swift         web-compatible share-link codec
  Views/
    ContentView.swift       iOS root: connection states, dispatch overlay, navigation
    StatusPanels.swift      shared connection / no-flight / error / dispatch panels
    BriefBuilderView.swift  the six dials + generate / surprise
    SegmentedDial.swift     wrapping pill dial + FlowLayout
    AirportPickerView.swift endpoint row + searchable ICAO sheet
    DispatchingView.swift   animated compass loading state
    ResultView.swift        the flight card + exports
    HistoryView.swift       the iOS log sheet + the shared HistoryRow
    FlightMapView.swift     native MapKit route map (both platforms)
    FlightMapMarkers.swift  stop/fix annotation views — UIKit on iOS, SwiftUI on macOS
    SettingsView.swift      server + token (iOS sheet / macOS ⌘, scene)
    Components.swift        Stat / buttons / badges / callouts
    macOS/
      MacRootView.swift     the Mac shell: sidebar log + detail card
      HeadingCommands.swift the menu bar
      MacIntegration.swift  sidebar selection, focused values, the .pln save panel
```

## Notes

- The dial raw values (`"3-5hr"`, `"regional_jet"`, `"north_america"`, …) and the
  camelCase request body (`timeBand`, `legCount`, `excludeRecent`) are the exact
  wire contract from `apps/server/src/schema.ts`. Change them only in lockstep
  with the server.
- Auth is a single shared `Authorization: Bearer <token>`; the server rate-limits
  dispatch to 30/hour. On a 401 the app returns to the token gate, mirroring the
  web re-prompt.
- **The platform seam lives in `Platform.swift`.** UIKit-only modifiers
  (`.navigationBarTitleDisplayMode`, `.textInputAutocapitalization`,
  `.keyboardType`, `.presentationDetents`, `.fullScreenCover`, `.searchable`
  placement) are wrapped there as modifiers that do the right thing on both
  platforms. Prefer adding a wrapper to sprinkling `#if os(…)` through a view —
  and never *delete* an iOS-only modifier to make macOS compile, since that
  silently regresses the phone.
- Genuinely different Mac UI — the sidebar shell, the menu bar, the save panel —
  is not shimmed; it lives in `Views/macOS/` and is compiled out on iOS.
- **The app icon is per-platform, from one source.** iOS icons are full-bleed
  squares the system masks for you; macOS icons are not — they must arrive
  pre-shaped, inset in a larger transparent canvas, with their own shadow, or
  the Dock shows a hard-edged square. `Tools/make-mac-icon.swift` derives the
  `mac-*.png` set from `AppIcon-1024.png` (824×824 body on a 1024 canvas,
  continuous corner radius 185.4), cropping past the compass ring below 96px so
  the arrow stays legible at 16pt. Re-run it if the iOS artwork changes:

  ```bash
  swift ios/Tools/make-mac-icon.swift
  ```

  If the Dock still shows a blank icon after a rebuild, that's LaunchServices
  caching the path, not a build problem: `lsregister -f <path to Heading.app>`.
- The map is the one place with real per-platform code. Geometry, overlays and
  the delegate are shared; only `NSViewRepresentable` vs `UIViewRepresentable`
  and the annotation views differ (`MKAnnotationView`'s subviews are `NSView` on
  macOS, so the Mac hosts a SwiftUI marker where iOS hand-builds a `UIStackView`).
  `overrideUserInterfaceStyle = .dark` has no AppKit equivalent — the Mac sets
  `NSAppearance(named: .darkAqua)` on the map view instead.
