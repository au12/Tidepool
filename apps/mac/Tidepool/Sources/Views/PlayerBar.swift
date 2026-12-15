import AVKit
import SwiftUI

/// The bar along the bottom of the window: what's playing, the controls, and the volume.
struct PlayerBar: View {
    @Environment(Player.self) private var player
    @Environment(Nav.self) private var nav
    @State private var scrub: Double?

    var body: some View {
        HStack(spacing: 16) {
            nowPlaying
                .frame(minWidth: 200, maxWidth: 320, alignment: .leading)
            Spacer(minLength: 8)
            VStack(spacing: 4) {
                transport
                scrubber
            }
            .frame(minWidth: 320, maxWidth: 560)
            Spacer(minLength: 8)
            extras
                .frame(minWidth: 200, maxWidth: 320, alignment: .trailing)
        }
        .padding(.horizontal, 16)
        .frame(height: 72)
        .background(.bar)
        .task {
            MacVolumeKeys.shared.start()
            await CastHub.shared.rejoinIfPlaying()
        }
    }

    // MARK: Left: the song

    @ViewBuilder private var nowPlaying: some View {
        if let s = player.current {
            HStack(spacing: 10) {
                ArtworkView(source: artSource(s), size: 48, radius: 5)
                    .onTapGesture { nav.goToAlbum(of: s) }
                    .help("Go to album (⌘L)")
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.title).font(.body.weight(.medium)).lineLimit(1)
                    Button(s.artistLine) { nav.goToArtist(of: s) }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    if let r = player.remote {
                        Label("Playing on \(r.name)", systemImage: "hifispeaker.2.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                            .lineLimit(1)
                    } else if let context = player.contextTitle {
                        Text(context).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                    }
                }
                if !s.isPreview { HeartButton(id: s.id, song: s) }
            }
            .contextMenu { SongMenuItems(songs: [s]) }
        } else {
            HStack(spacing: 10) {
                TidepoolMark(size: 40)
                Text("Nothing playing").foregroundStyle(.secondary)
            }
        }
    }

    // MARK: Middle: controls and time

    private var transport: some View {
        HStack(spacing: 22) {
            Button { player.toggleShuffle() } label: {
                Image(systemName: "shuffle").foregroundStyle(player.shuffle ? Color.accentColor : Color.secondary)
            }
            .help(player.shuffle ? "Shuffle is on" : "Shuffle is off")

            Button { player.previous() } label: { Image(systemName: "backward.fill").font(.title3) }
                .help("Previous (⌘←)")
                .disabled(!player.hasQueue)

            Button { player.togglePlayPause() } label: {
                ZStack {
                    if player.isBuffering && player.isPlaying {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: player.isPlaying ? "pause.fill" : "play.fill").font(.title)
                    }
                }
                .frame(width: 30, height: 30)
            }
            .help(player.isPlaying ? "Pause (Space)" : "Play (Space)")
            .disabled(!player.hasQueue)

            Button { player.next() } label: { Image(systemName: "forward.fill").font(.title3) }
                .help("Next (⌘→)")
                .disabled(!player.hasQueue)

            Button { player.cycleRepeat() } label: {
                Image(systemName: player.repeatMode == .one ? "repeat.1" : "repeat")
                    .foregroundStyle(player.repeatMode == .off ? Color.secondary : Color.accentColor)
            }
            .help(repeatHelp)
        }
        .buttonStyle(.borderless)
        .foregroundStyle(.primary)
    }

    private var repeatHelp: String {
        switch player.repeatMode {
        case .off: return "Repeat is off"
        case .all: return "Repeating all"
        case .one: return "Repeating this song"
        }
    }

    private var scrubber: some View {
        HStack(spacing: 8) {
            Text(formatDuration(scrub ?? player.currentTime))
                .frame(width: 44, alignment: .trailing)
            Slider(
                value: Binding(get: { scrub ?? player.currentTime }, set: { scrub = $0 }),
                in: 0...max(player.duration, 1)
            ) { editing in
                player.setScrubbing(editing)
                if !editing, let v = scrub {
                    player.seek(to: v)
                    scrub = nil
                }
            }
            .controlSize(.mini)
            .disabled(player.current == nil)
            Text("-" + formatDuration(max(0, player.duration - (scrub ?? player.currentTime))))
                .frame(width: 44, alignment: .leading)
        }
        .font(.caption.monospacedDigit())
        .foregroundStyle(.secondary)
    }

    // MARK: Right: quality, AirPlay, volume

    private var extras: some View {
        HStack(spacing: 12) {
            if let q = player.current?.qualityLabel {
                Text(q)
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(Color.secondary.opacity(0.5)))
                    .foregroundStyle(.secondary)
                    .help("The file's format. What plays depends on the streaming quality in Settings.")
            }
            MacPlayOnButton()
            AirPlayButton(player: player.avPlayer)
                .frame(width: 22, height: 22)
                .help("AirPlay")
            if player.remote != nil {
                Button { player.stopCasting() } label: { Image(systemName: "stop.circle.fill").foregroundStyle(Theme.coral) }
                    .buttonStyle(.borderless)
                    .help("Stop playing on \(player.remote?.name ?? "the speaker")")
            }
            HStack(spacing: 6) {
                Image(systemName: player.volume == 0 ? "speaker.slash.fill" : "speaker.fill")
                    .foregroundStyle(.secondary)
                    .onTapGesture { player.volume = player.volume == 0 ? 0.6 : 0 }
                Slider(value: Binding(get: { player.volume }, set: { player.volume = $0 }), in: 0...1)
                    .controlSize(.mini)
                    .frame(width: 90)
                    .tint(player.remote != nil ? Color.accentColor : nil)
                    .help(player.remote.map { "Volume on \($0.name) (⌘↑ and ⌘↓)" } ?? "Volume (⌘↑ and ⌘↓)")
            }
        }
    }
}

/// The system AirPlay picker, routing this app's player.
struct AirPlayButton: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.player = player
        v.isRoutePickerButtonBordered = false
        return v
    }

    func updateNSView(_ v: AVRoutePickerView, context: Context) {
        v.player = player
    }
}
