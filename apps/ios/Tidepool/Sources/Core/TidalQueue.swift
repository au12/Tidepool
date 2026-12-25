import Foundation

/// Turns a list of Tidal songs (an album on Tidal, search results, Discover picks) into a queue the
/// player can run straight through: your library copy where you have the song, a full-length preview
/// for the rest. When one ends the next starts (gapless, through AVQueuePlayer), and Back restarts it.
/// Shared by the iPhone and Mac apps.
@MainActor
enum TidalQueue {
    /// The most songs put in one queue (the server signs at most 200 links in one go).
    static let limit = 200

    /// Songs for `tracks`, in the same order. Songs that can't play are left out.
    static func songs(for tracks: [TPTrack]) async -> [Song] {
        let api = AppSession.shared.api
        var seen = Set<String>()
        let list = tracks
            .filter { canPlay($0) && seen.insert($0.id).inserted }
            .prefix(limit)

        // Library copies, fetched side by side.
        let libraryIDs = list.compactMap { libraryID($0) }
        var library: [String: Song] = [:]
        if !libraryIDs.isEmpty {
            await withTaskGroup(of: (String, Song?).self) { group in
                for id in libraryIDs {
                    group.addTask { (id, try? await api.subsonic(SongBody.self, "getSong", ["id": id]).song) }
                }
                for await (id, song) in group { if let song { library[id] = song } }
            }
        }

        // One request signs every preview link (library songs too, in case their copy won't load).
        let previewIDs = list.filter { $0.streamable && library[libraryID($0) ?? ""] == nil }.map(\.id)
        let links = await signed(previewIDs, api: api)

        return list.compactMap { t in
            if let id = libraryID(t), let song = library[id] { return song }
            guard let url = links[t.id] else { return nil }
            return preview(t, url: url)
        }
    }

    /// Plays `track` with the songs around it from `queue` (an album, search results), so the next
    /// one starts when it ends. `position` starts the first song part way in.
    static func play(_ track: TPTrack, queue: [TPTrack], context: String, position: Double? = nil) {
        Task {
            var list = queue
            if !list.contains(where: { $0.id == track.id }) { list = [track] + list }
            guard canPlay(track) else { Toast.show("This song can't be previewed."); return }
            // Keep the queue around the tapped song when the list is longer than one queue can hold.
            if list.count > limit, let i = list.firstIndex(where: { $0.id == track.id }) {
                let from = max(0, min(i - limit / 4, list.count - limit))
                list = Array(list[from..<(from + limit)])
            }
            let songs = await songs(for: list)
            guard let start = songs.firstIndex(where: { matches($0, track) }) else {
                Toast.show("This song can't be played right now.")
                return
            }
            if let position, position > 0 {
                Player.shared.play(songs, startAt: start, context: context, position: position, force: true)
            } else {
                Player.shared.play(songs, startAt: start, context: context)
            }
        }
    }

    /// Whether a song from this Tidal track is the one the player holds.
    static func matches(_ song: Song, _ track: TPTrack) -> Bool {
        song.id == "tidal-\(track.id)" || (libraryID(track).map { $0 == song.id } ?? false)
    }

    /// Your library's copy of a Tidal song, enough of it for playlist actions.
    static func libraryCopy(_ t: TPTrack) -> Song? {
        libraryID(t).map { Song(id: $0, title: t.fullTitle) }
    }

    private static func canPlay(_ t: TPTrack) -> Bool { t.streamable || libraryID(t) != nil }

    private static func libraryID(_ t: TPTrack) -> String? {
        t.lib?.state == "full" ? t.lib?.navidromeId : nil
    }

    private static func preview(_ t: TPTrack, url: String) -> Song {
        var s = Song(id: "tidal-\(t.id)", title: t.fullTitle)
        s.album = t.album?.title
        s.artist = t.artistLine
        s.duration = t.duration
        s.externalURL = url
        s.imageRef = t.album?.cover
        return s
    }

    private struct Signed: Decodable { var urls: [String: String] }

    private static func signed(_ ids: [String], api: API) async -> [String: String] {
        guard !ids.isEmpty else { return [:] }
        if let r = try? await api.send(Signed.self, "/api/preview/sign", query: ["ids": ids.joined(separator: ",")]) {
            return r.urls
        }
        // A server from before 3.5.1: sign them one by one.
        var out: [String: String] = [:]
        await withTaskGroup(of: (String, String?).self) { group in
            for id in ids {
                group.addTask { (id, try? await api.send(TPSignedURL.self, "/api/preview/sign/\(id)").url) }
            }
            for await (id, url) in group { if let url { out[id] = url } }
        }
        return out
    }
}
