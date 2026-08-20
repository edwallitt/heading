import SwiftUI

/// The tappable row for a pinned endpoint: shows the chosen field (or "Anywhere"),
/// opens the search sheet, and carries the hint that explains what the region and
/// vibe dials now mean.
struct AirportPickerRow: View {
    let title: String
    let hint: String
    @Binding var selection: Airport?

    @State private var searching = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Placard(text: title)
            HStack(spacing: 10) {
                Button { searching = true } label: {
                    HStack(spacing: 10) {
                        Circle()
                            .fill(selection == nil ? Theme.muted.opacity(0.6) : Theme.accent)
                            .frame(width: 6, height: 6)
                        if let selection {
                            Text(selection.ident)
                                .font(.subheadline.weight(.semibold))
                                .monospaced()
                                .foregroundStyle(Theme.chalk)
                            Text(selection.name)
                                .font(.subheadline)
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                        } else {
                            Text("Anywhere — let the dispatcher choose")
                                .font(.subheadline)
                                .foregroundStyle(Theme.chalk.opacity(0.85))
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "magnifyingglass")
                            .font(.footnote)
                            .foregroundStyle(Theme.muted)
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .background(
                        selection == nil ? Theme.panelFill : Theme.accent.opacity(0.16),
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(
                                selection == nil ? Theme.panelStroke : Theme.accent,
                                lineWidth: 1
                            )
                    )
                }
                .buttonStyle(.plain)

                if selection != nil {
                    Button {
                        selection = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.muted)
                            .frame(width: 44, height: 44)
                            .background(Theme.panelFill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(Theme.panelStroke, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear the \(title.lowercased()) airport")
                }
            }
            Text(hint)
                .font(.caption)
                .foregroundStyle(Theme.faint)
        }
        .sheet(isPresented: $searching) {
            AirportSearchSheet(title: title, selection: $selection)
        }
        .sensoryFeedback(.selection, trigger: selection)
    }
}

/// The search sheet: a `.searchable` list over `flight.searchAirports`.
///
/// Search runs server-side against the same in-memory index the generator flies
/// from, so the picker can't offer a field the engine doesn't know. `.task(id:)`
/// gives the debounce and cancellation for free — a superseded query is
/// cancelled, which is why a stale result can never land on a newer one.
private struct AirportSearchSheet: View {
    let title: String
    @Binding var selection: Airport?

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""
    @State private var results: [Airport] = []
    @State private var isSearching = false
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            List {
                // Clearing has to be reachable from here too: pinning one end and
                // releasing the other is the common move, not the rare one.
                if selection != nil {
                    Button {
                        selection = nil
                        dismiss()
                    } label: {
                        Label("Anywhere — let the dispatcher choose", systemImage: "shuffle")
                            .foregroundStyle(Theme.chalk)
                    }
                }

                if let failure {
                    Text(failure)
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                } else if results.isEmpty && !isSearching {
                    Text(query.trimmingCharacters(in: .whitespaces).isEmpty
                         ? "No suggestions."
                         : "Nothing matches “\(query)”.")
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                }

                ForEach(results) { airport in
                    Button {
                        selection = airport
                        dismiss()
                    } label: {
                        HStack(spacing: 12) {
                            Text(airport.ident)
                                .font(.subheadline.weight(.semibold))
                                .monospaced()
                                .foregroundStyle(Theme.chalk)
                            Text(airport.name)
                                .font(.subheadline)
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                            Text(airport.iso_country)
                                .font(.caption)
                                .foregroundStyle(Theme.faint)
                        }
                        .frame(minHeight: 44)
                    }
                }
            }
            .listStyle(.plain)
            .searchableCompat(text: $query, prompt: "ICAO or airport name")
            .uppercasedInput()
            .autocorrectionDisabled()
            .navigationTitle(title)
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .task(id: query) { await search() }
        }
        // A Mac sheet is sized by its content; the list would otherwise open as
        // a sliver.
        #if os(macOS)
        .frame(minWidth: 480, minHeight: 520)
        #endif
    }

    private func search() async {
        guard let client = model.config.makeClient() else { return }
        // Debounce: a superseded keystroke cancels here, before spending a request.
        try? await Task.sleep(for: .milliseconds(180))
        if Task.isCancelled { return }

        isSearching = true
        defer { isSearching = false }
        do {
            let found = try await client.searchAirports(query: query)
            if Task.isCancelled { return }
            results = found
            failure = nil
        } catch {
            // A cancelled request is a newer keystroke, not a failure — surfacing
            // it would flash an error on every character typed.
            if Task.isCancelled { return }
            failure = error.localizedDescription
        }
    }
}
