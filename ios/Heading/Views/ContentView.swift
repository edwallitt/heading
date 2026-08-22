import SwiftUI

#if os(iOS)

/// Root screen on iPhone and iPad. Frames the brief builder over the dusk
/// backdrop, drives the dispatch overlay, and pushes the result card. Handles
/// the connection states (loading, needs-token, error) up front.
///
/// The Mac has its own shell — see `Views/macOS/MacRootView.swift`.
struct ContentView: View {
    @Environment(AppModel.self) private var model
    @State private var showSettings = false

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ZStack {
                DuskBackground()

                switch model.connection {
                case .loading:
                    ConnectingView()
                case .needsToken(let reason):
                    ConnectPrompt(reason: reason) { showSettings = true }
                case .error(let message):
                    ConnectionError(message: message) {
                        Task { await model.reconnect() }
                    }
                case .ready:
                    BriefBuilderView()
                }

                if model.isDispatching {
                    DispatchOverlay()
                }

                switch model.phase {
                case .noFlight(let reason):
                    NoFlightPanel(reason: reason,
                                  onSurprise: { Task { await model.surprise() } },
                                  onDismiss: { model.clearResult() })
                case .error(let message):
                    // Retry re-runs the brief that FAILED (`again()` uses the
                    // last dispatched brief) — the failure may have come from a
                    // log re-fly or a surprise, not the current draft.
                    ErrorPanel(message: message,
                               onRetry: { Task { await model.again() } },
                               onDismiss: { model.clearResult() })
                default:
                    EmptyView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .trailingAction) {
                    Button { model.showHistory = true } label: {
                        Image(systemName: "clock.arrow.circlepath")
                    }
                    .tint(model.history.isEmpty ? Theme.faint : Theme.muted)
                    .disabled(model.history.isEmpty)
                }
                ToolbarItem(placement: .trailingAction) {
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                    }
                    .tint(Theme.muted)
                }
            }
            .transparentNavigationBar()
            .navigationDestination(item: $model.flight) { flight in
                ResultView(flight: flight)
                    .background(DuskBackground())
            }
            .sheet(isPresented: $showSettings) {
                SettingsView()
            }
            .sheet(isPresented: $model.showHistory) {
                HistoryView()
            }
        }
        .task {
            if model.options == nil { await model.loadOptions() }
        }
    }
}

#endif
