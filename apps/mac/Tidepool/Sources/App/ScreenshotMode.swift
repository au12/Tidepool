#if DEBUG
import AppKit
import SwiftUI

/// Screenshots in CI (`.github/workflows/screens.yml`, `dev/scripts/mac-shots.sh`). Debug builds only:
/// the script starts the app with `TP_SERVER`, `TP_TOKEN` and `TP_ROUTE` set; it signs in, opens that
/// page, and writes its window's number and position to `TP_WINDOW_FILE` so the script can capture just
/// the window (and click in it, to test what a click does).
/// It also saves its own drawing of the window to `TP_VIEW_SHOT`, in case the runner can't capture the screen.
@MainActor
enum ScreenshotMode {
    static var isOn: Bool { ProcessInfo.processInfo.environment["TP_SERVER"] != nil }

    static func apply() async {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["TP_SERVER"].flatMap(URL.init(string:)), let token = env["TP_TOKEN"] else { return }
        AppSession.shared.debugSignIn(server: server, token: token)
        await AppSession.shared.refreshMe()
        await Favorites.shared.refresh()
        try? await Task.sleep(for: .seconds(1.5))
        if let route = env["TP_ROUTE"], !route.isEmpty { open(route) }
        try? await Task.sleep(for: .seconds(4))
        guard let window = NSApp.windows.first(where: { $0.isVisible && $0.contentView != nil && !($0 is NSPanel) }) else { return }
        window.setFrame(NSRect(x: 40, y: 40, width: 1280, height: 800), display: true)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        try? await Task.sleep(for: .seconds(1))
        if let path = env["TP_VIEW_SHOT"], let view = window.contentView?.superview ?? window.contentView,
           let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
            view.cacheDisplay(in: view.bounds, to: rep)
            try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
        }
        // "<window number> <left> <top>", the window's top-left corner in screen points from the top-left
        // of the main screen (what cliclick uses), so the script can click inside the window.
        if let path = env["TP_WINDOW_FILE"] {
            let screenTop = NSScreen.screens.first?.frame.maxY ?? window.frame.maxY
            let line = "\(window.windowNumber) \(Int(window.frame.minX)) \(Int(screenTop - window.frame.maxY))"
            try? line.write(toFile: path, atomically: true, encoding: .utf8)
        }
    }

    /// `home`, `search:<text>`, `albums`, `artists`, `songs`, `favorites`, `playlists`, `player`, `inspector`, `mini`,
    /// `album:<id>`, `artist:<id>`, `playlist:<id>`; `info:<album id>` (Get Info for its first song),
    /// `infomany:<album id>` (for all its songs), `replace:<album id>` (Find and Replace).
    static func open(_ route: String) {
        let nav = Nav.shared
        let parts = route.split(separator: ":", maxSplits: 1).map(String.init)
        let arg = parts.count > 1 ? parts[1] : ""
        switch parts[0] {
        case "search": nav.selection = .search; nav.searchText = arg
        case "albums": nav.selection = .albums
        case "artists": nav.selection = .artists
        case "songs": nav.selection = .songs
        case "favorites": nav.selection = .favorites
        case "playlists": nav.selection = .playlists
        case "playlist": nav.selection = .playlist(arg)
        case "album": nav.selection = .albums; nav.open(.album(arg))
        case "artist": nav.selection = .artists; nav.open(.artist(arg))
        case "player": nav.selection = .songs; Player.shared.shuffleAll()
        case "mini":
            nav.selection = .songs
            Player.shared.shuffleAll()
            Task {
                try? await Task.sleep(for: .seconds(2))
                MiniPlayerController.shared.show()
            }
        case "duplicates": nav.selection = .duplicates
        case "inspector": nav.selection = .songs; nav.showQueue = true; nav.inspectorTab = .info; Player.shared.shuffleAll()
        case "info", "infomany", "replace":
            nav.selection = .albums
            nav.open(.album(arg))
            Task {
                let songs = (try? await Library.album(arg).song) ?? []
                try? await Task.sleep(for: .seconds(1))
                switch parts[0] {
                case "info": nav.getInfoSongs = Array(songs.prefix(1))
                case "infomany": nav.getInfoSongs = songs
                default: nav.findReplaceSongs = songs
                }
            }
        default: nav.selection = .home
        }
    }
}
#endif
