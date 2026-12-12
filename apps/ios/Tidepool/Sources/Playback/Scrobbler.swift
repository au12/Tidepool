import Foundation

/// Tells Navidrome what's playing and what was played (it forwards to Last.fm/ListenBrainz if set up there).
/// Plays made offline are kept and sent when the connection comes back.
@MainActor
final class Scrobbler {
    static let shared = Scrobbler()

    private struct Pending: Codable { var id: String; var time: Int64 }
    private var submitted: Set<UUID> = []
    private var pending: [Pending] {
        get { (UserDefaults.standard.data(forKey: "scrobbles.pending")).flatMap { try? JSONDecoder().decode([Pending].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(Array(newValue.suffix(500))), forKey: "scrobbles.pending") }
    }

    func started(_ song: Song, entry: UUID) {
        guard AppSettings.shared.scrobble, !song.isPreview, !NetworkMonitor.shared.offline else { return }
        Task { await Library.action("scrobble", ["id": song.id, "submission": "false"]) }
    }

    func progress(_ song: Song, entry: UUID, time: Double, duration: Double) {
        guard AppSettings.shared.scrobble, !song.isPreview, !submitted.contains(entry), duration > 30 else { return }
        guard time >= min(240, duration / 2) else { return }
        submitted.insert(entry)
        let p = Pending(id: song.id, time: Int64(Date().timeIntervalSince1970 * 1000))
        if NetworkMonitor.shared.offline {
            pending.append(p)
            return
        }
        Task {
            let ok = await Library.action("scrobble", ["id": p.id, "time": String(p.time), "submission": "true"])
            if !ok { pending.append(p) }
        }
    }

    func flush() {
        let items = pending
        guard !items.isEmpty, AppSettings.shared.scrobble else { return }
        pending = []
        Task {
            var failed: [Pending] = []
            for p in items {
                let ok = await Library.action("scrobble", ["id": p.id, "time": String(p.time), "submission": "true"])
                if !ok { failed.append(p) }
            }
            if !failed.isEmpty { pending = failed + pending }
        }
    }
}
