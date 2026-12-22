import Foundation
import os

/// Library songs for the player, streamed through `StreamCache`, and what to have ready after them.
@MainActor
final class SongStreams {
    static let shared = SongStreams()

    let cache: StreamCache
    /// The address and sign-in in use, for the cache's queue.
    nonisolated private static let api = OSAllocatedUnfairLock<API?>(initialState: nil)

    /// Which copy (quality) each song coming up uses. Looked up again when the network changes.
    private var picks: [String: StreamSource] = [:]
    private var pickedFor: AudioQuality?
    private var last: Plan?

    private struct Plan: Equatable {
        var current: StreamSource?
        var ahead: [StreamSource]
        var limit: Int64
        var allowed: Bool
    }

    private init() {
        let api = AppSession.shared.api
        SongStreams.api.withLock { $0 = api }
        cache = StreamCache(
            dir: SongStreams.dir,
            request: { source, ahead in
                guard let api = SongStreams.api.withLock({ $0 }) else { return nil }
                var r = URLRequest(url: api.subsonicURL("stream", source.params))
                for (k, v) in api.headers { r.setValue(v, forHTTPHeaderField: k) }
                // Lets the server put playback ahead of songs fetched for later.
                if ahead { r.setValue("download", forHTTPHeaderField: "X-Tidepool-Purpose") }
                return r
            },
            artRequest: { art in
                guard let api = SongStreams.api.withLock({ $0 }) else { return nil }
                var r = URLRequest(url: api.coverArtURL(art, size: 900))
                for (k, v) in api.headers { r.setValue(v, forHTTPHeaderField: k) }
                return r
            },
            note: { message, details in Task { @MainActor in Diagnostics.shared.note("stream", message, details) } },
            onUnreachable: { Task { @MainActor in await AppSession.shared.chooseAddress() } }
        )
    }

    nonisolated private static let dir = AppPaths.caches.appendingPathComponent("stream", isDirectory: true)

    /// The cover saved with a song that's ready on this device.
    nonisolated static func artFile(_ coverArt: String) -> URL? { StreamCache.artFile(coverArt, in: dir) }

    /// Another address, another network, or signed in as someone else: carry on over a fresh connection.
    func networkChanged() {
        let api = AppSession.shared.api
        SongStreams.api.withLock { $0 = api }
        cache.networkChanged()
    }

    nonisolated static func source(_ song: Song, _ quality: AudioQuality) -> StreamSource {
        let converted = quality.transcodes(song)
        let seconds = max(1, song.durationSeconds > 0 ? Int64(song.durationSeconds) : 240)
        let kbps = Int64(converted ? quality.bitRate ?? max(1000, song.bitRate ?? 0) : (song.bitRate ?? 0) > 0 ? song.bitRate! : 1000)
        let size: Int64? = converted ? nil : song.size
        let bytes = (size ?? 0) > 0 ? size! : seconds * kbps * 125
        var params = quality.streamParams(for: song)
        // The real end of the song is what tells a whole one from a cut off one, so no estimate.
        params["estimateContentLength"] = nil
        return StreamSource(
            key: "\(song.id).\(converted ? quality.rawValue : "raw")",
            songID: song.id,
            params: params,
            converted: converted,
            ext: quality.fileExtension(for: song),
            estimatedBytes: bytes,
            bytesPerSecond: max(1, bytes / seconds),
            art: song.coverArt
        )
    }

    /// The copy to play now: one that's (nearly) here in any quality, else a stream at the current quality.
    func pick(_ song: Song) -> StreamSource {
        let quality = AppSettings.shared.streamingQuality
        if pickedFor != quality { picks = [:]; pickedFor = quality }
        if let p = picks[song.id] { return p }
        let p = cache.best(SongStreams.source(song, quality))
        picks[song.id] = p
        return p
    }

    func loader(for song: Song) -> StreamLoader { StreamLoader(source: pick(song), cache: cache) }

    /// All of it is on this device, so it plays without a signal.
    func isReady(_ song: Song) -> Bool {
        if Downloads.shared.localFile(for: song.id) != nil { return true }
        if song.isPreview || song.isRadio { return false }
        return cache.isComplete(cache.best(SongStreams.source(song, AppSettings.shared.streamingQuality)).key)
    }

    /// Tells the cache what's playing (`source` as the player has it open) and what comes next.
    func plan(current: StreamSource?, position: Double, upcoming: [Song]) {
        let settings = AppSettings.shared
        let next = upcoming.prefix(settings.songsAhead).filter {
            !$0.isPreview && !$0.isRadio && Downloads.shared.localFile(for: $0.id) == nil
        }
        let p = Plan(current: current, ahead: next.map(pick), limit: Int64(settings.streamCacheMB) * 1_048_576,
                     allowed: !settings.offlineOnly && AppSession.shared.isSignedIn)
        if p == last { cache.moved(to: position); return }
        last = p
        if picks.count > 400 { picks = [:] }
        cache.plan(current: current, position: position, ahead: p.ahead, limitBytes: p.limit, allowed: p.allowed)
    }
}
