import AppIntents
import Intents
import SwiftUI
import UIKit

@main
struct TidepoolApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var phase

    init() {
        Theme.configureAppearance()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(AppSession.shared)
                .environment(Player.shared)
                .environment(Downloads.shared)
                .environment(AppSettings.shared)
                .environment(NetworkMonitor.shared)
                .environment(Favorites.shared)
                .environment(Router.shared)
                .environment(Equalizer.shared)
                .environment(ConnectClient.shared)
                .modifier(ThemeFollower())
        }
        .onChange(of: phase) { _, p in
            if p == .background {
                Diagnostics.shared.didLeaveCleanly("background")
                Player.shared.saveState()
                // Keep reporting while music plays in the background; otherwise rest.
                if !Player.shared.isPlaying { ConnectClient.shared.stop() }
                WidgetBridge.update()
            }
            if p == .active { Diagnostics.shared.didBecomeActive() }
            if p == .active, AppSession.shared.isSignedIn {
                Scrobbler.shared.flush()
                Downloads.shared.resumePending()
                Favorites.shared.flushPending()
                SongPlaylists.shared.refreshIfStale(after: 60)
                ConnectClient.shared.start()
                Task {
                    await CastHub.shared.rejoinIfPlaying()
                    await AppSession.shared.chooseAddress()
                    await AppSession.shared.refreshMe()
                    await Bookmarks.shared.refresh()
                    await Downloads.shared.syncPlaylists()
                }
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Diagnostics.shared.start()
        AudioSession.configure()
        MainActor.assumeIsolated {
            NowPlaying.shared.start()
            _ = Downloads.shared
            _ = Equalizer.shared
            GoogleCastHub.setUp()
            CastVolumeButtons.shared.start()
            WidgetBridge.start()
        }
        TidepoolShortcuts.updateAppShortcutParameters()
        return true
    }

    /// Siri media requests ("Play Rumours on Tidepool") are handled inside the app.
    func application(_ application: UIApplication, handlerFor intent: INIntent) -> Any? {
        intent is INPlayMediaIntent ? SiriMediaHandler() : nil
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        DownloadSession.shared.backgroundCompletion = completionHandler
    }
}

/// Applies the person's theme: light or dark, the accent, and "Match phone".
struct ThemeFollower: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @State private var theme = ThemeStore.shared
    func body(content: Content) -> some View {
        content
            .preferredColorScheme(theme.palette.light ? .light : .dark)
            .tint(Theme.glass)
            // The phone's own setting, read from the window (preferredColorScheme overrides the environment below it).
            .background(SystemSchemeReader { dark in
                guard theme.systemDark != dark else { return }
                theme.systemDark = dark
                theme.apply()
            })
            .onChange(of: AppSession.shared.me?.prefs?.theme) { _, _ in theme.apply() }
            .onAppear { theme.apply() }
    }
}

/// Reports the phone's light/dark setting, which SwiftUI hides once preferredColorScheme is set.
private struct SystemSchemeReader: UIViewRepresentable {
    var onChange: (Bool) -> Void
    func makeUIView(context: Context) -> Probe { let v = Probe(); v.onChange = onChange; return v }
    func updateUIView(_ v: Probe, context: Context) { v.onChange = onChange }
    final class Probe: UIView {
        var onChange: ((Bool) -> Void)?
        override func didMoveToWindow() { super.didMoveToWindow(); report() }
        override func traitCollectionDidChange(_ previous: UITraitCollection?) { super.traitCollectionDidChange(previous); report() }
        private func report() {
            // The screen's trait, not the window's (the window follows the override).
            let dark = (window?.windowScene?.screen.traitCollection.userInterfaceStyle ?? UIScreen.main.traitCollection.userInterfaceStyle) != .light
            DispatchQueue.main.async { [onChange] in onChange?(dark) }
        }
    }
}

struct RootView: View {
    @Environment(AppSession.self) private var session
    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            if session.isSignedIn {
                MainTabs().transition(.opacity)
            } else {
                LoginView().transition(.opacity)
            }
            ToastOverlay()
        }
        .animation(.easeInOut(duration: 0.3), value: session.isSignedIn)
        #if DEBUG
        .task { await ScreenshotMode.apply() }
        #endif
    }
}
