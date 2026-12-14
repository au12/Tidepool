import Foundation
import WidgetKit

/// Keeps the Home and Lock Screen widgets showing what's playing.
@MainActor
enum WidgetBridge {
    private static var lastKey = ""
    private static var artTask: Task<Void, Never>?

    static func start() {
        Player.shared.onChange = { update() }
        update()
    }

    static func update() {
        guard WidgetStore.dir != nil else { return }
        let p = Player.shared
        guard let song = p.current else {
            if lastKey != "" { lastKey = ""; WidgetStore.write(nil, art: nil); WidgetCenter.shared.reloadAllTimelines() }
            return
        }
        let key = "\(song.id)|\(p.isPlaying)"
        guard key != lastKey else { return }
        let songChanged = !lastKey.hasPrefix(song.id + "|")
        lastKey = key
        let state = WidgetNowPlaying(title: song.title, artist: song.artistLine, isPlaying: p.isPlaying, isRadio: song.isRadio, updated: Date())
        if !songChanged {
            WidgetStore.write(state, art: WidgetStore.artFile.flatMap { try? Data(contentsOf: $0) })
            WidgetCenter.shared.reloadAllTimelines()
            return
        }
        artTask?.cancel()
        artTask = Task {
            var art: Data?
            if let src = artSource(song), let img = await ImagePipeline.shared.image(src, size: 300) {
                art = img.jpegData(compressionQuality: 0.8)
            }
            guard !Task.isCancelled else { return }
            WidgetStore.write(state, art: art)
            WidgetCenter.shared.reloadAllTimelines()
        }
    }
}
