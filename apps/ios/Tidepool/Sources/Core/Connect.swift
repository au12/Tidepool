import Foundation
import Observation
#if canImport(UIKit)
import UIKit
#endif

/// Tidepool Connect: this device tells the server what it's playing every few seconds, and picks up
/// commands from the person's other devices (pause, skip, "play here") in the answer. Polling keeps
/// it simple and works while the app plays in the background.
@Observable @MainActor
final class ConnectClient {
    static let shared = ConnectClient()

    /// The person's other players (web, phone, Mac), refreshed while the Play on sheet is open.
    private(set) var devices: [ConnectDevice] = []
    let deviceId: String

    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var queueSignature = 0
    @ObservationIgnored private var queueVersion = 0
    @ObservationIgnored private var sentVersion = -1

    static var kind: String {
        #if os(macOS)
        return "mac"
        #else
        return "ios"
        #endif
    }

    private init() {
        if let id = UserDefaults.standard.string(forKey: "connect.device") {
            deviceId = id
        } else {
            let id = "\(ConnectClient.kind)-\(UUID().uuidString.lowercased())"
            UserDefaults.standard.set(id, forKey: "connect.device")
            deviceId = id
        }
    }

    var deviceName: String {
        #if os(macOS)
        let model = "Mac"
        #else
        let model = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        #endif
        if let first = AppSession.shared.me?.name.split(separator: " ").first, !first.isEmpty { return "\(first)’s \(model)" }
        return model
    }

    var others: [ConnectDevice] { devices.filter { $0.id != deviceId && $0.online } }

    func start() {
        guard loop == nil else { return }
        loop = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.report()
                let wait: Double = Player.shared.isPlaying ? 4 : 6
                try? await Task.sleep(for: .seconds(wait))
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
    }

    private struct StateRequest: Encodable {
        var device: String
        var name: String
        var kind: String
        var state: ConnectStateBody
        var queue: [Song]?
    }
    private struct Commands: Decodable { var commands: [ConnectCommand] }

    /// Sends what's playing now; runs any commands that were waiting.
    func report() async {
        let session = AppSession.shared
        guard session.isSignedIn, !NetworkMonitor.shared.offline else { return }
        let p = Player.shared
        var hasher = Hasher()
        for e in p.queue { hasher.combine(e.song.id) }
        let sig = hasher.finalize()
        if sig != queueSignature { queueSignature = sig; queueVersion += 1 }
        let sendQueue = sentVersion != queueVersion
        let version = queueVersion
        let state = ConnectStateBody(
            playing: p.isPlaying && p.remote == nil,
            song: p.current,
            positionMs: max(0, p.currentTime * 1000),
            durationMs: max(0, p.duration * 1000),
            volume: min(1, max(0, p.volume)),
            index: p.currentIndex,
            shuffle: p.shuffle,
            repeat: p.repeatMode.rawValue,
            queueVersion: version,
            at: nil
        )
        let body = StateRequest(device: deviceId, name: deviceName, kind: ConnectClient.kind, state: state, queue: sendQueue ? Array(p.queue.prefix(1000).map(\.song)) : nil)
        do {
            let r = try await session.api.send(Commands.self, "/api/connect/state", method: "POST", body: body)
            if sendQueue { sentVersion = version }
            for c in r.commands { apply(c) }
        } catch {}
    }

    func refreshDevices() async {
        guard AppSession.shared.isSignedIn, !NetworkMonitor.shared.offline else { return }
        if let list = try? await AppSession.shared.api.send([ConnectDevice].self, "/api/connect/devices") { devices = list }
    }

    private struct CommandRequest: Encodable {
        var target: String
        var from: String
        var action: String
        var positionMs: Double?
        var volume: Double?
        var index: Int?
    }

    /// Remote control for another device.
    func send(_ action: String, to target: String, positionMs: Double? = nil, volume: Double? = nil) {
        let body = CommandRequest(target: target, from: deviceId, action: action, positionMs: positionMs, volume: volume)
        Task {
            do { try await AppSession.shared.api.call("/api/connect/command", body: body) } catch { Toast.show(error.localizedDescription) }
            try? await Task.sleep(for: .milliseconds(600))
            await refreshDevices()
        }
    }

    private struct TransferRequest: Encodable { var from: String; var to: String; var by: String }

    /// Moves what's playing on `from` to `to`, carrying on from the same point.
    func transfer(from: String, to: String) {
        if from == deviceId { Player.shared.pause() }
        Task {
            do {
                // Make sure the server knows our latest position before it hands it over.
                if from == deviceId { await report() }
                try await AppSession.shared.api.call("/api/connect/transfer", body: TransferRequest(from: from, to: to, by: deviceId))
                if to == deviceId { await report() }
            } catch {
                Toast.show(error.localizedDescription)
            }
            await refreshDevices()
        }
    }

    private func apply(_ c: ConnectCommand) {
        let p = Player.shared
        switch c.action {
        case "play": p.resume()
        case "pause": p.pause()
        case "toggle": p.togglePlayPause()
        case "next": p.next()
        case "previous": p.previous()
        case "seek": if let ms = c.positionMs { p.seek(to: ms / 1000) }
        case "volume": if let v = c.volume { p.volume = v }
        case "jump": if let i = c.index { p.jump(toIndex: i) }
        case "load":
            guard let q = c.queue, !q.isEmpty else { return }
            p.play(q, startAt: c.index ?? 0, context: "Moved from another device", position: (c.positionMs ?? 0) / 1000, force: true)
            if c.autoplay == false { p.pause() }
        default: break
        }
    }
}
