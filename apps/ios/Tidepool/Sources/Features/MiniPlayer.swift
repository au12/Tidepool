import SwiftUI

struct MiniPlayer: View {
    enum Style { case floating, accessory }
    var style: Style
    @Environment(Player.self) private var player
    @Environment(Router.self) private var router

    var body: some View {
        let song = player.current
        HStack(spacing: 12) {
            ArtworkView(source: song.flatMap(artSource), size: style == .accessory ? 32 : 42, radius: style == .accessory ? 7 : 9)
            VStack(alignment: .leading, spacing: 1) {
                Text(song?.title ?? "Not playing").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                if let r = player.remote {
                    Text("On \(r.name)").font(.caption.weight(.semibold)).foregroundStyle(Theme.glass).lineLimit(1)
                } else {
                    Text(song?.artistLine ?? "").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            Button { Haptics.tap(); player.togglePlayPause() } label: {
                Image(systemName: player.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(width: 40, height: 40)
                    .contentTransition(.symbolEffect(.replace))
            }
            Button { player.next() } label: {
                Image(systemName: "forward.fill")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(width: 36, height: 40)
            }
        }
        .padding(.leading, style == .accessory ? 10 : 8)
        .padding(.trailing, 6)
        .padding(.vertical, style == .accessory ? 0 : 7)
        .background {
            if style == .floating {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface.opacity(0.55)))
                    .overlay(alignment: .bottom) {
                        GeometryReader { g in
                            Capsule().fill(Theme.glass)
                                .frame(width: g.size.width * (player.duration > 0 ? player.currentTime / player.duration : 0), height: 2)
                        }
                        .frame(height: 2)
                        .padding(.horizontal, 14)
                    }
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.3), radius: 12, y: 4)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { router.showPlayer = true }
        .gesture(DragGesture(minimumDistance: 20).onEnded { g in
            if g.translation.height < -30 { router.showPlayer = true }
            else if g.translation.width < -60 { player.next() }
            else if g.translation.width > 60 { player.previous() }
        })
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Now playing: \(song?.title ?? "")")
    }
}

func artSource(_ song: Song) -> ImagePipeline.Source? {
    if song.isRadio { return .server("/api/radio/\(song.id.dropFirst(6))/icon") }
    if let c = song.coverArt { return .navidrome(c) }
    if let r = song.imageRef { return .tidepool(r) }
    return nil
}
