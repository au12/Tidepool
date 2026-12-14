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
                .preferredColorScheme(.dark)
                .tint(Theme.glass)
        }
        .onChange(of: phase) { _, p in
            if p == .background { Player.shared.saveState() }
            if p == .active, AppSession.shared.isSignedIn {
                Scrobbler.shared.flush()
                Downloads.shared.resumePending()
                Task { await CastHub.shared.rejoinIfPlaying() }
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
            GoogleCastHub.setUp()
        }
        return true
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
