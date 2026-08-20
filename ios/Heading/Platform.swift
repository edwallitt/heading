import SwiftUI

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The iOS/macOS seam.
///
/// The app is one target for both platforms. Rather than scatter `#if os(…)`
/// through the views, every UIKit-only API the shared views need is wrapped
/// here as a modifier that no-ops (or does the AppKit-equivalent thing) on the
/// other platform. Views stay readable; the divergence lives in one file.
///
/// Genuinely *different* macOS UI — the sidebar shell, the menu bar, the
/// Settings scene — is not shimmed. That lives in `Views/macOS/`.

// MARK: - Type aliases

#if os(macOS)
typealias PlatformColor = NSColor
typealias PlatformEdgeInsets = NSEdgeInsets
#else
typealias PlatformColor = UIColor
typealias PlatformEdgeInsets = UIEdgeInsets
#endif

// MARK: - Pasteboard

enum Pasteboard {
    static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }
}

// MARK: - Navigation chrome

extension View {
    /// `.navigationBarTitleDisplayMode(.inline)` on iOS; macOS titles are always
    /// inline in the window chrome, so there is nothing to ask for.
    func inlineNavigationTitle() -> some View {
        #if os(macOS)
        self
        #else
        navigationBarTitleDisplayMode(.inline)
        #endif
    }

    /// Lets the dusk backdrop run under the nav bar on iOS. macOS toolbars are
    /// part of the window, not the content, so there is no bar to hide.
    func transparentNavigationBar() -> some View {
        #if os(macOS)
        self
        #else
        toolbarBackground(.hidden, for: .navigationBar)
        #endif
    }
}

extension ToolbarItemPlacement {
    /// The trailing end of the iOS navigation bar; the Mac's primary toolbar
    /// slot. Not `.primaryAction` on iOS: that is the semantic placement, and
    /// iOS is free to collapse two of them behind an overflow control.
    static var trailingAction: ToolbarItemPlacement {
        #if os(macOS)
        .primaryAction
        #else
        .topBarTrailing
        #endif
    }
}

// MARK: - Text input

extension View {
    /// No autocapitalisation — hardware keyboards don't autocapitalise, so this
    /// is iOS-only by nature.
    func noAutocapitalization() -> some View {
        #if os(macOS)
        self
        #else
        textInputAutocapitalization(.never)
        #endif
    }

    /// Uppercase-as-you-type, for ICAO entry.
    func uppercasedInput() -> some View {
        #if os(macOS)
        self
        #else
        textInputAutocapitalization(.characters)
        #endif
    }

    /// A URL-optimised software keyboard.
    func urlKeyboard() -> some View {
        #if os(macOS)
        self
        #else
        keyboardType(.URL)
        #endif
    }
}

// MARK: - Presentation

extension View {
    /// A half-height sheet on iOS. macOS sheets are sized by their content.
    func compactSheet() -> some View {
        #if os(macOS)
        frame(minWidth: 460, minHeight: 340)
        #else
        presentationDetents([.medium, .large])
        #endif
    }

    /// A cover that takes over the whole surface: `.fullScreenCover` on iOS,
    /// which doesn't exist on macOS — a sheet is the closest equivalent.
    func expandingCover<C: View>(
        isPresented: Binding<Bool>,
        @ViewBuilder content: @escaping () -> C
    ) -> some View {
        #if os(macOS)
        sheet(isPresented: isPresented) {
            content().frame(minWidth: 720, minHeight: 520)
        }
        #else
        fullScreenCover(isPresented: isPresented, content: content)
        #endif
    }

    /// `.searchable` with the placement each platform actually wants: always-on
    /// under the iOS nav bar, in the toolbar on macOS.
    func searchableCompat(text: Binding<String>, prompt: String) -> some View {
        #if os(macOS)
        searchable(text: text, placement: .toolbar, prompt: prompt)
        #else
        searchable(text: text, placement: .navigationBarDrawer(displayMode: .always), prompt: prompt)
        #endif
    }
}
