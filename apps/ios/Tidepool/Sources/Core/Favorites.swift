import Foundation
import Observation

/// Hearts, synced with Navidrome stars.
@Observable @MainActor
final class Favorites {
    static let shared = Favorites()
    private(set) var ids: Set<String> = []
    private(set) var songs: [Song] = []

    func contains(_ id: String) -> Bool { ids.contains(id) }

    /// Hearts changed while offline, sent when the connection comes back.
    private struct PendingStar: Codable { var id: String; var param: String; var on: Bool }
    private var pending: [PendingStar] = {
        guard let d = UserDefaults.standard.data(forKey: "favorites.pending") else { return [] }
        return (try? JSONDecoder().decode([PendingStar].self, from: d)) ?? []
    }()

    private func savePending() {
        UserDefaults.standard.set(try? JSONEncoder().encode(pending), forKey: "favorites.pending")
    }

    func flushPending() {
        guard !pending.isEmpty, !NetworkMonitor.shared.offline else { return }
        let todo = pending
        Task {
            var left: [PendingStar] = []
            for p in todo {
                let ok = await Library.action(p.on ? "star" : "unstar", [p.param: p.id])
                if !ok { left.append(p) }
            }
            pending = left
            savePending()
            if left.isEmpty { await refresh() }
        }
    }

    func refresh() async {
        guard let s = try? await Library.starred() else { return }
        songs = s.song ?? []
        var all = Set((s.song ?? []).map(\.id) + (s.album ?? []).map(\.id) + (s.artist ?? []).map(\.id))
        // Keep changes that haven't reached Navidrome yet.
        for p in pending { if p.on { all.insert(p.id) } else { all.remove(p.id) } }
        ids = all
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
        if NetworkMonitor.shared.offline {
            // Remember it and tell Navidrome when we're back online.
            pending.removeAll { $0.id == id }
            pending.append(PendingStar(id: id, param: param, on: on))
            savePending()
            return
        }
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
