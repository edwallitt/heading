import SwiftUI

/// The connection and result-phase panels. Shared by the iPhone's `ContentView`
/// and the Mac's `MacRootView` — the shells differ, the states they report
/// don't.

// MARK: - Connection states

struct ConnectPrompt: View {
    let reason: String?
    let onConnect: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Connect to Heading", systemImage: "lock.rotation")
        } description: {
            Text(reason ?? "Enter the shared access token to start dispatching flights.")
        } actions: {
            Button("Enter token", action: onConnect)
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
        }
    }
}

struct ConnectionError: View {
    let message: String
    let onRetry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Can't reach the server", systemImage: "wifi.exclamationmark")
        } description: {
            Text(message)
        } actions: {
            Button("Try again", action: onRetry)
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
        }
    }
}

/// The "warming up the panel" spinner shown while the dials are loading.
struct ConnectingView: View {
    var body: some View {
        VStack(spacing: 14) {
            ProgressView().tint(Theme.accent)
            Text("Warming up the panel…")
                .font(.callout)
                .foregroundStyle(Theme.muted)
        }
    }
}

// MARK: - Result-phase panels

struct NoFlightPanel: View {
    let reason: String
    let onSurprise: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        PhaseSheet(onDismiss: onDismiss) {
            VStack(spacing: 14) {
                Image(systemName: "airplane.circle")
                    .font(.largeTitle)
                    .foregroundStyle(Theme.muted)
                Text("No flight matched")
                    .font(.headline).foregroundStyle(Theme.chalk)
                Text(reason)
                    .font(.callout)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                Text("Try loosening a dial, or let the dispatcher pick.")
                    .font(.caption)
                    .foregroundStyle(Theme.faint)
                Button {
                    onSurprise()
                } label: {
                    Label("Surprise me", systemImage: "sparkles")
                }
                .buttonStyle(CourseButtonStyle(prominent: true))
            }
        }
    }
}

struct ErrorPanel: View {
    let message: String
    let onRetry: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        PhaseSheet(onDismiss: onDismiss) {
            VStack(spacing: 14) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.largeTitle)
                    .foregroundStyle(Color(hex: 0xE6B450))
                Text("Dispatch failed")
                    .font(.headline).foregroundStyle(Theme.chalk)
                Text(message)
                    .font(.callout)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                Button("Try again", action: onRetry)
                    .buttonStyle(CourseButtonStyle(prominent: true))
            }
        }
    }
}

/// A dimmed modal container for the transient result-phase panels.
struct PhaseSheet<Content: View>: View {
    let onDismiss: () -> Void
    @ViewBuilder var content: Content

    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea()
                .onTapGesture(perform: onDismiss)
            Panel {
                content.padding(4)
            }
            .padding(28)
            #if os(macOS)
            .frame(maxWidth: 480) // the Mac detail pane is far wider than a phone
            #endif
        }
        .transition(.opacity)
    }
}

/// The dimmed dispatch overlay, shown while a brief is in the air.
struct DispatchOverlay: View {
    var body: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea()
            DispatchingView()
        }
        .transition(.opacity)
    }
}
