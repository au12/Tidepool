import Foundation

/// Background URLSession plumbing. Callbacks hop to the main actor to update `Downloads`.
final class DownloadSession: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    static let shared = DownloadSession()
    static let identifier = "com.au12.tidepool.downloads"

    var backgroundCompletion: (() -> Void)?
    private var wifi: URLSession!
    private var any: URLSession!

    private override init() {
        super.init()
        wifi = makeSession(id: DownloadSession.identifier, cellular: false)
        any = makeSession(id: DownloadSession.identifier + ".cellular", cellular: true)
    }

    private func makeSession(id: String, cellular: Bool) -> URLSession {
        let c = URLSessionConfiguration.background(withIdentifier: id)
        c.allowsCellularAccess = cellular
        c.allowsExpensiveNetworkAccess = cellular
        #if os(iOS)
        c.sessionSendsLaunchEvents = true
        #endif
        c.isDiscretionary = false
        c.httpMaximumConnectionsPerHost = 3
        c.timeoutIntervalForRequest = 60
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }

    func attach() {}

    @MainActor
    func start(song: Song, quality: AudioQuality) {
        let api = AppSession.shared.api
        let params: [String: String]
        if quality == .original {
            params = ["id": song.id]
        } else {
            params = quality.streamParams(for: song)
        }
        let url = api.subsonicURL(quality == .original || !quality.transcodes(song) ? "download" : "stream", params)
        var req = URLRequest(url: url)
        for (k, v) in api.headers { req.setValue(v, forHTTPHeaderField: k) }
        // Lets the server put playback ahead of downloads when Navidrome is busy converting.
        req.setValue("download", forHTTPHeaderField: "X-Tidepool-Purpose")
        let session = AppSettings.shared.downloadOverCellular ? any! : wifi!
        let task = session.downloadTask(with: req)
        task.taskDescription = "\(song.id)|\(quality.fileExtension(for: song))"
        task.resume()
    }

    func cancel(songID: String) {
        for s in [wifi!, any!] {
            s.getAllTasks { tasks in
                for t in tasks where t.taskDescription?.hasPrefix(songID + "|") == true { t.cancel() }
            }
        }
    }

    func cancelAll() {
        for s in [wifi!, any!] { s.getAllTasks { $0.forEach { $0.cancel() } } }
    }

    func runningSongIDs() async -> Set<String> {
        var ids = Set<String>()
        for s in [wifi!, any!] {
            let tasks = await s.allTasks
            for t in tasks { if let id = t.taskDescription?.split(separator: "|").first { ids.insert(String(id)) } }
        }
        return ids
    }

    private func parts(_ task: URLSessionTask) -> (id: String, ext: String)? {
        guard let p = task.taskDescription?.split(separator: "|"), p.count == 2 else { return nil }
        return (String(p[0]), String(p[1]))
    }

    // MARK: Delegate

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let p = parts(downloadTask) else { return }
        let expected = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : 0
        let fraction = expected > 0 ? min(0.99, Double(totalBytesWritten) / Double(expected)) : 0.5
        Task { @MainActor in Downloads.shared.didProgress(p.id, fraction: fraction) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let p = parts(downloadTask) else { return }
        let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            // Busy or briefly down (5xx, 429) is worth another try; a missing song or expired sign-in isn't.
            let retry = status >= 500 || status == 429 || status == 408 || status == 0
            Task { @MainActor in Downloads.shared.didFail(p.id, message: "Server returned \(status)", retry: retry) }
            return
        }
        // Navidrome reports failures as JSON with a 200; real audio never starts with "{".
        let head: Data? = {
            guard let h = try? FileHandle(forReadingFrom: location) else { return nil }
            defer { try? h.close() }
            return try? h.read(upToCount: 4096)
        }()
        if let head, head.first == UInt8(ascii: "{") {
            let message = Self.subsonicError(head) ?? "The server couldn't send this song"
            Task { @MainActor in Downloads.shared.didFail(p.id, message: message) }
            return
        }
        let safe = p.id.replacingOccurrences(of: "/", with: "_")
        let name = "\(safe).\(p.ext)"
        let dest = Downloads.filesDir.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.moveItem(at: location, to: dest)
            let attrs = try? FileManager.default.attributesOfItem(atPath: dest.path)
            let bytes: Int64 = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
            Task { @MainActor in Downloads.shared.didFinish(p.id, fileName: name, bytes: bytes) }
        } catch {
            Task { @MainActor in Downloads.shared.didFail(p.id, message: error.localizedDescription) }
        }
    }

    /// The message from a Subsonic error body, e.g. ffmpeg failing on a busy server.
    private static func subsonicError(_ data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let resp = obj["subsonic-response"] as? [String: Any],
              let err = resp["error"] as? [String: Any],
              let message = err["message"] as? String, !message.isEmpty else { return nil }
        return message.count > 160 ? String(message.prefix(160)) + "…" : message
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error, let p = parts(task) else { return }
        if (error as? URLError)?.code == .cancelled { return }
        Task { @MainActor in Downloads.shared.didFail(p.id, message: error.localizedDescription) }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.backgroundCompletion?()
            self.backgroundCompletion = nil
        }
    }
}
