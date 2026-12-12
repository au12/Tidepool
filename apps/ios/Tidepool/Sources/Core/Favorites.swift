import Foundation
import Observation

/// Hearts, synced with Navidrome stars.
@Observable @MainActor
final class Favorites {
    static let shared = Favorites()
    private(set) var ids: Set<String> = []
    private(set) var songs: [Song] = []

    func contains(_ id: String) -> Bool { ids.contains(id) }

    func refresh() async {
        guard let s = try? await Library.starred() else { return }
        songs = s.song ?? []
        ids = Set((s.song ?? []).map(\.id) + (s.album ?? []).map(\.id) + (s.artist ?? []).map(\.id))
        if AppSettings.shared.autoDownloadFavorites { Downloads.shared.syncFavorites(songs) }
    }

    enum Kind { case song, album, artist }

    func toggle(_ id: String, kind: Kind = .song, song: Song? = nil) {
        let on = !ids.contains(id)
        if on { ids.insert(id) } else { ids.remove(id) }
        if kind == .song {
            if on, let song { songs.insert(song, at: 0) } else { songs.removeAll { $0.id == id } }
        }
        Haptics.tap()
        let param: String = kind == .song ? "id" : kind == .album ? "albumId" : "artistId"
        Task {
            let ok = await Library.action(on ? "star" : "unstar", [param: id])
            if !ok {
                if on { ids.remove(id) } else { ids.insert(id) }
                Toast.show("Couldn't update favorites. Check your connection.")
            } else if on, kind == .song, let song, AppSettings.shared.autoDownloadFavorites {
                Downloads.shared.download([song])
            }
        }
    }
}
