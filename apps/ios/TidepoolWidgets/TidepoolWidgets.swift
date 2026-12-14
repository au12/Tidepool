import AppIntents
import SwiftUI
import WidgetKit

@main
struct TidepoolWidgets: WidgetBundle {
    var body: some Widget {
        NowPlayingWidget()
        QuickPlayWidget()
    }
}

struct NowPlayingEntry: TimelineEntry {
    let date: Date
    let state: WidgetNowPlaying?
    let art: UIImage?
}

struct NowPlayingProvider: TimelineProvider {
    func placeholder(in context: Context) -> NowPlayingEntry {
        NowPlayingEntry(date: Date(), state: WidgetNowPlaying(title: "Song title", artist: "Artist", isPlaying: true, isRadio: false, updated: Date()), art: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (NowPlayingEntry) -> Void) {
        completion(current())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NowPlayingEntry>) -> Void) {
        // The app asks for a reload whenever the song or play/pause changes.
        completion(Timeline(entries: [current()], policy: .never))
    }

    private func current() -> NowPlayingEntry {
        let art = WidgetStore.artFile.flatMap { try? Data(contentsOf: $0) }.flatMap(UIImage.init(data:))
        return NowPlayingEntry(date: Date(), state: WidgetStore.read(), art: art)
    }
}

private let deep = Color(red: 0.04, green: 0.09, blue: 0.2)
private let glass = Color(red: 0.36, green: 0.72, blue: 0.95)

struct NowPlayingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NowPlaying", provider: NowPlayingProvider()) { entry in
            NowPlayingWidgetView(entry: entry)
        }
        .configurationDisplayName("Now Playing")
        .description("What's playing, with play, pause and skip.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

struct NowPlayingWidgetView: View {
    let entry: NowPlayingEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        content
            .containerBackground(for: .widget) {
                ZStack {
                    deep
                    if let art = entry.art, family == .systemSmall || family == .systemMedium {
                        Image(uiImage: art).resizable().scaledToFill().blur(radius: 30).opacity(0.55)
                    }
                }
            }
    }

    @ViewBuilder private var content: some View {
        let s = entry.state
        switch family {
        case .accessoryInline:
            Text(s.map { "\($0.title) · \($0.artist)" } ?? "Tidepool")
        case .accessoryCircular:
            Button(intent: TogglePlaybackIntent()) {
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: s?.isPlaying == true ? "pause.fill" : "play.fill").font(.title2)
                }
            }
            .buttonStyle(.plain)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Text(s?.title ?? "Tidepool").font(.headline).lineLimit(1)
                Text(s?.artist ?? "Nothing playing").font(.caption).lineLimit(1)
                HStack(spacing: 14) {
                    Button(intent: TogglePlaybackIntent()) { Image(systemName: s?.isPlaying == true ? "pause.fill" : "play.fill") }
                    Button(intent: NextTrackIntent()) { Image(systemName: "forward.fill") }
                }
                .buttonStyle(.plain)
                .font(.caption)
            }
        case .systemMedium:
            HStack(spacing: 14) {
                artwork.frame(width: 110, height: 110)
                VStack(alignment: .leading, spacing: 4) {
                    Text(s?.title ?? "Nothing playing").font(.headline).foregroundStyle(.white).lineLimit(2)
                    Text(s?.artist ?? "Open Tidepool to start").font(.subheadline).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
                    Spacer(minLength: 0)
                    controls
                }
                Spacer(minLength: 0)
            }
        default:
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    artwork.frame(width: 58, height: 58)
                    Spacer()
                    Button(intent: TogglePlaybackIntent()) {
                        Image(systemName: s?.isPlaying == true ? "pause.circle.fill" : "play.circle.fill")
                            .font(.system(size: 34)).foregroundStyle(glass)
                    }
                    .buttonStyle(.plain)
                }
                Spacer(minLength: 0)
                Text(s?.title ?? "Tidepool").font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(2)
                Text(s?.artist ?? "Nothing playing").font(.caption).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
            }
        }
    }

    private var artwork: some View {
        Group {
            if let art = entry.art {
                Image(uiImage: art).resizable().scaledToFill()
            } else {
                ZStack {
                    glass.opacity(0.25)
                    Image(systemName: entry.state?.isRadio == true ? "dot.radiowaves.left.and.right" : "music.note").font(.title).foregroundStyle(.white.opacity(0.8))
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var controls: some View {
        HStack(spacing: 22) {
            Button(intent: PreviousTrackIntent()) { Image(systemName: "backward.fill") }
            Button(intent: TogglePlaybackIntent()) { Image(systemName: entry.state?.isPlaying == true ? "pause.fill" : "play.fill").font(.title2) }
            Button(intent: NextTrackIntent()) { Image(systemName: "forward.fill") }
        }
        .buttonStyle(.plain)
        .foregroundStyle(.white)
        .font(.title3)
    }
}

/// One-tap starters: shuffle favorites or the whole library.
struct QuickPlayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "QuickPlay", provider: NowPlayingProvider()) { _ in
            QuickPlayView()
        }
        .configurationDisplayName("Quick Play")
        .description("Shuffle your favorites or all your music with one tap.")
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

struct QuickPlayView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        Group {
            if family == .accessoryCircular {
                Button(intent: ShuffleFavoritesIntent()) {
                    ZStack {
                        AccessoryWidgetBackground()
                        Image(systemName: "heart.fill").font(.title2)
                    }
                }
                .buttonStyle(.plain)
            } else {
                VStack(spacing: 10) {
                    Button(intent: ShuffleFavoritesIntent()) {
                        Label("Favorites", systemImage: "heart.fill").frame(maxWidth: .infinity)
                    }
                    Button(intent: ShuffleAllIntent()) {
                        Label("Shuffle all", systemImage: "shuffle").frame(maxWidth: .infinity)
                    }
                }
                .buttonStyle(.bordered)
                .tint(glass)
                .font(.subheadline.weight(.semibold))
            }
        }
        .containerBackground(for: .widget) { deep }
    }
}
