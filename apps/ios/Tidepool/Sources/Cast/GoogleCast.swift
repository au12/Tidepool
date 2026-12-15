import Foundation
import GoogleCast
import Observation

private struct CastKey: Decodable { var key: String; var base: String }

private let castMime: [String: String] = ["flac": "audio/flac", "mp3": "audio/mpeg", "m4a": "audio/mp4", "aac": "audio/mp4", "ogg": "audio/ogg", "opus": "audio/ogg", "wav": "audio/wav"]

/// Google Cast devices (Chromecast, Nest speakers, TVs and receivers with Chromecast built in).
/// They fetch the music straight from Tidepool with a signed link, using Google's Default Media Receiver.
@Observable @MainActor
final class GoogleCastHub: NSObject, GCKSessionManagerListener, GCKDiscoveryManagerListener {
    static let shared = GoogleCastHub()
    private(set) var devices: [GCKDevice] = []
    private(set) var connecting: String?

    static func setUp() {
        let criteria = GCKDiscoveryCriteria(applicationID: kGCKDefaultMediaReceiverApplicationID)
        let options = GCKCastOptions(discoveryCriteria: criteria)
        options.startDiscoveryAfterFirstTapOnCastButton = false
        // Tidepool's own CastVolumeButtons handle the buttons for every kind of speaker (and in the background).
        options.physicalVolumeButtonsWillControlDeviceVolume = false
        GCKCastContext.setSharedInstanceWith(options)
        let hub = GoogleCastHub.shared
        GCKCastContext.sharedInstance().sessionManager.add(hub)
        GCKCastContext.sharedInstance().discoveryManager.add(hub)
    }

    func startDiscovery() {
        let dm = GCKCastContext.sharedInstance().discoveryManager
        dm.startDiscovery()
        refreshDevices()
    }

    private func refreshDevices() {
        let dm = GCKCastContext.sharedInstance().discoveryManager
        devices = (0..<dm.deviceCount).map { dm.device(at: $0) }
    }

    func connect(_ device: GCKDevice) {
        guard Player.shared.hasQueue else {
            Toast.show("Play something first, then pick \(device.friendlyName ?? "the device").")
            return
        }
        if let cur = Player.shared.remote as? GoogleCastPlayback, cur.session.device.deviceID == device.deviceID { return }
        connecting = device.deviceID
        GCKCastContext.sharedInstance().sessionManager.startSession(with: device)
    }

    private func attach(_ session: GCKCastSession) {
        connecting = nil
        if let cur = Player.shared.remote as? GoogleCastPlayback, cur.session === session { return }
        Player.shared.cast(to: GoogleCastPlayback(session: session))
    }

    // MARK: GCKDiscoveryManagerListener

    nonisolated func didUpdateDeviceList() {
        MainActor.assumeIsolated { refreshDevices() }
    }

    // MARK: GCKSessionManagerListener

    nonisolated func sessionManager(_ sessionManager: GCKSessionManager, didStart session: GCKCastSession) {
        MainActor.assumeIsolated { attach(session) }
    }

    nonisolated func sessionManager(_ sessionManager: GCKSessionManager, didResumeCastSession session: GCKCastSession) {
        MainActor.assumeIsolated { attach(session) }
    }

    nonisolated func sessionManager(_ sessionManager: GCKSessionManager, didFailToStart session: GCKCastSession, withError error: Error) {
        MainActor.assumeIsolated {
            connecting = nil
            Toast.show("Couldn’t connect: \(error.localizedDescription)")
        }
    }

    nonisolated func sessionManager(_ sessionManager: GCKSessionManager, didEnd session: GCKCastSession, withError error: Error?) {
        MainActor.assumeIsolated {
            connecting = nil
            if let cur = Player.shared.remote as? GoogleCastPlayback, cur.session === session {
                cur.detach()
                Player.shared.remoteLost(cur, message: nil)
            }
        }
    }
}

/// Plays the queue on a Google Cast device as a Cast queue, so it moves from song to song on its own.
@MainActor
final class GoogleCastPlayback: NSObject, RemotePlayback, GCKRemoteMediaClientListener {
    let session: GCKCastSession
    var name: String { session.device.friendlyName ?? "Chromecast" }
    private var key: CastKey?
    private var sent: [String] = []
    private var ticker: Task<Void, Never>?
    private var ending = false

    init(session: GCKCastSession) {
        self.session = session
        super.init()
        session.remoteMediaClient?.add(self)
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                self?.report()
            }
        }
    }

    private var client: GCKRemoteMediaClient? { session.remoteMediaClient }

    var deviceVolume: Double? { Double(session.currentDeviceVolume) }
    func setDeviceVolume(_ level: Double) { session.setDeviceVolume(Float(level)) }

    private func castKey() async -> CastKey? {
        if let key { return key }
        key = try? await AppSession.shared.api.send(CastKey.self, "/api/cast/key")
        return key
    }

    private func item(_ s: Song, _ k: CastKey) -> GCKMediaQueueItem? {
        let suffix = (s.suffix ?? "").lowercased()
        let original = castMime[suffix] != nil
        let enc = { (x: String) in x.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? x }
        guard let url = URL(string: "\(k.base)/api/cast/s/\(enc(k.key))/\(enc(s.id))/\(original ? "original.\(suffix)" : "320.mp3")") else { return nil }
        let meta = GCKMediaMetadata(metadataType: .musicTrack)
        meta.setString(s.title, forKey: kGCKMetadataKeyTitle)
        if let a = s.artist { meta.setString(a, forKey: kGCKMetadataKeyArtist) }
        if let a = s.album { meta.setString(a, forKey: kGCKMetadataKeyAlbumTitle) }
        if let c = s.coverArt, let art = URL(string: "\(k.base)/api/cast/a/\(enc(k.key))/\(enc(c))/600.jpg") {
            meta.addImage(GCKImage(url: art, width: 600, height: 600))
        }
        let info = GCKMediaInformationBuilder(contentURL: url)
        info.streamType = .buffered
        info.contentType = original ? castMime[suffix]! : "audio/mpeg"
        info.metadata = meta
        info.streamDuration = TimeInterval(s.duration ?? 0)
        info.customData = ["songId": s.id]
        let q = GCKMediaQueueItemBuilder()
        q.mediaInformation = info.build()
        q.autoplay = true
        q.preloadTime = 20
        return q.build()
    }

    private func castable(_ queue: [Song], _ index: Int) -> (songs: [Song], index: Int)? {
        let songs = queue.filter { !$0.isPreview }
        guard !songs.isEmpty else { return nil }
        let at = queue.indices.contains(index) && !queue[index].isPreview
            ? queue[..<index].filter { !$0.isPreview }.count
            : min(songs.count - 1, queue[..<min(index, queue.count)].filter { !$0.isPreview }.count)
        return (songs, at)
    }

    func load(queue: [Song], index: Int, position: Double) {
        guard let c = castable(queue, index) else {
            Toast.show("Only songs in your library can play on \(name).")
            return
        }
        let ids = c.songs.map(\.id)
        if ids == sent, let client, client.mediaQueue.itemCount == UInt(ids.count) {
            let itemID = client.mediaQueue.itemID(at: UInt(c.index))
            if itemID != kGCKMediaQueueInvalidItemID {
                client.queueJumpToItem(withID: itemID)
                if position > 1 { seek(to: position) }
                return
            }
        }
        sent = ids
        Task {
            guard let k = await castKey(), let client else {
                Toast.show("Couldn’t reach Tidepool to start \(name).")
                return
            }
            let items = c.songs.compactMap { item($0, k) }
            let qd = GCKMediaQueueDataBuilder(queueType: .generic)
            qd.items = items
            qd.startIndex = UInt(c.index)
            let req = GCKMediaLoadRequestDataBuilder()
            req.queueData = qd.build()
            req.autoplay = NSNumber(value: true)
            req.startTime = position > 1 ? position : 0
            client.loadMedia(with: req.build())
        }
    }

    func queueChanged(queue: [Song], index: Int) {
        guard let c = castable(queue, index), let client, let k = key else { return }
        let ids = c.songs.map(\.id)
        guard ids != sent else { return }
        let mq = client.mediaQueue
        let current = client.mediaStatus?.currentItemID ?? kGCKMediaQueueInvalidItemID
        let curIndex = current == kGCKMediaQueueInvalidItemID ? -1 : mq.indexOfItem(withID: current)
        guard curIndex >= 0, sent.indices.contains(curIndex), ids.indices.contains(c.index), sent[curIndex] == ids[c.index] else {
            // The current song moved or went away: start the new queue from where we are.
            load(queue: queue, index: index, position: client.approximateStreamPosition())
            return
        }
        // Replace everything after the current song; it keeps playing without a hiccup.
        let after = (curIndex + 1..<Int(mq.itemCount)).map { NSNumber(value: mq.itemID(at: UInt($0))) }
        if !after.isEmpty { client.queueRemoveItems(withIDs: after) }
        let upcoming = c.songs[(c.index + 1)...].compactMap { item($0, k) }
        if !upcoming.isEmpty { client.queueInsert(Array(upcoming), beforeItemWithID: kGCKMediaQueueInvalidItemID) }
        sent = Array(ids[...c.index]) + c.songs[(c.index + 1)...].map(\.id)
    }

    func resume() { client?.play() }
    func pause() { client?.pause() }

    func seek(to seconds: Double) {
        let o = GCKMediaSeekOptions()
        o.interval = seconds
        o.resumeState = .unchanged
        client?.seek(with: o)
    }

    /// The session ended on its own: stop reporting.
    func detach() {
        ticker?.cancel()
        client?.remove(self)
    }

    func end() {
        guard !ending else { return }
        ending = true
        detach()
        GCKCastContext.sharedInstance().sessionManager.endSessionAndStopCasting(true)
    }

    private func report() {
        guard !ending, let client, let st = client.mediaStatus else { return }
        let info = st.mediaInformation
        var songId = (info?.customData as? [String: Any])?["songId"] as? String
        if songId == nil, let path = info?.contentURL?.pathComponents, path.count >= 2 {
            songId = path[path.count - 2].removingPercentEncoding
        }
        let playing = st.playerState == .playing || st.playerState == .buffering || st.playerState == .loading
        let duration = info?.streamDuration ?? 0
        let pos = client.approximateStreamPosition()
        let dur: Double? = duration > 0 && duration.isFinite ? duration : nil
        Player.shared.remoteUpdate(self, songId: songId, position: pos, duration: dur, playing: playing, volume: Double(session.currentDeviceVolume))
    }

    nonisolated func remoteMediaClient(_ client: GCKRemoteMediaClient, didUpdate mediaStatus: GCKMediaStatus?) {
        MainActor.assumeIsolated { report() }
    }
}
