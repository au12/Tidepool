import AppKit
import SwiftUI

@main
struct TidepoolMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @AppStorage("mac.menuBar") private var menuBar = true

    var body: some Scene {
        // One main window, like Music: closing it keeps the music playing, and clicking the
        // Dock icon brings it back.
        Window("Tidepool", id: "main") {
            RootView()
                .environment(AppSession.shared)
                .environment(Player.shared)
                .environment(Downloads.shared)
                .environment(AppSettings.shared)
                .environment(NetworkMonitor.shared)
                .environment(Favorites.shared)
                .environment(Nav.shared)
                .frame(minWidth: 900, minHeight: 560)
        }
        .defaultSize(width: 1280, height: 820)
        .windowToolbarStyle(.unified)
        .commands { TidepoolCommands() }

        // Play, pause and skip from the menu bar (Settings → Controls turns it off).
        MenuBarExtra(isInserted: $menuBar) {
            MenuBarPlayer()
                .environment(Player.shared)
                .environment(Favorites.shared)
                .environment(Nav.shared)
        } label: {
            MenuBarLabel()
        }
        .menuBarExtraStyle(.window)

        Settings {
            SettingsView()
                .environment(AppSession.shared)
                .environment(AppSettings.shared)
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var keyMonitor: Any?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NowPlaying.shared.start()
        #if DEBUG
        if ScreenshotMode.isOn { Task { await ScreenshotMode.apply() } }
        #endif
        _ = Downloads.shared
        if AppSession.shared.isSignedIn {
            Scrobbler.shared.flush()
            Downloads.shared.resumePending()
            Task {
                await AppSession.shared.chooseAddress()
                await Favorites.shared.refresh()
                await AppSession.shared.refreshMe()
                await AppSession.shared.chooseAddress()
                await Bookmarks.shared.refresh()
                await Downloads.shared.syncPlaylists()
            }
        }
        MiniPlayerController.shared.start()
        GlobalHotKeys.shared.start()
        // Tidepool Connect: show up as one of your devices, and take "play here" from the others.
        _ = Equalizer.shared
        ConnectClient.shared.start()
        // Space plays and pauses anywhere in the window, except while typing.
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            guard event.keyCode == 49,
                  event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function]).isEmpty,
                  !(NSApp.keyWindow?.firstResponder is NSText),
                  NSApp.keyWindow?.attachedSheet == nil
            else { return event }
            Player.shared.togglePlayPause()
            return nil
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        Player.shared.saveState()
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if AppSession.shared.isSignedIn {
            Scrobbler.shared.flush()
            Favorites.shared.flushPending()
        }
    }

    /// Right-clicking the Dock icon: the basic controls.
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let p = Player.shared
        let menu = NSMenu()
        if let s = p.current {
            let now = NSMenuItem(title: "\(s.title) — \(s.artistLine)", action: nil, keyEquivalent: "")
            now.isEnabled = false
            menu.addItem(now)
            menu.addItem(.separator())
        }
        menu.addItem(DockItem(p.isPlaying ? "Pause" : "Play") { Player.shared.togglePlayPause() })
        menu.addItem(DockItem("Next") { Player.shared.next() })
        menu.addItem(DockItem("Previous") { Player.shared.previous() })
        menu.addItem(.separator())
        menu.addItem(DockItem("Shuffle All") { Player.shared.shuffleAll() })
        return menu
    }
}

/// A menu item that runs a closure.
@MainActor
private final class DockItem: NSMenuItem {
    private let run: @MainActor () -> Void

    init(_ title: String, _ run: @escaping @MainActor () -> Void) {
        self.run = run
        super.init(title: title, action: #selector(fire), keyEquivalent: "")
        target = self
    }

    required init(coder: NSCoder) { fatalError("not used") }

    @objc private func fire() { run() }
}

struct RootView: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        ZStack {
            if session.isSignedIn {
                MainView()
            } else {
                SignInView()
            }
            ToastOverlay()
        }
        .animation(.easeInOut(duration: 0.25), value: session.isSignedIn)
    }
}
