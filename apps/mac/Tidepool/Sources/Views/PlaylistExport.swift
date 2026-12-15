import AppKit
import Observation
import SwiftUI

/// Saving a playlist outside Tidepool: an M3U playlist file, or a folder with copies of the songs
/// and a playlist that points at them (for a USB stick in the car, another player, a backup).
@Observable @MainActor
final class PlaylistExporter {
    static let shared = PlaylistExporter()

    private(set) var running = false
    private(set) var done = 0
    private(set) var total = 0
    private(set) var current = ""
    @ObservationIgnored private var task: Task<Void, Never>?

    /// Just the .m3u8 file. Paths are where each song is inside your music library when Tidepool can
    /// see your music folders (admins), else the path Navidrome reports.
    func exportFile(_ playlistID: String) {
        Task {
            guard let p = try? await Library.playlist(playlistID) else { Toast.show("Couldn't load the playlist."); return }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = Self.safe(p.name) + ".m3u8"
            panel.allowedContentTypes = [.init(filenameExtension: "m3u8") ?? .plainText]
            panel.message = "Song paths are relative to your music library folder."
            guard panel.runModal() == .OK, let url = panel.url else { return }
            let songs = p.entry ?? []
            var paths: [String: String] = [:]
            if TagEditor.shared.canEdit, let read = try? await TagEditor.shared.read(songs.map(\.id)) {
                for r in read where !r.path.isEmpty { paths[r.id] = r.path }
            }
            let lines = songs.map { s in (s, paths[s.id] ?? s.path ?? "\(s.artistLine)/\(s.album ?? "")/\(s.title).\(s.suffix ?? "mp3")") }
            do {
                try Self.m3u(lines).write(to: url, atomically: true, encoding: .utf8)
                Toast.show("Saved \(url.lastPathComponent)")
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }

    /// A folder named after the playlist, with every song's original file (numbered in playlist
    /// order) and a .m3u8 next to them. Songs download one at a time, so the server stays calm.
    func exportWithFiles(_ playlistID: String) {
        guard !running else { return }
        Task {
            guard let p = try? await Library.playlist(playlistID) else { Toast.show("Couldn't load the playlist."); return }
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.prompt = "Export Here"
            panel.message = "Tidepool makes a folder called “\(Self.safe(p.name))” here, with the songs and a playlist file."
            guard panel.runModal() == .OK, let parent = panel.url else { return }
            let songs = (p.entry ?? []).filter { !$0.isPreview && !$0.isRadio }
            task = Task { await self.copy(songs, name: p.name, into: parent) }
        }
    }

    func cancel() { task?.cancel() }

    private func copy(_ songs: [Song], name: String, into parent: URL) async {
        running = true
        done = 0
        total = songs.count
        defer { running = false; current = "" }
        let folder = parent.appendingPathComponent(Self.safe(name), isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            Toast.show(error.localizedDescription)
            return
        }
        let api = AppSession.shared.api
        let digits = max(2, String(songs.count).count)
        var lines: [(Song, String)] = []
        var failed = 0
        for (i, s) in songs.enumerated() {
            if Task.isCancelled { break }
            current = s.title
            let number = String(format: "%0\(digits)d", i + 1)
            let file = "\(number) - \(Self.safe(s.artistLine)) - \(Self.safe(s.title)).\(s.suffix ?? "mp3")"
            let dest = folder.appendingPathComponent(file)
            if !FileManager.default.fileExists(atPath: dest.path) {
                var req = URLRequest(url: api.subsonicURL("download", ["id": s.id]))
                for (k, v) in api.headers { req.setValue(v, forHTTPHeaderField: k) }
                req.setValue("download", forHTTPHeaderField: "X-Tidepool-Purpose")
                do {
                    let (tmp, response) = try await URLSession.shared.download(for: req)
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                    try FileManager.default.moveItem(at: tmp, to: dest)
                } catch {
                    if Task.isCancelled { break }
                    failed += 1
                    done += 1
                    continue
                }
            }
            lines.append((s, file))
            done += 1
        }
        try? Self.m3u(lines).write(to: folder.appendingPathComponent(Self.safe(name) + ".m3u8"), atomically: true, encoding: .utf8)
        if Task.isCancelled {
            Toast.show("Stopped. \(lines.count) songs are in the folder.")
        } else {
            Toast.show(failed == 0 ? "Exported \(lines.count) songs to “\(folder.lastPathComponent)”" : "Exported \(lines.count) songs; \(failed) couldn't be downloaded")
            NSWorkspace.shared.activateFileViewerSelecting([folder])
        }
    }

    private static func m3u(_ lines: [(Song, String)]) -> String {
        var out = "#EXTM3U\n"
        for (s, path) in lines {
            out += "#EXTINF:\(s.duration ?? -1),\(s.artistLine) - \(s.title)\n\(path)\n"
        }
        return out
    }

    /// A name that's safe as a file name on Mac, Windows and car stereos' FAT32 sticks.
    static func safe(_ name: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters)
        let cleaned = name.unicodeScalars.map { bad.contains($0) ? "_" : String($0) }.joined()
        let trimmed = cleaned.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        return String((trimmed.isEmpty ? "Untitled" : trimmed).prefix(120))
    }
}

/// Export menu items for a playlist (its page and right-click in the sidebar).
struct PlaylistExportItems: View {
    let playlistID: String
    var body: some View {
        Button("Export Playlist File (M3U)…") { PlaylistExporter.shared.exportFile(playlistID) }
        Button("Export with Song Files…") { PlaylistExporter.shared.exportWithFiles(playlistID) }
    }
}

/// Shown at the bottom of the window while songs are being exported.
struct ExportProgressBar: View {
    @State private var exporter = PlaylistExporter.shared

    var body: some View {
        if exporter.running {
            HStack(spacing: 10) {
                ProgressView(value: Double(exporter.done), total: Double(max(exporter.total, 1)))
                    .frame(width: 160)
                Text("Exporting \(min(exporter.done + 1, exporter.total)) of \(exporter.total): \(exporter.current)")
                    .font(.callout).foregroundStyle(.secondary).lineLimit(1)
                Spacer()
                Button("Stop") { exporter.cancel() }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .background(.bar)
        }
    }
}
