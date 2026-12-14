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
                .preferredColorScheme(.dark)
                .tint(Theme.glass)
        }
        .onChange(of: phase) { _, p in
            if p == .background {
                Player.shared.saveState()
                // Keep reporting while music plays in the background; otherwise rest.
                if !Player.shared.isPlaying { ConnectClient.shared.stop() }
                WidgetBridge.update()
            }
            if p == .active, AppSession.shared.isSignedIn {
                Scrobbler.shared.flush()
                Downloads.shared.resumePending()
                Favorites.shared.flushPending()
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
        AudioSession.configure()
        MainActor.assumeIsolated {
            NowPlaying.shared.start()
            _ = Downloads.shared
            _ = Equalizer.shared
            GoogleCastHub.setUp()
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
    }
}
