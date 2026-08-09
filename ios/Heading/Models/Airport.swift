import Foundation

/// One airport row from `flight.searchAirports` — the source for the departure
/// and arrival pickers.
///
/// Property names match the JSON directly (snake_case, no `CodingKeys`), per the
/// app's wire convention. The server also sends `region`; it's deliberately not
/// decoded — the rows don't show it, and mapping it onto the `Region` enum would
/// tie the picker to that enum staying exhaustive for no visible gain.
struct Airport: Codable, Hashable, Identifiable {
    let ident: String
    let name: String
    let iso_country: String

    var id: String { ident }
}
