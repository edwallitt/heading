import SwiftUI

#if os(iOS)

/// The local dispatch log — every flight this device generated, newest first.
/// Selecting one re-renders its card straight from storage: no network, no
/// Anthropic spend, and it works with the phone in flight mode.
///
/// Presented as a sheet with its own `NavigationStack` so pushing a logged
/// flight never touches `AppModel.flight`, which drives the live result's
/// navigation on the root screen.
///
/// On the Mac the same log is the window's sidebar — see `MacRootView`.
struct HistoryView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var confirmingClear = false

    var body: some View {
        NavigationStack {
            ZStack {
                DuskBackground()
                if model.history.isEmpty {
                    empty
                } else {
                    list
                }
            }
            .navigationTitle("Dispatch log")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
                ToolbarItem(placement: .trailingAction) {
                    Button("Clear", role: .destructive) { confirmingClear = true }
                        .disabled(model.history.isEmpty)
                }
            }
            .navigationDestination(for: FlightRecord.self) { record in
                ResultView(flight: record.flight, isShared: true, record: record)
                    .background(DuskBackground())
            }
            .confirmationDialog(
                "Clear the dispatch log?",
                isPresented: $confirmingClear,
                titleVisibility: .visible
            ) {
                Button("Clear \(model.history.count) flights", role: .destructive) {
                    model.clearHistory()
                }
            } message: {
                Text("Saved flights are only on this device — they can't be recovered.")
            }
        }
    }

    private var empty: some View {
        ContentUnavailableView {
            Label("No flights yet", systemImage: "clock.arrow.circlepath")
        } description: {
            Text("Dispatched flights are saved here so you can come back to them.")
        }
    }

    private var list: some View {
        List {
            ForEach(model.history) { record in
                NavigationLink(value: record) {
                    HistoryRow(record: record)
                }
                .listRowBackground(Theme.panelFill)
                .listRowSeparatorTint(Theme.panelStroke)
            }
            .onDelete { offsets in
                for index in offsets { model.forget(model.history[index].id) }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}

#endif

// MARK: - Row

/// One logged flight: its route, then the aircraft/rules/distance/age line.
/// Used by the iOS log sheet and the Mac sidebar alike.
struct HistoryRow: View {
    let record: FlightRecord

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FlowLayout(spacing: 6) {
                ForEach(Array(record.route.enumerated()), id: \.offset) { i, icao in
                    HStack(spacing: 6) {
                        Text(icao)
                            .font(.system(.subheadline, design: .rounded).weight(.bold))
                            .foregroundStyle(Theme.chalk)
                        if i < record.route.count - 1 {
                            Image(systemName: "arrow.right")
                                .font(.caption2)
                                .foregroundStyle(Theme.accent)
                        }
                    }
                }
            }
            HStack(spacing: 6) {
                if let name = record.flight.tour_name {
                    Text(name).lineLimit(1)
                    Text("·")
                }
                Text(record.flight.brief.aircraft.label)
                Text("·")
                Text(record.flight.rules)
                Text("·")
                Text("\(record.totalNM) NM")
                    .monospacedDigit()
                Spacer(minLength: 4)
                Text(record.age)
            }
            .font(.caption)
            .foregroundStyle(Theme.muted)
        }
        .padding(.vertical, 4)
    }
}
