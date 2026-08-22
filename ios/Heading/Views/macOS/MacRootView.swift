#if os(macOS)
import SwiftUI

/// The Mac shell: the dispatch log as a sidebar, the brief builder or a flight
/// card as the detail.
///
/// The log is the reason this isn't just the iPad app in a window. On the phone
/// it's a modal sheet you visit; here it's always beside the card, which is what
/// a log is for. Each window keeps its own selection, so two flights can sit
/// side by side.
struct MacRootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openSettings) private var openSettings

    @State private var selection: MacSelection? = .builder
    @State private var confirmingClear = false

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            detail
        }
        .navigationTitle(title)
        .navigationSubtitle(subtitle)
        .focusedSceneValue(\.macSelection, $selection)
        .task {
            if model.options == nil { await model.loadOptions() }
        }
        // `lastDispatchID` is set exactly once per generated flight — unlike
        // `history.first?.id`, which also changes when the newest record is
        // *deleted* and would hijack the selection onto a card the user never
        // picked. This shows the fresh card without the builder having to know
        // anything about the sidebar.
        .onChange(of: model.lastDispatchID) { _, newest in
            if let newest { selection = .record(newest) }
        }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        List(selection: $selection) {
            Label("New brief", systemImage: "dial.medium")
                .tag(MacSelection.builder)

            Section("Dispatch log") {
                if model.history.isEmpty {
                    Text("Dispatched flights are saved here.")
                        .font(.caption)
                        .foregroundStyle(Theme.faint)
                        .padding(.vertical, 2)
                }
                ForEach(model.history) { record in
                    HistoryRow(record: record)
                        .tag(MacSelection.record(record.id))
                        .contextMenu {
                            Button("Remove from log", role: .destructive) {
                                forget(record)
                            }
                        }
                }
            }
        }
        .navigationSplitViewColumnWidth(min: 250, ideal: 290, max: 380)
        .scrollContentBackground(.hidden)
        .background(Theme.backdropBottom)
        .toolbar {
            ToolbarItem {
                Button {
                    confirmingClear = true
                } label: {
                    Label("Clear log", systemImage: "trash")
                }
                .disabled(model.history.isEmpty)
                .help("Clear the dispatch log")
            }
        }
        .confirmationDialog(
            "Clear the dispatch log?",
            isPresented: $confirmingClear,
            titleVisibility: .visible
        ) {
            Button("Clear \(model.history.count) flights", role: .destructive) {
                model.clearHistory()
                selection = .builder
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Saved flights are only on this Mac — they can't be recovered.")
        }
    }

    /// Removing the record on screen has to move the selection off it first,
    /// or the detail pane falls back to the builder mid-animation.
    private func forget(_ record: FlightRecord) {
        if selection == .record(record.id) { selection = .builder }
        model.forget(record.id)
    }

    // MARK: Detail

    @ViewBuilder private var detail: some View {
        ZStack {
            DuskBackground()

            if let record = selectedRecord {
                ResultView(flight: record.flight, isShared: true, record: record)
                    .frame(maxWidth: 780)
            } else {
                builder
            }

            if model.isDispatching { DispatchOverlay() }

            switch model.phase {
            case .noFlight(let reason):
                NoFlightPanel(reason: reason,
                              onSurprise: { Task { await model.surprise() } },
                              onDismiss: { model.clearResult() })
            case .error(let message):
                // Retry re-runs the brief that FAILED (`again()` uses the last
                // dispatched brief) — the failure may have come from a log
                // re-fly or a surprise, not the current draft.
                ErrorPanel(message: message,
                           onRetry: { Task { await model.again() } },
                           onDismiss: { model.clearResult() })
            default:
                EmptyView()
            }
        }
        .frame(minWidth: 520, minHeight: 480)
    }

    @ViewBuilder private var builder: some View {
        switch model.connection {
        case .loading:
            ConnectingView()
        case .needsToken(let reason):
            ConnectPrompt(reason: reason) { openSettings() }
        case .error(let message):
            ConnectionError(message: message) {
                Task { await model.reconnect() }
            }
        case .ready:
            BriefBuilderView()
                .frame(maxWidth: 640)
        }
    }

    // MARK: Derived

    /// The log entry the sidebar is pointing at, if it still exists — clearing
    /// the log out from under a selection falls back to the builder.
    private var selectedRecord: FlightRecord? {
        guard case .record(let id) = selection else { return nil }
        return model.history.first { $0.id == id }
    }

    /// A tour is titled by its name — seven ICAOs joined with arrows overflow a
    /// title bar — and the route drops to the subtitle instead.
    private var title: String {
        guard let record = selectedRecord else { return "Heading" }
        return record.flight.tour_name ?? record.route.joined(separator: " → ")
    }

    private var subtitle: String {
        guard let record = selectedRecord else { return "New brief" }
        if record.flight.tour_name != nil {
            return "\(record.route.joined(separator: " → ")) · \(record.totalNM) NM"
        }
        return "\(record.flight.rules) · \(record.totalNM) NM · \(record.age)"
    }
}
#endif
