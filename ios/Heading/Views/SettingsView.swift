import SwiftUI

/// Connection settings — the server origin and the shared access token. The
/// token gates every `flight.generate` spend, so it's required in production.
///
/// iOS presents this as a sheet; macOS puts the same fields in the standard
/// Settings scene (⌘,) — see `SettingsScene`.

// MARK: - The fields

/// The form body, shared by both hosts. The editing copies live in the host, so
/// nothing is written back until Save.
struct ConnectionFields: View {
    @Binding var origin: String
    @Binding var token: String

    var body: some View {
        Section {
            // The title is a leading label on macOS and unused on iOS, so the
            // example origin has to be the prompt, not the title.
            TextField("Origin", text: $origin, prompt: Text(AppConfig.defaultOrigin))
                .noAutocapitalization()
                .autocorrectionDisabled()
                .urlKeyboard()
        } header: {
            Text("Server")
        } footer: {
            Text("The origin serving the Heading backend. Leave as the default unless you're running your own.")
        }

        Section {
            SecureField("Token", text: $token, prompt: Text("Shared access token"))
                .noAutocapitalization()
                .autocorrectionDisabled()
        } header: {
            Text("Access token")
        } footer: {
            Text("The shared secret (APP_ACCESS_TOKEN) that authorises dispatch. Stored in the Keychain, sent as a Bearer token.")
        }

        Section {
            Link(destination: URL(string: "https://github.com/edwallitt/heading")!) {
                Label("About Heading", systemImage: "info.circle")
            }
        }
    }
}

/// Commit edited settings and reconnect. Shared so both hosts save identically.
@MainActor
func saveSettings(origin: String, token: String, into model: AppModel) {
    let trimmedOrigin = origin.trimmingCharacters(in: .whitespaces)
    model.config.origin = trimmedOrigin.isEmpty ? AppConfig.defaultOrigin : trimmedOrigin
    model.config.token = token.trimmingCharacters(in: .whitespaces)
    Task { await model.reconnect() }
}

#if os(iOS)

// MARK: - iOS sheet

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var origin = ""
    @State private var token = ""

    var body: some View {
        NavigationStack {
            Form {
                ConnectionFields(origin: $origin, token: $token)
            }
            .navigationTitle("Settings")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saveSettings(origin: origin, token: token, into: model)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        .onAppear {
            origin = model.config.origin
            token = model.config.token ?? ""
        }
        .compactSheet()
    }
}

#else

// MARK: - macOS Settings scene

/// The ⌘, pane. No Cancel button: the window is closed with ⌘W, and nothing is
/// committed until Save is pressed.
struct SettingsScene: View {
    @Environment(AppModel.self) private var model

    @State private var origin = ""
    @State private var token = ""
    @State private var saved = false

    var body: some View {
        Form {
            ConnectionFields(origin: $origin, token: $token)
        }
        .formStyle(.grouped)
        .safeAreaInset(edge: .bottom) {
            HStack(spacing: 12) {
                if saved {
                    Label("Saved", systemImage: "checkmark.circle.fill")
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                        .transition(.opacity)
                }
                Spacer()
                Button("Save") {
                    saveSettings(origin: origin, token: token, into: model)
                    withAnimation { saved = true }
                }
                .keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
        }
        .frame(width: 520, height: 420)
        .onAppear {
            origin = model.config.origin
            token = model.config.token ?? ""
        }
        // Editing again clears the confirmation, so it always refers to the
        // values currently in the fields.
        .onChange(of: origin) { saved = false }
        .onChange(of: token) { saved = false }
    }
}

#endif
