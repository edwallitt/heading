import Foundation

/// The six dials that describe a brief. Raw values match the server's Zod
/// `briefSchema` exactly — they are the wire contract, so do not change them
/// without changing the server.

enum TimeBand: String, CaseIterable, Codable, Identifiable, Hashable {
    case min20 = "20min"
    case min45 = "45min"
    case hr1 = "1hr"
    case hr2 = "2hr"
    case hr35 = "3-5hr"
    case longHaul = "long_haul"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .min20: return "20 min"
        case .min45: return "45 min"
        case .hr1: return "1 hr"
        case .hr2: return "2 hr"
        case .hr35: return "3–5 hr"
        case .longHaul: return "Long haul"
        }
    }
}

enum Aircraft: String, CaseIterable, Codable, Identifiable, Hashable {
    case smallProp = "small_prop"
    case turboprop = "turboprop"
    case regionalJet = "regional_jet"
    case airliner = "airliner"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .smallProp: return "Small prop"
        case .turboprop: return "Turboprop"
        case .regionalJet: return "Regional jet"
        case .airliner: return "Airliner"
        }
    }
    var symbol: String {
        switch self {
        case .smallProp: return "airplane"
        case .turboprop: return "airplane"
        case .regionalJet: return "airplane.departure"
        case .airliner: return "airplane.departure"
        }
    }
}

enum Region: String, CaseIterable, Codable, Identifiable, Hashable {
    case anywhere
    case northAmerica = "north_america"
    case southAmerica = "south_america"
    case europe
    case africa
    case asia
    case oceania
    case caribbean

    var id: String { rawValue }
    var label: String {
        switch self {
        case .anywhere: return "Anywhere"
        case .northAmerica: return "N. America"
        case .southAmerica: return "S. America"
        case .europe: return "Europe"
        case .africa: return "Africa"
        case .asia: return "Asia"
        case .oceania: return "Oceania"
        case .caribbean: return "Caribbean"
        }
    }
}

enum Rules: String, CaseIterable, Codable, Identifiable, Hashable {
    case any
    case vfr = "VFR"
    case ifr = "IFR"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .any: return "Any"
        case .vfr: return "VFR"
        case .ifr: return "IFR"
        }
    }
}

enum Vibe: String, CaseIterable, Codable, Identifiable, Hashable {
    case mountain
    case coastal
    case urban
    case notable
    // Operational vibes — the character of the flying rather than the view.
    // Available to every aircraft, not just the jets: vibe is the one soft
    // constraint and is never gated (mirrors the web dial and the server).
    case hub
    case oceanic
    case any

    var id: String { rawValue }

    /// Display order differs from raw declaration order to match the web dial.
    static let displayOrder: [Vibe] = [
        .mountain, .coastal, .urban, .notable, .hub, .oceanic, .any,
    ]

    var label: String {
        switch self {
        case .mountain: return "Mountains"
        case .coastal: return "Coastal"
        case .urban: return "City skylines"
        case .notable: return "Notable"
        case .hub: return "Hub to hub"
        case .oceanic: return "Long overwater"
        case .any: return "Surprise me"
        }
    }
    var symbol: String {
        switch self {
        case .mountain: return "mountain.2.fill"
        case .coastal: return "water.waves"
        case .urban: return "building.2.fill"
        case .notable: return "star.fill"
        case .hub: return "airplane.departure"
        case .oceanic: return "globe.americas.fill"
        case .any: return "sparkles"
        }
    }
}

/// The brief posted to `flight.generate`. Encoded with camelCase keys exactly
/// as the server expects — never snake_case.
struct Brief: Codable, Hashable {
    var timeBand: TimeBand
    var region: Region
    var rules: Rules
    var vibe: Vibe
    var aircraft: Aircraft
    var legCount: Int // 1, 2, or 3 (ignored by the server when `tour` is set)
    /// Tour mode: a ~6-leg itinerary where the time dial sizes EACH leg. Optional
    /// so it's omitted from the wire when unset (the server defaults it to false)
    /// and older stored flights still decode.
    var tour: Bool? = nil
    var excludeRecent: [String]?
    /// Pinned departure/arrival ICAO idents. Both optional and both omitted from
    /// the JSON when nil (synthesized `Codable` drops nil optionals) — the server
    /// declares them `.optional()`, not `.nullable()`, so an explicit null would
    /// be rejected.
    var origin: String?
    var destination: String?
}

/// What the Legs dial selects: a concrete count, or tour mode. Tour is not a
/// count — it's a longer chain where the time dial sizes each leg instead of
/// the whole trip (mirrors the web `LegChoice`).
enum LegChoice: Hashable {
    case count(Int)
    case tour
}

/// The draft the builder mutates — time and aircraft start unset (nil) until the
/// user picks them, mirroring the web `INITIAL_DRAFT`.
struct BriefDraft: Hashable {
    var timeBand: TimeBand?
    var aircraft: Aircraft?
    var legCount: Int = 1
    /// Tour mode — outranks `legCount`, which keeps its last concrete value.
    var tour: Bool = false
    var region: Region = .anywhere
    var rules: Rules = .any
    var vibe: Vibe = .any
    /// Pinned endpoints. The draft holds the whole airport so the field can show
    /// its name; only the ident goes on the wire.
    var origin: Airport?
    var destination: Airport?

    var isComplete: Bool { timeBand != nil && aircraft != nil }

    /// Build the wire brief once both required dials are set.
    func brief(excludeRecent: [String]) -> Brief? {
        guard let timeBand, let aircraft else { return nil }
        return Brief(
            timeBand: timeBand,
            region: region,
            rules: rules,
            vibe: vibe,
            aircraft: aircraft,
            legCount: legCount,
            tour: tour ? true : nil, // omitted when off; the server defaults it
            excludeRecent: excludeRecent.isEmpty ? nil : Array(excludeRecent.suffix(20)),
            origin: origin?.ident,
            destination: destination?.ident
        )
    }
}
