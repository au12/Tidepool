import Foundation
import Network
import Observation

@Observable @MainActor
final class NetworkMonitor {
    static let shared = NetworkMonitor()
    private(set) var isConnected = true
    /// Cellular or a personal hotspot.
    private(set) var isExpensive = false
    private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { path in
            Task { @MainActor in
                let wasConnected = NetworkMonitor.shared.isConnected
                let wasExpensive = NetworkMonitor.shared.isExpensive
                NetworkMonitor.shared.isConnected = path.status == .satisfied
                NetworkMonitor.shared.isExpensive = path.isExpensive || path.usesInterfaceType(.cellular)
                if !wasConnected && path.status == .satisfied {
                    Scrobbler.shared.flush()
                    Favorites.shared.flushPending()
                }
                // Joined or left Wi-Fi: the home address may have started or stopped answering.
                if path.status == .satisfied && (!wasConnected || wasExpensive != NetworkMonitor.shared.isExpensive) {
                    Player.shared.networkChanged()
                    Task { await AppSession.shared.chooseAddress() }
                }
            }
        }
        monitor.start(queue: DispatchQueue(label: "tidepool.network"))
    }

    /// True when the app should only use downloaded music.
    var offline: Bool { !isConnected || AppSettings.shared.offlineOnly }
}
