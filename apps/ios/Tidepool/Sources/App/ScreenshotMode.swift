#if DEBUG
import SwiftUI

/// Screenshots in CI (`.github/workflows/screens.yml`). Debug builds only: the workflow launches the app
/// with `TP_SERVER`, `TP_TOKEN` and `TP_ROUTE` set, and it signs in and opens that page by itself.
@MainActor
enum ScreenshotMode {
    static func apply() async {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["TP_SERVER"].flatMap(URL.init(string:)), let token = env["TP_TOKEN"] else { return }
        AppSession.shared.debugSignIn(server: server, token: token)
        await AppSession.shared.refreshMe()
        ThemeStore.shared.apply()
        guard let route = env["TP_ROUTE"], !route.isEmpty else { return }
        try? await Task.sleep(for: .seconds(1.5))
        open(route)
    }

    /// `home`, `search`, `library`, `discover`, `settings`, `player`, `playing` (Home with music playing), `album:<id>`, `artist:<id>`, `playlist:<id>`,
    /// `showin:<song id>` (Show in Playlist), `removefrom:<song id>` (Remove from Playlist).
    static func open(_ route: String) {
        let router = Router.shared
        let parts = route.split(separator: ":", maxSplits: 1).map(String.init)
        let arg = parts.count > 1 ? parts[1] : ""
        switch parts[0] {
        case "search": router.tab = .search
        case "library": router.tab = .library
        case "discover": router.tab = .discover
        case "settings": router.tab = .home; router.go(.settings)
        case "album": router.tab = .library; router.go(.album(arg))
        case "artist": router.tab = .library; router.go(.artist(arg))
        case "playlist": router.tab = .library; router.go(.playlist(arg))
        case "showin", "removefrom", "songs":
            router.tab = .library
            router.go(.songs)
            guard !arg.isEmpty else { break }
            Task {
                guard let song = try? await AppSession.shared.api.subsonic(SongBody.self, "getSong", ["id": arg]).song else { return }
                try? await Task.sleep(for: .seconds(1))
                if parts[0] == "showin" { PlaylistActions.showPlaylists(of: song) } else { PlaylistActions.removeFromPlaylists(song) }
            }
        case "playing":
            router.tab = .home
            Player.shared.shuffleAll()
        case "player":
            Task {
                Player.shared.shuffleAll()
                try? await Task.sleep(for: .seconds(3))
                router.showPlayer = true
            }
        default: router.tab = .home
        }
    }
}
#endif
