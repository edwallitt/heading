#if os(macOS)
import SwiftUI
import AppKit
import UniformTypeIdentifiers

/// The Mac-only glue: what the window puts in focus for the menu bar to act on,
/// and the save panel the `.pln` travels through.

// MARK: - What the sidebar is showing

/// One window's sidebar selection. `nil` selection resolves to `.builder`.
enum MacSelection: Hashable {
    case builder
    case record(String) // FlightRecord.id
}

// MARK: - Focused values

/// The flight the key window is displaying, in the form the menu bar needs it.
/// Empty when the builder is on screen.
struct DisplayedFlight: Equatable {
    var planFilename: String?
    var planContents: String?
    var shareLink: URL?

    var plan: SavablePlan? {
        guard let planFilename, let planContents else { return nil }
        return SavablePlan(filename: planFilename, contents: planContents)
    }
}

struct SavablePlan: Equatable {
    let filename: String
    let contents: String
}

private struct DisplayedFlightKey: FocusedValueKey {
    typealias Value = DisplayedFlight
}

private struct MacSelectionKey: FocusedValueKey {
    typealias Value = Binding<MacSelection?>
}

extension FocusedValues {
    var displayedFlight: DisplayedFlight? {
        get { self[DisplayedFlightKey.self] }
        set { self[DisplayedFlightKey.self] = newValue }
    }

    var macSelection: Binding<MacSelection?>? {
        get { self[MacSelectionKey.self] }
        set { self[MacSelectionKey.self] = newValue }
    }
}

// MARK: - Saving the .pln

/// MSFS 2024 doesn't run on macOS, so the flight plan always has to travel to
/// the Windows box. That makes a real save panel — pointed at iCloud Drive or a
/// network share — the right export here, rather than the phone's share sheet
/// over a temp file.
enum PlanSaver {
    @MainActor
    static func save(_ plan: SavablePlan) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = plan.filename
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        panel.title = "Save flight plan"
        panel.message = "Save the MSFS 2024 flight plan where the sim can reach it."
        if let pln = UTType(filenameExtension: "pln") {
            panel.allowedContentTypes = [pln]
        }

        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try plan.contents.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            let alert = NSAlert(error: error)
            alert.messageText = "Couldn't save the flight plan"
            alert.runModal()
        }
    }
}
#endif
