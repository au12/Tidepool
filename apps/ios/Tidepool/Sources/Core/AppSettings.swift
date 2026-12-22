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
    /// Songs after the one playing to keep ready on this device, on Wi-Fi and on cellular.
    var aheadWifi: Int { didSet { d.set(aheadWifi, forKey: "stream.ahead.wifi") } }
    var aheadCellular: Int { didSet { d.set(aheadCellular, forKey: "stream.ahead.cell") } }
    /// Space for streamed songs. The ones played longest ago make way first.
    var streamCacheMB: Int { didSet { d.set(streamCacheMB, forKey: "stream.cacheMB") } }

    /// Home's sections in the person's order, and the ones they've hidden.
    var homeOrder: [String] { didSet { d.set(homeOrder, forKey: "home.order") } }
    var homeHidden: Set<String> { didSet { d.set(Array(homeHidden), forKey: "home.hidden") } }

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
        // "Save upcoming songs ahead" (before 3.6) switched off means none.
        let before = d.object(forKey: "dl.precache") as? Bool ?? true
        aheadWifi = d.object(forKey: "stream.ahead.wifi") as? Int ?? (before ? 10 : 0)
        aheadCellular = d.object(forKey: "stream.ahead.cell") as? Int ?? (before ? 5 : 0)
        streamCacheMB = d.object(forKey: "stream.cacheMB") as? Int ?? 2048
        discoverAutoplay = d.object(forKey: "discover.autoplay") as? Bool ?? true
        homeOrder = HomeSection.normalize(d.stringArray(forKey: "home.order") ?? [])
        homeHidden = Set(d.stringArray(forKey: "home.hidden") ?? [])
    }

    static let aheadChoices = [0, 1, 2, 3, 5, 10, 15, 25, 50]
    static let cacheChoices = [512, 1024, 2048, 5120, 10240, 20480]
    static func aheadLabel(_ n: Int) -> String { n == 0 ? "Off" : n == 1 ? "1 song" : "\(n) songs" }
    static func cacheLabel(_ mb: Int) -> String { mb < 1024 ? "\(mb) MB" : "\(mb / 1024) GB" }

    /// How many songs to keep ready on the network in use.
    var songsAhead: Int { NetworkMonitor.shared.isExpensive ? aheadCellular : aheadWifi }

    var streamingQuality: AudioQuality {
        NetworkMonitor.shared.isExpensive ? cellularQuality : wifiQuality
    }
}

/// The rails on Home, which people can reorder (by dragging) and hide.
enum HomeSection: String, CaseIterable, Identifiable {
    case newest, recent, playlists, frequent, starred, finds, random, downloaded
    var id: String { rawValue }
    var title: String {
        switch self {
        case .newest: return "Recently added"
        case .recent: return "Recently played"
        case .playlists: return "Your playlists"
        case .frequent: return "On repeat"
        case .starred: return "Favorite albums"
        case .finds: return "Today’s finds"
        case .random: return "Rediscover"
        case .downloaded: return "Downloaded"
        }
    }
    /// Saved order, with any section it doesn't know about added at the end.
    static func normalize(_ saved: [String]) -> [String] {
        let known = saved.filter { HomeSection(rawValue: $0) != nil }
        return known + allCases.map(\.rawValue).filter { !known.contains($0) }
    }
}
