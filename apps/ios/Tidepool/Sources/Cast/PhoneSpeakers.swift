import Foundation

private struct MediaRequest: Encodable { var ids: [String]; var sinks: [String] }
private struct CastMedia: Decodable { var id: String; var uri: String; var meta: String; var duration: Double? }
private struct MediaAnswer: Decodable { var items: [CastMedia] }
private struct FoundBody: Encodable { var locations: [String] }
struct FoundAnswer: Decodable {
    struct Speaker: Decodable { var location: String; var udn: String; var id: String }
    var reachable: [Speaker]
    var unreachable: [String]
}

/// Plays the queue on a renderer this device drives itself: one Tidepool's server can't reach (a
/// friend's house, a hotel). Tidepool still serves the songs through signed links on the address
/// the app uses, so it works from anywhere; the app tells the renderer what to play, lines up the
/// next song for gapless playback and follows it. The phone has to stay on the same network.
@MainActor
final class PhoneSpeakerPlayback: RemotePlayback {
    let renderer: PhoneRenderer
    var name: String { renderer.name }
    private(set) var volume: Int?
    private var volumeSend: Task<Void, Never>?
    private var queue: [Song] = []
    private var index = 0
    private var currentURI: String?
    private var nextURI: String?
    private var nextIndex: Int?
    private var loadToken = 0
    private var loading = false
    private var wasPlaying = false
    private var userStopped = false
    private var lastPos = 0.0
    private var duration = 0.0
    private var polls = 0
    private var failures = 0
    private var poll: Task<Void, Never>?
    private var media: [String: CastMedia] = [:]

    init(renderer: PhoneRenderer) {
        self.renderer = renderer
    }

    private var api: API { AppSession.shared.api }

    private func id(at i: Int) -> String? {
        guard queue.indices.contains(i), !queue[i].isPreview else { return nil }
        return queue[i].id
    }

    private func mediaAt(_ i: Int) async throws -> CastMedia? {
        guard let id = id(at: i) else { return nil }
        if let m = media[id] { return m }
        let ids = [id, self.id(at: i + 1)].compactMap { $0 }
        let r = try await api.send(MediaAnswer.self, "/api/cast/media", method: "POST", body: MediaRequest(ids: Array(Set(ids)), sinks: renderer.sinks))
        for m in r.items { media[m.id] = m }
        if media.count > 200 { media.removeAll() }
        return media[id]
    }

    func load(queue: [Song], index: Int, position: Double) {
        self.queue = queue
        start(index, position: position)
    }

    private func start(_ i: Int, position: Double = 0) {
        loadToken += 1
        let token = loadToken
        var at = max(0, min(i, queue.count - 1))
        while at < queue.count, id(at: at) == nil { at += 1 }
        guard at < queue.count else {
            Toast.show("Only songs in your library can play on \(name).")
            return
        }
        index = at
        nextURI = nil
        nextIndex = nil
        wasPlaying = false
        userStopped = false
        lastPos = 0
        loading = true
        report(position: position, playing: true)
        Task {
            do {
                guard let m = try await mediaAt(at) else { throw UpnpFault(message: "Couldn’t get that song from Tidepool.") }
                guard token == loadToken else { return }
                duration = m.duration ?? queue[at].durationSeconds
                currentURI = m.uri
                _ = try? await PhoneUpnp.av(renderer, "Stop")
                try await PhoneUpnp.av(renderer, "SetAVTransportURI", [("CurrentURI", m.uri), ("CurrentURIMetaData", m.meta)])
                var last: Error?
                for _ in 0..<8 {
                    guard token == loadToken else { return }
                    do {
                        try await PhoneUpnp.av(renderer, "Play", [("Speed", "1")])
                        last = nil
                        break
                    } catch {
                        last = error
                        try? await Task.sleep(for: .milliseconds(2500)) // 701 while waking up
                    }
                }
                if let last { throw last }
                if position > 2 {
                    try? await Task.sleep(for: .milliseconds(800))
                    _ = try? await PhoneUpnp.av(renderer, "Seek", [("Unit", "REL_TIME"), ("Target", PhoneUpnp.hms(position))])
                }
                guard token == loadToken else { return }
                loading = false
            } catch {
                guard token == loadToken else { return }
                loading = false
                Toast.show("Couldn’t play on \(name): \(error.localizedDescription)")
                report(position: position, playing: false)
            }
        }
        startPolling()
    }

    private func report(position: Double, playing: Bool) {
        let songId = queue.indices.contains(index) ? queue[index].id : nil
        let level: Double? = volumeSend == nil ? volume.map { Double($0) / 100 } : nil
        Player.shared.remoteUpdate(self, songId: songId, position: position, duration: duration > 0 ? duration : nil, playing: playing, volume: level)
    }

    func queueChanged(queue: [Song], index: Int) {
        let current = self.queue.indices.contains(self.index) ? self.queue[self.index].id : nil
        self.queue = queue
        nextURI = nil
        nextIndex = nil
        if queue.indices.contains(index), queue[index].id == current { self.index = index } else { start(index) }
    }

    func resume() {
        if currentURI == nil || (!wasPlaying && !loading && userStopped) { start(index, position: Player.shared.currentTime); return }
        userStopped = false
        Task { _ = try? await PhoneUpnp.av(renderer, "Play", [("Speed", "1")]) }
    }

    func pause() {
        Task {
            do { try await PhoneUpnp.av(renderer, "Pause") } catch {
                userStopped = true
                _ = try? await PhoneUpnp.av(renderer, "Stop")
            }
        }
    }

    func seek(to seconds: Double) {
        lastPos = seconds
        Task { _ = try? await PhoneUpnp.av(renderer, "Seek", [("Unit", "REL_TIME"), ("Target", PhoneUpnp.hms(seconds))]) }
    }

    var deviceVolume: Double? { renderer.renderingControl == nil ? nil : volume.map { Double($0) / 100 } }

    func setDeviceVolume(_ level: Double) {
        guard renderer.renderingControl != nil else { return }
        volume = Int((min(1, max(0, level)) * 100).rounded())
        guard volumeSend == nil else { return }
        volumeSend = Task { [weak self] in
            var last = -1
            while let self, let want = self.volume, want != last, !Task.isCancelled {
                last = want
                _ = try? await PhoneUpnp.rc(self.renderer, "SetVolume", [("DesiredVolume", String(want))])
                try? await Task.sleep(for: .milliseconds(120))
            }
            self?.volumeSend = nil
        }
    }

    func end() {
        poll?.cancel()
        poll = nil
        loadToken += 1
        let r = renderer
        Task.detached { _ = try? await PhoneUpnp.av(r, "Stop") }
    }

    private func startPolling() {
        guard poll == nil else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                let playing = Player.shared.isPlaying
                try? await Task.sleep(for: .seconds(playing ? 1 : 3))
                guard let self, !Task.isCancelled else { return }
                if self.loading { continue }
                do {
                    let ti = try await PhoneUpnp.av(self.renderer, "GetTransportInfo")
                    let pi = try await PhoneUpnp.av(self.renderer, "GetPositionInfo")
                    self.failures = 0
                    if self.polls % 5 == 0, self.renderer.renderingControl != nil, self.volumeSend == nil,
                       let v = try? await PhoneUpnp.rc(self.renderer, "GetVolume")["CurrentVolume"].flatMap({ Int($0) }) {
                        self.volume = v
                    }
                    self.polls += 1
                    await self.follow(ti["CurrentTransportState"] ?? "", pi["TrackURI"] ?? "", PhoneUpnp.parseHms(pi["RelTime"]), PhoneUpnp.parseHms(pi["TrackDuration"]))
                } catch {
                    self.failures += 1
                    if self.failures >= 8 {
                        Player.shared.remoteLost(self, message: "Lost touch with \(self.name).")
                        self.poll = nil
                        return
                    }
                }
            }
        }
    }

    private func same(_ a: String, _ b: String) -> Bool {
        if a == b { return true }
        let x = a.replacingOccurrences(of: "&amp;", with: "&").removingPercentEncoding
        let y = b.replacingOccurrences(of: "&amp;", with: "&").removingPercentEncoding
        return x != nil && x == y
    }

    private func prepareNext(position: Double) async {
        guard renderer.canNext, nextURI == nil, position >= 3 else { return }
        var n = index + 1
        while n < queue.count, id(at: n) == nil { n += 1 }
        guard n < queue.count, let m = try? await mediaAt(n) else { return }
        if (try? await PhoneUpnp.av(renderer, "SetNextAVTransportURI", [("NextURI", m.uri), ("NextURIMetaData", m.meta)])) != nil {
            nextURI = m.uri
            nextIndex = n
        }
    }

    private func follow(_ t: String, _ track: String, _ rel: Double, _ dur: Double) async {
        if let nu = nextURI, let ni = nextIndex, !track.isEmpty, same(track, nu) {
            index = ni
            currentURI = nu
            nextURI = nil
            nextIndex = nil
            lastPos = 0
            duration = queue.indices.contains(ni) ? queue[ni].durationSeconds : 0
        } else if !track.isEmpty, let cur = currentURI, !same(track, cur), t == "PLAYING" {
            Player.shared.remoteLost(self, message: "Something else is playing on \(name) now.")
            poll?.cancel()
            poll = nil
            return
        }
        switch t {
        case "PLAYING":
            wasPlaying = true
            lastPos = rel
            if dur > 0 { duration = dur }
            report(position: rel, playing: true)
            await prepareNext(position: rel)
        case "PAUSED_PLAYBACK":
            report(position: rel > 0 ? rel : lastPos, playing: false)
        case "STOPPED", "NO_MEDIA_PRESENT":
            if wasPlaying, !userStopped, duration > 0, lastPos >= duration - 6 {
                var n = index + 1
                while n < queue.count, id(at: n) == nil { n += 1 }
                if n < queue.count { start(n) } else { wasPlaying = false; report(position: 0, playing: false) }
                return
            }
            report(position: lastPos, playing: false)
        default:
            break
        }
    }
}

extension CastHub {
    /// Look for speakers from this device (SSDP on its own network, the way Tempus does). Tidepool
    /// keeps the ones its server can reach, which then play through the server and keep going with
    /// the phone locked; this device plays to the rest itself. Nothing to type in.
    func lookAround() async {
        guard !looking else { return }
        looking = true
        defer { looking = false }
        let found = await PhoneUpnp.discover()
        guard !found.isEmpty else { phoneSpeakers = []; return }
        let answer = try? await AppSession.shared.api.send(FoundAnswer.self, "/api/cast/found", method: "POST", body: FoundBody(locations: found.map(\.location)))
        if let answer, !answer.reachable.isEmpty { await refresh() }
        let serverUDNs = Set(speakers.compactMap(\.udn).filter { !$0.isEmpty })
        let reachable = Set(answer?.reachable.map(\.location) ?? [])
        phoneSpeakers = found.filter { !reachable.contains($0.location) && !serverUDNs.contains($0.udn) }
    }

    func play(on renderer: PhoneRenderer) {
        let p = Player.shared
        if let cur = p.remote as? PhoneSpeakerPlayback, cur.renderer.id == renderer.id { return }
        guard p.hasQueue else {
            Toast.show("Play something first, then pick \(renderer.name).")
            return
        }
        p.cast(to: PhoneSpeakerPlayback(renderer: renderer))
    }
}
