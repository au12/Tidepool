import SwiftUI

/// Loads something for a page, with a spinner, an error with Try Again, or an empty message.
struct Loader<Value, Content: View>: View {
    let load: () async throws -> Value
    var isEmpty: (Value) -> Bool = { _ in false }
    var emptyText = "Nothing here yet."
    /// Loads again (keeping what it shows meanwhile) when this changes.
    var version = 0
    @ViewBuilder let content: (Value) -> Content

    @State private var value: Value?
    @State private var error: String?
    @State private var attempt = 0
    /// Pages load again (keeping what they show meanwhile) after tags change.
    @State private var library = LibraryEvents.shared

    var body: some View {
        Group {
            if let value {
                if isEmpty(value) {
                    ContentUnavailableView(emptyText, systemImage: "music.note")
                } else {
                    content(value)
                }
            } else if let error {
                ContentUnavailableView {
                    Label("Couldn't load this", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try Again") { attempt += 1 }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(attempt)-\(library.version)-\(version)") {
            error = nil
            do { value = try await load() } catch is CancellationError {} catch { self.error = error.localizedDescription }
        }
    }
}

/// An album cover with its name and artist. Click opens it; the play button on hover plays it.
struct AlbumTile: View {
    let album: Album
    var width: CGFloat? = nil
    @Environment(Nav.self) private var nav
    @State private var hover = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FlexibleArtwork(source: album.coverArt.map { .navidrome($0) }, radius: 6)
                .shadow(color: .black.opacity(hover ? 0.25 : 0.12), radius: hover ? 8 : 3, y: 2)
                .overlay(alignment: .bottomTrailing) {
                    if hover {
                        Button { AlbumActions.play(album) } label: {
                            Image(systemName: "play.fill")
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 30, height: 30)
                                .background(Color.accentColor, in: Circle())
                                .shadow(radius: 3)
                        }
                        .buttonStyle(.plain)
                        .padding(8)
                        .help("Play \(album.name)")
                        .transition(.opacity)
                    }
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(album.name).font(.callout.weight(.medium)).lineLimit(1)
                Text(album.artist ?? "")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .frame(width: width)
        .contentShape(Rectangle())
        .onHover { h in withAnimation(.easeOut(duration: 0.12)) { hover = h } }
        .onTapGesture { nav.open(.album(album.id)) }
        .contextMenu { AlbumMenuItems(album: album) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// A grid of album tiles that fills the width.
struct AlbumGrid: View {
    let albums: [Album]
    var onReachEnd: (() -> Void)?

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 220), spacing: 20, alignment: .top)], alignment: .leading, spacing: 22) {
            ForEach(albums) { a in
                AlbumTile(album: a)
                    .onAppear { if a.id == albums.last?.id { onReachEnd?() } }
            }
        }
    }
}

/// A horizontal shelf of albums with a heading, as on Home.
struct AlbumShelf: View {
    let title: String
    let albums: [Album]
    var seeAll: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(.title2.weight(.semibold))
                Spacer()
                if let seeAll { Button("See All", action: seeAll).buttonStyle(.link) }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 18) {
                    ForEach(albums) { AlbumTile(album: $0, width: 156) }
                }
            }
        }
    }
}

/// A round artist picture with the name under it.
struct ArtistTile: View {
    let artist: Artist
    @Environment(Nav.self) private var nav

    var body: some View {
        VStack(spacing: 6) {
            ArtworkView(coverArt: artist.coverArt ?? artist.id, size: 120, radius: 60)
            Text(artist.name).font(.callout.weight(.medium)).lineLimit(1)
        }
        .frame(width: 130)
        .contentShape(Rectangle())
        .onTapGesture { nav.open(.artist(artist.id)) }
    }
}

/// The top of an album, artist or playlist page.
struct DetailHeader<Buttons: View>: View {
    let art: ImagePipeline.Source?
    var round = false
    let kind: String
    let title: String
    let subtitle: String?
    let detail: String?
    var subtitleAction: (() -> Void)?
    @ViewBuilder let buttons: () -> Buttons

    var body: some View {
        HStack(alignment: .bottom, spacing: 22) {
            ArtworkView(source: art, size: 180, radius: round ? 90 : 8, shadow: true)
            VStack(alignment: .leading, spacing: 6) {
                Text(kind.uppercased()).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(title).font(.largeTitle.weight(.bold)).lineLimit(2).textSelection(.enabled)
                if let subtitle {
                    if let subtitleAction {
                        Button(subtitle, action: subtitleAction).buttonStyle(.link).font(.title3)
                    } else {
                        Text(subtitle).font(.title3).foregroundStyle(.secondary)
                    }
                }
                if let detail { Text(detail).font(.callout).foregroundStyle(.secondary) }
                HStack(spacing: 10) { buttons() }.padding(.top, 8)
            }
            Spacer(minLength: 0)
        }
    }
}

/// Play and Shuffle, as on every album and playlist page.
struct PlayShuffleButtons: View {
    let play: (_ shuffle: Bool) -> Void
    var body: some View {
        Button { play(false) } label: { Label("Play", systemImage: "play.fill").padding(.horizontal, 6) }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        Button { play(true) } label: { Label("Shuffle", systemImage: "shuffle").padding(.horizontal, 6) }
            .controlSize(.large)
    }
}

/// The heart, filled when the song (or album) is a favorite.
struct HeartButton: View {
    let id: String
    var kind: Favorites.Kind = .song
    var song: Song?
    @State private var favorites = Favorites.shared

    var body: some View {
        let on = favorites.contains(id)
        Button { favorites.toggle(id, kind: kind, song: song) } label: {
            Image(systemName: on ? "heart.fill" : "heart")
                .foregroundStyle(on ? Theme.coral : Color.secondary)
        }
        .buttonStyle(.borderless)
        .help(on ? "Remove from Favorites" : "Add to Favorites")
    }
}

/// Animated bars beside the song that's playing.
struct PlayingIndicator: View {
    var playing: Bool
    var body: some View {
        Image(systemName: "waveform")
            .symbolEffect(.variableColor.iterative, options: .repeating, isActive: playing)
            .foregroundStyle(Color.accentColor)
    }
}
