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
    var tourLogFilename: String?
    var tourLogContents: String?
    var shareLink: URL?

    var plan: SavablePlan? {
        guard let planFilename, let planContents else { return nil }
        return SavablePlan(filename: planFilename, contents: planContents)
    }

    /// The tour-log Markdown, present only on a tour card.
    var tourLog: SavablePlan? {
        guard let tourLogFilename, let tourLogContents else { return nil }
        return SavablePlan(filename: tourLogFilename, contents: tourLogContents)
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
/// over a temp file. The tour log rides the same panel with its own wording.
enum PlanSaver {
    /// What's being saved — drives the panel copy and the allowed file type.
    enum Kind {
        case flightPlan
        case tourLog

        var title: String {
            switch self {
            case .flightPlan: return "Save flight plan"
            case .tourLog: return "Save tour log"
            }
        }
        var message: String {
            switch self {
            case .flightPlan:
                return "Save the MSFS 2024 flight plan where the sim can reach it."
            case .tourLog:
                return "Save the Markdown tour log — tick off each leg as you fly it."
            }
        }
        var fileExtension: String {
            switch self {
            case .flightPlan: return "pln"
            case .tourLog: return "md"
            }
        }
        var errorText: String {
            switch self {
            case .flightPlan: return "Couldn't save the flight plan"
            case .tourLog: return "Couldn't save the tour log"
            }
        }
    }

    @MainActor
    static func save(_ plan: SavablePlan, as kind: Kind = .flightPlan) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = plan.filename
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        panel.title = kind.title
        panel.message = kind.message
        if let type = UTType(filenameExtension: kind.fileExtension) {
            panel.allowedContentTypes = [type]
        }

        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try plan.contents.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            let alert = NSAlert(error: error)
            alert.messageText = kind.errorText
            alert.runModal()
        }
    }
}
#endif
