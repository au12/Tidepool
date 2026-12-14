import Foundation
import Observation

@Observable @MainActor
final class AppSettings {
    static let shared = AppSettings()
    private let d = UserDefaults.standard

    var wifiQuality: AudioQuality { didSet { d.set(wifiQuality.rawValue, forKey: "q.wifi") } }
    var cellularQuality: AudioQuality { didSet { d.set(cellularQuality.rawValue, forKey: "q.cell") } }
    var downloadQuality: AudioQuality { didSet { d.set(downloadQuality.rawValue, forKey: "q.download") } }
    var downloadOverCellular: Bool { didSet { d.set(downloadOverCellular, forKey: "dl.cellular") } }
    var autoDownloadFavorites: Bool { didSet { d.set(autoDownloadFavorites, forKey: "dl.favorites") } }
    /// 0 means no limit.
    var storageLimitGB: Int { didSet { d.set(storageLimitGB, forKey: "dl.limitGB") } }
    var replayGain: ReplayGainMode { didSet { d.set(replayGain.rawValue, forKey: "rg.mode"); Player.shared.applyReplayGain() } }
    var offlineOnly: Bool { didSet { d.set(offlineOnly, forKey: "offlineOnly") } }
    var scrobble: Bool { didSet { d.set(scrobble, forKey: "scrobble") } }
    /// Fetch the next few songs in the queue on Wi-Fi, so they keep playing without a signal.
    var precacheQueue: Bool { didSet { d.set(precacheQueue, forKey: "dl.precache"); if !precacheQueue { Downloads.shared.clearCached() } } }

    /// Discover plays each card's song as it comes up.
    var discoverAutoplay: Bool { didSet { d.set(discoverAutoplay, forKey: "discover.autoplay") } }

    private init() {
        wifiQuality = AudioQuality(rawValue: d.string(forKey: "q.wifi") ?? "") ?? .original
        cellularQuality = AudioQuality(rawValue: d.string(forKey: "q.cell") ?? "") ?? .mp3_320
        downloadQuality = AudioQuality(rawValue: d.string(forKey: "q.download") ?? "") ?? .original
        downloadOverCellular = d.bool(forKey: "dl.cellular")
        autoDownloadFavorites = d.bool(forKey: "dl.favorites")
        storageLimitGB = d.integer(forKey: "dl.limitGB")
        replayGain = ReplayGainMode(rawValue: d.string(forKey: "rg.mode") ?? "") ?? .off
        offlineOnly = d.bool(forKey: "offlineOnly")
        scrobble = d.object(forKey: "scrobble") as? Bool ?? true
        precacheQueue = d.object(forKey: "dl.precache") as? Bool ?? true
        discoverAutoplay = d.object(forKey: "discover.autoplay") as? Bool ?? true
    }

    var streamingQuality: AudioQuality {
        NetworkMonitor.shared.isExpensive ? cellularQuality : wifiQuality
    }
}
