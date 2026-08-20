import Foundation

/// One dispatched flight in the local log, with when it was dispatched.
///
/// Carries its own `id` rather than leaning on `Flight.id` — that is the route
/// chain, so two dispatches of the same route would collide in a `ForEach` and
/// in navigation.
struct FlightRecord: Codable, Hashable, Identifiable {
    let id: String
    let at: Date
    let flight: Flight

    init(flight: Flight, at: Date = Date(), id: String = UUID().uuidString) {
        self.id = id
        self.at = at
        self.flight = flight
    }

    /// "EGPH → EGPO → BIRK" — the ordered stops.
    var route: [String] { flight.endpoints }

    var totalNM: Int { Int(flight.totalDistanceNM.rounded()) }

    /// "12 minutes ago", "yesterday" — the system's own phrasing.
    var age: String {
        at.formatted(.relative(presentation: .named))
    }
}
