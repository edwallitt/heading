#if os(macOS)
import SwiftUI

/// The menu bar. Everything the card and the builder can do, reachable without
/// the mouse — the main thing a real Mac app has that the iPad app in a window
/// does not.
struct HeadingCommands: Commands {
    let model: AppModel

    /// Supplied by the key window, so the flight commands act on the card you're
    /// actually looking at rather than the last one dispatched.
    @FocusedValue(\.displayedFlight) private var displayed
    @FocusedValue(\.macSelection) private var selection

    var body: some Commands {
        // ⌘N stays "New Window" — two briefs side by side is the point of the
        // Mac build — so a fresh brief sits next to it.
        CommandGroup(after: .newItem) {
            Button("New Brief") {
                model.clearResult()
                selection?.wrappedValue = .builder
            }
            .keyboardShortcut("n", modifiers: [.command, .shift])
            .disabled(selection == nil)

            Divider()

            Button("Save Flight Plan…") {
                if let plan = displayed?.plan { PlanSaver.save(plan) }
            }
            .keyboardShortcut("s")
            .disabled(displayed?.plan == nil)

            Button("Save Tour Log…") {
                if let log = displayed?.tourLog { PlanSaver.save(log, as: .tourLog) }
            }
            .disabled(displayed?.tourLog == nil)
        }

        CommandMenu("Dispatch") {
            Button("Generate Flight") {
                Task { await model.generateFromDraft() }
            }
            .keyboardShortcut(.return)
            .disabled(!model.draft.isComplete || model.isDispatching)

            Button("Generate Again") {
                Task { await model.again() }
            }
            .keyboardShortcut("r")
            .disabled(!model.canRepeat || model.isDispatching)

            Button("Surprise Me") {
                Task { await model.surprise() }
            }
            .keyboardShortcut("s", modifiers: [.command, .shift])
            .disabled(model.options == nil || model.isDispatching)

            Divider()

            Button("Copy Share Link") {
                if let link = displayed?.shareLink { Pasteboard.copy(link.absoluteString) }
            }
            .keyboardShortcut("c", modifiers: [.command, .shift])
            .disabled(displayed?.shareLink == nil)
        }
    }
}
#endif
