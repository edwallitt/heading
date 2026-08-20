import SwiftUI

@main
struct HeadingApp: App {
    @State private var model = AppModel(config: AppConfig())

    var body: some Scene {
        #if os(macOS)
        WindowGroup {
            MacRootView()
                .environment(model)
                .tint(Theme.accent)
                .preferredColorScheme(.dark)
        }
        .defaultSize(width: 1120, height: 800)
        .commands { HeadingCommands(model: model) }

        Settings {
            SettingsScene()
                .environment(model)
                .tint(Theme.accent)
                .preferredColorScheme(.dark)
        }
        #else
        WindowGroup {
            ContentView()
                .environment(model)
                .tint(Theme.accent)
                .preferredColorScheme(.dark)
        }
        #endif
    }
}
