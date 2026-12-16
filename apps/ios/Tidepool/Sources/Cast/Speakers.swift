import Foundation
import Observation

/// A UPnP/DLNA speaker or receiver (a Denon, Sonos in DLNA mode, a smart TV...) that an admin
/// added in Tidepool. Tidepool's server drives it, so it keeps playing with the phone locked.
struct CastDevice: Codable, Identifiable, Hashable, Sendable {
    struct Busy: Codable, Hashable, Sendable { var username: String; var mine: Bool }
    var id: String
    var name: String
    /// The renderer's UPnP identity (newer servers), to match what this device finds itself.
    var udn: String?
    var manufacturer: String
    var model: String
    var host: String
    var canNext: Bool
    var hasVolume: Bool
    var busy: Busy?
    /// receiver, tv or speaker (older servers don't say).
    var icon: String?
    var canPowerOff: Bool?
    /// never, woken or always: what happens to the receiver when casting stops.
    var powerOff: String?

    /// SF Symbol for the Play on lists.
    var symbol: String {
        switch icon {
        case "receiver": return "hifireceiver"
        case "tv": return "tv"
        default: return "hifispeaker"
        }
    }

    /// The receiver will switch to standby when casting stops.
    var switchesOff: Bool { canPowerOff == true && powerOff != "never" }
}

struct CastState: Codable, Sendable {
    var deviceId: String
    var deviceName: String
    /// loading, playing, paused, stopped, ended, error
    var state: String
    var queue: [String]
    var index: Int
    var songId: String?
    var position: Double
    var duration: Double
    var volume: Int?
    var error: String?
    var at: Double
}

private struct StateEnvelope: Decodable { var state: CastState? }
private struct PlayBody: Encodable { var queue: [String]; var index: Int; var position: Double? }
private struct QueueBody: Encodable { var queue: [String]; var index: Int }
private struct ControlBody: Encodable { var action: String; var value: Double? }
private struct ScanBody: Encodable {}

/// Plays the queue on a speaker through `/api/cast/devices/:id`. Tidepool fetches the music,
/// handles gapless hand-offs, waking the receiver from standby, and scrobbling.
@MainActor
final class SpeakerPlayback: RemotePlayback {
    let device: CastDevice
    var name: String { device.name }
    private(set) var volume: Int?
    private var volumeSend: Task<Void, Never>?
    private var sent: [String] = []
    private var poll: Task<Void, Never>?
    private var quietUntil = Date.distantPast
    private var missing = 0

    init(device: CastDevice) {
        self.device = device
    }

    private var api: API { AppSession.shared.api }
    private var path: String { "/api/cast/devices/\(device.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? device.id)" }

    /// Navidrome songs only: Discover previews can't go to a speaker.
    private func castable(_ queue: [Song], _ index: Int) -> (ids: [String], index: Int)? {
        var ids: [String] = []
        var at = -1
        for (i, s) in queue.enumerated() where !s.isPreview {
            if i == index { at = ids.count }
            ids.append(s.id)
        }
        if at < 0 {
            if ids.isEmpty { return nil }
            at = min(ids.count - 1, queue[..<index].filter { !$0.isPreview }.count)
        }
        return (ids, at)
    }

    private func control(_ action: String, _ value: Double? = nil) async {
        quietUntil = Date().addingTimeInterval(1.5)
        do {
            let r = try await api.send(StateEnvelope.self, "\(path)/control", method: "POST", body: ControlBody(action: action, value: value))
            if let st = r.state { apply(st) }
        } catch {
            Toast.show(error.localizedDescription)
        }
    }

    private func send(_ action: String, _ value: Double? = nil) {
        Task { await control(action, value) }
    }

    func load(queue: [Song], index: Int, position: Double) {
        guard let c = castable(queue, index) else {
            Toast.show("Only songs in your library can play on \(name).")
            return
        }
        if c.ids == sent {
            Task {
                await control("index", Double(c.index))
                if position > 1 { await control("seek", position) }
            }
            return
        }
        sent = c.ids
        quietUntil = Date().addingTimeInterval(3)
        Task {
            do {
                let r = try await api.send(StateEnvelope.self, "\(path)/play", method: "POST", body: PlayBody(queue: c.ids, index: c.index, position: position > 1 ? position : nil))
                if let st = r.state { apply(st) }
            } catch {
                Player.shared.remoteLost(self, message: "Couldn’t play on \(name): \(error.localizedDescription)")
                stopPolling()
            }
        }
        startPolling()
    }

    func queueChanged(queue: [Song], index: Int) {
        guard let c = castable(queue, index) else { return }
        sent = c.ids
        Task { _ = try? await api.send(StateEnvelope.self, "\(path)/queue", method: "POST", body: QueueBody(queue: c.ids, index: c.index)) }
    }

    func resume() { send("play") }
    func pause() { send("pause") }
    func seek(to seconds: Double) { send("seek", seconds) }

    var deviceVolume: Double? { device.hasVolume ? volume.map { Double($0) / 100 } : nil }

    /// Buttons and sliders send many steps: send the newest one, a few times a second at most.
    func setDeviceVolume(_ level: Double) {
        guard device.hasVolume else { return }
        let v = Int((min(1, max(0, level)) * 100).rounded())
        volume = v
        guard volumeSend == nil else { return }
        volumeSend = Task { [weak self] in
            var last = -1
            while let self, let want = self.volume, want != last, !Task.isCancelled {
                last = want
                await self.control("volume", Double(want))
                try? await Task.sleep(for: .milliseconds(120))
            }
            self?.volumeSend = nil
        }
    }

    func end() {
        stopPolling()
        Task { _ = try? await api.send(StateEnvelope.self, "\(path)/control", method: "POST", body: ControlBody(action: "stop", value: nil)) }
    }

    /// Join what this person is already playing on the speaker (after the app restarted).
    func rejoin() async -> Bool {
        guard let r = try? await api.send(StateEnvelope.self, "\(path)/state"), let st = r.state, ["playing", "paused", "loading"].contains(st.state) else { return false }
        sent = st.queue
        startPolling()
        return true
    }

    private func startPolling() {
        guard poll == nil else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                if Date() >= self.quietUntil, let r = try? await self.api.send(StateEnvelope.self, "\(self.path)/state") {
                    if let st = r.state { self.missing = 0; self.apply(st) } else { self.missing += 1 }
                    if self.missing >= 3 {
                        Player.shared.remoteLost(self, message: nil)
                        self.stopPolling()
                        return
                    }
                }
                let playing = Player.shared.isPlaying
                try? await Task.sleep(for: .seconds(playing ? 1 : 3))
            }
        }
    }

    private func stopPolling() {
        poll?.cancel()
        poll = nil
    }

    private func apply(_ st: CastState) {
        if st.queue != sent, !sent.isEmpty, st.songId.map({ !sent.contains($0) }) ?? false {
            Player.shared.remoteLost(self, message: "Someone else is playing on \(name) now.")
            stopPolling()
            return
        }
        // Don't let an older answer undo a volume change that is still on its way.
        if volumeSend == nil { volume = st.volume }
        if st.state == "error", let e = st.error { Toast.show(e) }
        let playing = st.state == "playing" || st.state == "loading"
        // Run the clock forward from the server's snapshot.
        var pos = st.position
        if st.state == "playing" { pos += max(0, Date().timeIntervalSince1970 * 1000 - st.at) / 1000 }
        let level: Double? = volumeSend == nil ? st.volume.map { Double($0) / 100 } : nil
        Player.shared.remoteUpdate(self, songId: st.songId, position: pos, duration: st.duration > 0 ? st.duration : nil, playing: playing, volume: level)
        if st.state == "ended" || st.state == "stopped" { Player.shared.remoteUpdate(self, songId: nil, position: pos, duration: nil, playing: false) }
    }
}

/// Speakers, Google Cast devices and where the music is playing now, for the "Play on" sheet.
@Observable @MainActor
final class CastHub {
    static let shared = CastHub()
    private(set) var speakers: [CastDevice] = []
    private(set) var loading = false
    private(set) var error: String?

    private(set) var scanning = false
    /// Renderers this device found that Tidepool's server can't reach: the app plays to these itself.
    var phoneSpeakers: [PhoneRenderer] = []
    var looking = false

    func refresh() async {
        loading = true
        defer { loading = false }
        do {
            speakers = try await AppSession.shared.api.send([CastDevice].self, "/api/cast/devices")
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Ask Tidepool to look for speakers now (a few seconds). New ones show up for everyone.
    func scan() async {
        guard !scanning else { return }
        scanning = true
        defer { scanning = false }
        if let list = try? await AppSession.shared.api.send([CastDevice].self, "/api/cast/scan", method: "POST", body: ScanBody()) {
            speakers = list
            error = nil
        }
    }

    func play(on device: CastDevice) {
        let p = Player.shared
        if let cur = p.remote as? SpeakerPlayback, cur.device.id == device.id { return }
        guard p.hasQueue else {
            Toast.show("Play something first, then pick \(device.name).")
            return
        }
        p.cast(to: SpeakerPlayback(device: device))
        Haptics.tap()
    }

    /// After a restart, pick up a speaker this person is still playing on.
    func rejoinIfPlaying() async {
        guard Player.shared.remote == nil else { return }
        await refresh()
        guard let d = speakers.first(where: { $0.busy?.mine == true }) else { return }
        let s = SpeakerPlayback(device: d)
        if await s.rejoin(), Player.shared.remote == nil {
            Player.shared.cast(attaching: s)
        }
    }
}
