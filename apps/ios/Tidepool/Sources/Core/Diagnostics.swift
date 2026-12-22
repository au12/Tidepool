import Foundation
#if canImport(MetricKit)
import MetricKit
#endif
#if os(iOS)
import UIKit
#endif

/// A small, always-on record of what went wrong on this device (failed requests, songs that
/// wouldn't play, launches, and how the last run ended), plus Apple's own crash and hang reports
/// (MetricKit). Nothing leaves the device until someone presses Send diagnostics in Settings;
/// then it goes to the Tidepool server, where the admin downloads it.
final class Diagnostics: NSObject, @unchecked Sendable {
    static let shared = Diagnostics()

    struct Event: Codable {
        var at: String
        var kind: String
        var message: String
        var detail: [String: String]?
    }

    private let lock = NSLock()
    private var events: [Event] = []
    private var saveScheduled = false
    private let maxEvents = 400
    private let file = AppPaths.support.appendingPathComponent("diagnostics-events.json")
    private let reportsDir = AppPaths.support.appendingPathComponent("diagnostics-reports", isDirectory: true)
    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private let runningKey = "diag.running"
    private let lastStateKey = "diag.lastState"

    private override init() {
        super.init()
        if let d = try? Data(contentsOf: file), let e = try? JSONDecoder().decode([Event].self, from: d) { events = e }
        try? FileManager.default.createDirectory(at: reportsDir, withIntermediateDirectories: true)
    }

    /// Call once at launch: notes how the last run ended and subscribes to MetricKit.
    func start() {
        let d = UserDefaults.standard
        let launches = d.integer(forKey: "diag.launches") + 1
        d.set(launches, forKey: "diag.launches")
        // "running" still set means the app didn't reach the background or quit cleanly last time:
        // a crash, a hang the system killed, or running out of memory.
        if d.bool(forKey: runningKey) {
            let last = d.string(forKey: lastStateKey) ?? "unknown"
            d.set(d.integer(forKey: "diag.uncleanExits") + 1, forKey: "diag.uncleanExits")
            note("crash", "The last run ended unexpectedly", ["lastState": last])
        }
        d.set(true, forKey: runningKey)
        d.set("launched", forKey: lastStateKey)
        note("launch", "Opened Tidepool \(Self.appVersion) (\(Self.build))")
        #if canImport(MetricKit)
        MXMetricManager.shared.add(self)
        #endif
    }

    /// The app went to the background or is quitting: not a crash.
    func didLeaveCleanly(_ state: String) {
        UserDefaults.standard.set(false, forKey: runningKey)
        UserDefaults.standard.set(state, forKey: lastStateKey)
        flush()
    }

    /// Back in front: running again.
    func didBecomeActive() {
        UserDefaults.standard.set(true, forKey: runningKey)
        UserDefaults.standard.set("active", forKey: lastStateKey)
    }

    /// Note something worth knowing later. Cheap; safe from any thread.
    func note(_ kind: String, _ message: String, _ detail: [String: String]? = nil) {
        let now = Self.iso.string(from: Date())
        lock.lock()
        if var last = events.last, last.kind == kind, last.message == message {
            var d = last.detail ?? [:]
            d["repeats"] = String((Int(d["repeats"] ?? "1") ?? 1) + 1)
            last.detail = d
            last.at = now
            events[events.count - 1] = last
        } else {
            events.append(Event(at: now, kind: kind, message: String(message.prefix(2000)), detail: detail))
            if events.count > maxEvents { events.removeFirst(events.count - maxEvents) }
        }
        let schedule = !saveScheduled
        saveScheduled = true
        lock.unlock()
        if schedule {
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 2) { [weak self] in self?.flush() }
        }
    }

    func flush() {
        lock.lock()
        let copy = events
        saveScheduled = false
        lock.unlock()
        if let d = try? JSONEncoder().encode(copy) { try? d.write(to: file, options: .atomic) }
    }

    var eventCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return events.count
    }

    static var appVersion: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?" }
    static var build: String { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?" }

    // MARK: The packet

    private func deviceInfo() -> [String: Any] {
        var out: [String: Any] = [:]
        var sys = utsname()
        uname(&sys)
        let machine = withUnsafePointer(to: &sys.machine) { $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) } }
        let pi = ProcessInfo.processInfo
        out["hardware"] = machine
        out["osVersion"] = pi.operatingSystemVersionString
        out["cores"] = pi.processorCount
        out["memoryMb"] = Int(pi.physicalMemory / 1_048_576)
        out["lowPowerMode"] = pi.isLowPowerModeEnabled
        out["thermalState"] = ["nominal", "fair", "serious", "critical"][min(3, pi.thermalState.rawValue)]
        out["locale"] = Locale.current.identifier
        #if os(iOS)
        out["model"] = UIDevice.current.model + " " + machine
        out["os"] = "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
        #else
        out["model"] = "Mac " + machine
        out["os"] = "macOS \(pi.operatingSystemVersion.majorVersion).\(pi.operatingSystemVersion.minorVersion).\(pi.operatingSystemVersion.patchVersion)"
        #endif
        return out
    }

    private func metrics() -> [String: Any] {
        let d = UserDefaults.standard
        var out: [String: Any] = [
            "launches": d.integer(forKey: "diag.launches"),
            "uncleanExits": d.integer(forKey: "diag.uncleanExits"),
            "memoryInUseMb": Self.memoryInUseMb(),
            "uptimeMin": Int(ProcessInfo.processInfo.systemUptime / 60),
        ]
        if let attrs = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory()),
           let free = attrs[.systemFreeSize] as? NSNumber, let total = attrs[.systemSize] as? NSNumber {
            out["storageFreeMb"] = free.int64Value / 1_048_576
            out["storageTotalMb"] = total.int64Value / 1_048_576
        }
        #if os(iOS)
        let dev = UIDevice.current
        let was = dev.isBatteryMonitoringEnabled
        dev.isBatteryMonitoringEnabled = true
        if dev.batteryLevel >= 0 { out["batteryPercent"] = Int(dev.batteryLevel * 100) }
        out["batteryState"] = ["unknown", "unplugged", "charging", "full"][min(3, dev.batteryState.rawValue)]
        dev.isBatteryMonitoringEnabled = was
        #endif
        return out
    }

    static func memoryInUseMb() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size) / 4
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
        }
        return kr == KERN_SUCCESS ? Int(info.phys_footprint / 1_048_576) : -1
    }

    /// Saved MetricKit reports (crashes, hangs, disk writes, CPU), newest last, at most 20.
    private func savedReports() -> [Any] {
        let files = ((try? FileManager.default.contentsOfDirectory(at: reportsDir, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .suffix(20)
        return files.compactMap { url in
            guard let d = try? Data(contentsOf: url) else { return nil }
            return try? JSONSerialization.jsonObject(with: d)
        }
    }

    /// Everything the server's POST /api/diagnostics takes, as JSON.
    func packet(note text: String, platform: String, state: [String: Any]) -> Data? {
        lock.lock()
        let evs = events
        lock.unlock()
        let body: [String: Any] = [
            "platform": platform,
            "appVersion": Self.appVersion,
            "build": Self.build,
            "note": text,
            "device": deviceInfo(),
            "events": evs.map { e -> [String: Any] in
                var m: [String: Any] = ["at": e.at, "kind": e.kind, "message": e.message]
                if let d = e.detail { m["detail"] = d }
                return m
            },
            "metrics": metrics(),
            "reports": savedReports(),
            "state": state,
        ]
        return try? JSONSerialization.data(withJSONObject: body)
    }

    /// Sends the packet. Throws the server's message if it refuses.
    func send(note text: String, api: API, state: [String: Any]) async throws {
        #if os(iOS)
        let platform = "ios"
        #else
        let platform = "mac"
        #endif
        guard let body = packet(note: text, platform: platform, state: state) else { throw APIError.server("Couldn't put the diagnostics together.") }
        _ = try await api.data(api.request(api.url("/api/diagnostics"), method: "POST", body: body))
        note("diagnostics", "Sent diagnostics")
    }

    private func saveReport(_ data: Data, kind: String) {
        let name = "\(Int(Date().timeIntervalSince1970))-\(kind)-\(UUID().uuidString.prefix(6)).json"
        try? data.write(to: reportsDir.appendingPathComponent(name), options: .atomic)
        // Keep the newest 30.
        let files = ((try? FileManager.default.contentsOfDirectory(at: reportsDir, includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent < $1.lastPathComponent }
        for f in files.dropLast(30) { try? FileManager.default.removeItem(at: f) }
    }
}

#if canImport(MetricKit)
extension Diagnostics: MXMetricManagerSubscriber {
    /// Daily usage numbers (launch time, hangs, memory, CPU, disk writes, battery).
    func didReceive(_ payloads: [MXMetricPayload]) {
        for p in payloads { saveReport(p.jsonRepresentation(), kind: "metrics") }
        note("metrickit", "Received \(payloads.count) daily metrics report(s) from the system")
    }

    /// Crashes, hangs, CPU and disk-write exceptions, with stack traces (delivered on the next launch).
    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for p in payloads {
            saveReport(p.jsonRepresentation(), kind: "diagnostic")
            let crashes = p.crashDiagnostics?.count ?? 0
            let hangs = p.hangDiagnostics?.count ?? 0
            note("metrickit", "System report: \(crashes) crash(es), \(hangs) hang(s)", ["cpu": String(p.cpuExceptionDiagnostics?.count ?? 0), "disk": String(p.diskWriteExceptionDiagnostics?.count ?? 0)])
        }
    }
}
#endif

extension Diagnostics {
    /// What the app is doing right now, for the packet.
    @MainActor static func currentState() -> [String: Any] {
        let p = Player.shared
        var s: [String: Any] = [
            "isPlaying": p.isPlaying,
            "isBuffering": p.isBuffering,
            "position": Int(p.currentTime),
            "duration": Int(p.duration),
            "queue": p.queue.count,
            "index": p.currentIndex,
            "casting": p.remote?.name ?? "",
            "usingHomeAddress": AppSession.shared.usingHomeAddress,
            "connected": NetworkMonitor.shared.isConnected,
            "cellular": NetworkMonitor.shared.isExpensive,
            "offlineOnly": AppSettings.shared.offlineOnly,
            "streamingQuality": String(describing: AppSettings.shared.streamingQuality),
            "songsAhead": AppSettings.shared.songsAhead,
            "streamCacheMB": Int(SongStreams.shared.cache.bytes / 1_048_576),
        ]
        if let c = p.current { s["playing"] = ["id": c.id, "title": c.title] }
        return s
    }
}
