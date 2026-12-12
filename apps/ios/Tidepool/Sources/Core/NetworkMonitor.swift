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
                NetworkMonitor.shared.isConnected = path.status == .satisfied
                NetworkMonitor.shared.isExpensive = path.isExpensive || path.usesInterfaceType(.cellular)
                if !wasConnected && path.status == .satisfied { Scrobbler.shared.flush() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "tidepool.network"))
    }

    /// True when the app should only use downloaded music.
    var offline: Bool { !isConnected || AppSettings.shared.offlineOnly }
}
