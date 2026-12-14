import MediaPlayer
#if canImport(UIKit)
import UIKit
#endif

/// Lock screen, Control Center, Dynamic Island, headphones and CarPlay controls.
@MainActor
final class NowPlaying {
    static let shared = NowPlaying()
    private var artwork: MPMediaItemArtwork?
    private var artworkFor: String?

    private init() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { _ in Player.shared.resume(); return .success }
        c.pauseCommand.addTarget { _ in Player.shared.pause(); return .success }
        c.togglePlayPauseCommand.addTarget { _ in Player.shared.togglePlayPause(); return .success }
        c.nextTrackCommand.addTarget { _ in Player.shared.next(); return .success }
        c.previousTrackCommand.addTarget { _ in Player.shared.previous(); return .success }
        c.changePlaybackPositionCommand.addTarget { e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            Player.shared.seek(to: e.positionTime)
            return .success
        }
        c.likeCommand.isEnabled = true
        c.likeCommand.localizedTitle = "Favorite"
        c.likeCommand.addTarget { _ in
            guard let s = Player.shared.current else { return .noActionableNowPlayingItem }
            Favorites.shared.toggle(s.id, song: s)
            return .success
        }
        c.changeShuffleModeCommand.addTarget { _ in Player.shared.toggleShuffle(); return .success }
        c.changeRepeatModeCommand.addTarget { _ in Player.shared.cycleRepeat(); return .success }
        c.skipForwardCommand.isEnabled = false
        c.skipBackwardCommand.isEnabled = false
    }

    func start() {}

    func update(newSong: Bool = false) {
        let p = Player.shared
        guard let s = p.current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: s.title,
            MPMediaItemPropertyArtist: s.artistLine,
            MPMediaItemPropertyAlbumTitle: s.album ?? "",
            MPMediaItemPropertyPlaybackDuration: p.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: p.currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: p.isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackQueueIndex: p.currentIndex,
            MPNowPlayingInfoPropertyPlaybackQueueCount: p.queue.count,
        ]
        let artKey = s.coverArt ?? s.imageRef
        if artKey == artworkFor, let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = p.isPlaying ? .playing : .paused
        MPRemoteCommandCenter.shared().likeCommand.isActive = Favorites.shared.contains(s.id)

        if artKey != artworkFor {
            artworkFor = artKey
            artwork = nil
            let source: ImagePipeline.Source? = s.coverArt.map { .navidrome($0) } ?? s.imageRef.map { .tidepool($0) }
            guard let source else { return }
            Task {
                guard let img = await ImagePipeline.shared.image(source, size: 900) else { return }
                guard self.artworkFor == artKey else { return }
                self.artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                self.update()
            }
        }
    }
}
