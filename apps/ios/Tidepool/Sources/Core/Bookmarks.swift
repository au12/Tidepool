import Foundation

/// Resume long tracks: audiobooks, DJ mixes and long live recordings pick up where they stopped.
/// Positions are Navidrome bookmarks, so they follow the person to the web and their other devices,
/// with a local copy for when we're offline.
@MainActor
final class Bookmarks {
    static let shared = Bookmarks()
    /// Songs this long (seconds) or longer remember their place.
    static let minimumLength = 600

    private var positions: [String: Double]
    private var lastSent: [String: Double] = [:]
    private static let key = "bookmarks.positions"

    private init() {
        positions = (UserDefaults.standard.dictionary(forKey: Bookmarks.key) as? [String: Double]) ?? [:]
    }

    static func qualifies(_ song: Song) -> Bool {
        (song.duration ?? 0) >= minimumLength && !song.isPreview && !song.isRadio
    }

    /// Fetches the bookmarks saved from other devices.
    func refresh() async {
        guard !NetworkMonitor.shared.offline,
              let list = try? await AppSession.shared.api.subsonic(BookmarksBody.self, "getBookmarks").bookmarks?.bookmark else { return }
        var next: [String: Double] = [:]
        for b in list { next[b.entry.id] = Double(b.position) / 1000 }
        positions = next
        persist()
    }

    /// Where to start this song, if it was left part way through.
    func position(for song: Song) -> Double? {
        guard Bookmarks.qualifies(song), let p = positions[song.id], p > 30, p < song.durationSeconds - 30 else { return nil }
        return p
    }

    func save(_ song: Song, at seconds: Double) {
        guard Bookmarks.qualifies(song), seconds > 30, seconds < song.durationSeconds - 30 else { return }
        if let last = lastSent[song.id], abs(last - seconds) < 5 { return }
        lastSent[song.id] = seconds
        positions[song.id] = seconds
        persist()
        let id = song.id
        Task { await Library.action("createBookmark", ["id": id, "position": String(Int(seconds * 1000))]) }
    }

    /// The song was finished: next time it starts from the top.
    func forget(_ song: Song) {
        guard positions[song.id] != nil else { return }
        positions[song.id] = nil
        lastSent[song.id] = nil
        persist()
        let id = song.id
        Task { await Library.action("deleteBookmark", ["id": id]) }
    }

    private func persist() {
        UserDefaults.standard.set(positions, forKey: Bookmarks.key)
    }
}
