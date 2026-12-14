import Foundation

/// Where the app keeps its files. On iPhone the system already gives each app its own folders.
/// The Mac app isn't sandboxed (so it can update itself), so it uses a folder named after its
/// bundle ID inside Application Support and Caches, as Mac apps do.
enum AppPaths {
    static let support: URL = folder(.applicationSupportDirectory)
    static let caches: URL = folder(.cachesDirectory)

    private static func folder(_ kind: FileManager.SearchPathDirectory) -> URL {
        var dir = FileManager.default.urls(for: kind, in: .userDomainMask)[0]
        #if os(macOS)
        dir.appendPathComponent(Bundle.main.bundleIdentifier ?? "com.au12.tidepool", isDirectory: true)
        #endif
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
}
