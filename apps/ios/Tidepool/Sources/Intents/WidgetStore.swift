import Foundation

/// What the Home and Lock Screen widgets show, shared with them through the app group.
/// Compiled into the app and the widget extension.
struct WidgetNowPlaying: Codable {
    var title: String
    var artist: String
    var isPlaying: Bool
    var isRadio: Bool
    var updated: Date
}

enum WidgetStore {
    static let group = "group.com.au12.tidepool"

    /// Nil when the app group isn't available (an unsigned or re-signed build without it).
    static var dir: URL? { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) }
    static var stateFile: URL? { dir?.appendingPathComponent("nowplaying.json") }
    static var artFile: URL? { dir?.appendingPathComponent("nowplaying.jpg") }

    static func read() -> WidgetNowPlaying? {
        guard let f = stateFile, let d = try? Data(contentsOf: f) else { return nil }
        return try? JSONDecoder().decode(WidgetNowPlaying.self, from: d)
    }

    static func write(_ state: WidgetNowPlaying?, art: Data?) {
        guard let f = stateFile else { return }
        if let state, let d = try? JSONEncoder().encode(state) {
            try? d.write(to: f, options: .atomic)
        } else {
            try? FileManager.default.removeItem(at: f)
        }
        if let a = artFile {
            if let art { try? art.write(to: a, options: .atomic) } else { try? FileManager.default.removeItem(at: a) }
        }
    }
}
