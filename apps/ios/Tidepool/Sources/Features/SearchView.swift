import SwiftUI
import UIKit

/// Search, like the web's: one box for your library and all of Tidal, "Paste link" for songs heard elsewhere,
/// and moods and genres to browse while it's empty.
struct SearchView: View {
    @Environment(Player.self) private var player
    @Environment(Downloads.self) private var downloads
    @Environment(NetworkMonitor.self) private var net
    @State private var text = ""
    @State private var query = ""
    @State private var library = SearchBody.Result()
    @State private var tidal: TPSearchResults?
    @State private var explore: TPBrowsePage?
    @State private var loading = false
    @State private var resolving = false
    @State private var error: String?
    @State private var selection = SelectionState()
    @FocusState private var focused: Bool
    @AppStorage("recentSearches") private var recentRaw = ""

    private var recents: [String] { recentRaw.split(separator: "\n").map(String.init) }
    private var isLink: Bool { Self.looksLikeLink(text) }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26, pinnedViews: [.sectionHeaders]) {
                PageTitle(text: "Search")
                Section {
                    OfflineBanner()
                    if isLink && !resolving {
                        Button { Task { await resolve(text) } } label: {
                            Text("Find this link on Tidal").font(.body.weight(.semibold)).foregroundStyle(Theme.glass)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 14)
                                .background(Theme.glass.opacity(0.12), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        }
                        .padding(.horizontal, 16)
                    }
                    if query.isEmpty { idle } else { results }
                } header: {
                    field.padding(.horizontal, 12).padding(.vertical, 6).background(Theme.bg.opacity(0.001))
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .tidepoolBar()
        .selectionBar($selection, all: Array((library.song ?? []).prefix(8)))
        .task(id: text) {
            let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
            try? await Task.sleep(for: .milliseconds(280))
            guard !Task.isCancelled else { return }
            query = q
            selection.end()
            guard !q.isEmpty else { library = SearchBody.Result(); tidal = nil; return }
            await search(q)
        }
        .task { if explore == nil && !net.offline { explore = try? await AppSession.shared.api.send(TPBrowsePage.self, "/api/browse", query: ["path": "explore"]) } }
    }

    // MARK: The box

    private var field: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.ink3)
            TextField("", text: $text, prompt: Text("Songs, artists, albums, or paste a link").foregroundStyle(Theme.ink3))
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .foregroundStyle(Theme.ink)
                .onSubmit {
                    if isLink { Task { await resolve(text) } } else { remember(text) }
                }
            if loading || resolving { ProgressView().controlSize(.small).tint(Theme.glass) }
            if !text.isEmpty {
                Button { text = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 18)).foregroundStyle(Theme.ink3)
                }
                .accessibilityLabel("Clear")
            } else {
                Button { paste() } label: {
                    Label("Paste link", systemImage: "doc.on.clipboard").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
                        .padding(.horizontal, 12).frame(height: 32).background(Theme.surface2, in: Capsule())
                }
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 56)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(focused ? Theme.glass : Theme.lineStrong, lineWidth: 1))
    }

    // MARK: Nothing typed yet

    @ViewBuilder private var idle: some View {
        if !recents.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Recent searches").font(Theme.display(22, .bold)).foregroundStyle(Theme.ink)
                    Spacer()
                    Button("Clear") { recentRaw = "" }.font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink3)
                }
                .padding(.horizontal, 16)
                FlowLayout(spacing: 8) {
                    ForEach(recents, id: \.self) { r in
                        Button { text = r } label: {
                            Text(r).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
                                .padding(.horizontal, 16).frame(height: 38).background(Theme.surface, in: Capsule())
                        }
                        .buttonStyle(SquishStyle())
                    }
                }
                .padding(.horizontal, 16)
            }
        }
        if let links = explore?.links, !links.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ShelfHeader(title: "Browse by mood and genre")
                GenreGrid(links: links)
            }
        }
        Text("Heard something on TikTok, Instagram or the radio? Paste a Spotify, Apple Music or YouTube link and Tidepool finds it.")
            .font(.footnote).foregroundStyle(Theme.ink3).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 8)
    }

    // MARK: Results

    @ViewBuilder private var results: some View {
        let songs = library.song ?? []
        let albums = library.album ?? []
        let artists = library.artist ?? []
        if !songs.isEmpty || !albums.isEmpty || !artists.isEmpty {
            caption("IN YOUR LIBRARY")
            if !songs.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ShelfHeader(title: "Songs")
                    VStack(spacing: 0) {
                        ForEach(Array(songs.prefix(8).enumerated()), id: \.element.id) { i, s in
                            SongRow(song: s, selecting: selection.on, selected: selection.picked.contains(i), onHold: { selection.hold(i) }) {
                                if selection.on { selection.toggle(i) } else {
                                    remember(query)
                                    player.play(Array(songs.prefix(8)), startAt: i, context: "Search: \(query)")
                                }
                            }
                        }
                    }
                }
            }
            if !artists.isEmpty {
                Shelf(title: "Artists") { ForEach(artists) { ArtistCircle(artist: $0, size: 120) } }
            }
            if !albums.isEmpty {
                Shelf(title: "Albums") { ForEach(albums) { AlbumCard(album: $0) } }
            }
        }
        if net.offline {
            if songs.isEmpty { StateView(emptyTitle: "Nothing downloaded matches “\(query)”.", emptySystemImage: "magnifyingglass") }
        } else if let r = tidal {
            caption("ON TIDAL")
            if let top = r.top?.first { TopResult(item: top, tracks: r.tracks) }
            if !r.tracks.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ShelfHeader(title: "Songs")
                    VStack(spacing: 0) { ForEach(r.tracks.prefix(8)) { TPTrackRow(track: $0, queue: r.tracks) } }
                }
            }
            if !r.artists.isEmpty { Shelf(title: "Artists") { ForEach(r.artists) { TPArtistTile(artist: $0) } } }
            if !r.albums.isEmpty { Shelf(title: "Albums") { ForEach(r.albums) { TPAlbumCard(album: $0) } } }
            if let pl = r.playlists, !pl.isEmpty { Shelf(title: "Playlists") { ForEach(pl) { TPPlaylistTile(playlist: $0) } } }
            if r.tracks.isEmpty && r.albums.isEmpty && r.artists.isEmpty && (r.playlists ?? []).isEmpty {
                Text("Nothing on Tidal matches “\(query)”. Try fewer words, or check the spelling.")
                    .foregroundStyle(Theme.ink2).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 30)
            }
        } else if let error {
            StateView(error: error) { Task { await search(query) } }
        } else if loading {
            StateView(loading: true)
        }
    }

    private func caption(_ s: String) -> some View {
        Text(s).font(.footnote.weight(.bold)).tracking(1).foregroundStyle(Theme.ink3).padding(.horizontal, 16).padding(.top, 6)
    }

    // MARK: Work

    static func looksLikeLink(_ s: String) -> Bool {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return t.hasPrefix("http://") || t.hasPrefix("https://") || t.hasPrefix("spotify:")
    }

    private func paste() {
        guard let clip = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines), !clip.isEmpty else {
            Toast.show("Your clipboard is empty.")
            return
        }
        text = clip
        if Self.looksLikeLink(clip) { Task { await resolve(clip) } }
    }

    private func resolve(_ value: String) async {
        struct Body: Encodable { var url: String }
        resolving = true
        defer { resolving = false }
        do {
            let r = try await AppSession.shared.api.send(TPResolveResult.self, "/api/resolve", method: "POST", body: Body(url: value.trimmingCharacters(in: .whitespacesAndNewlines)))
            switch r.kind {
            case "search": text = r.query ?? ""
            case "album": if let id = r.id { Router.shared.go(.discoverAlbum(id)) }
            case "track":
                if let id = r.id, let t = try? await AppSession.shared.api.send(TPTrack.self, "/api/track/\(id)") {
                    if let a = t.album { Router.shared.go(.discoverAlbum(a.id)) }
                    // Play on through the rest of its album.
                    var queue = [t]
                    if let a = t.album, let d = try? await AppSession.shared.api.send(TPAlbumDetail.self, "/api/album/\(a.id)") { queue = d.tracks }
                    DiscoverActions.play(t, queue: queue)
                }
            case "artist": if let id = r.id { Router.shared.go(.tidalArtist(id)) }
            case "playlist": if let id = r.id { Router.shared.go(.tidalPlaylist(id)) }
            case "mix": if let id = r.id { Router.shared.go(.tidalMix(id)) }
            default: Toast.show("Bring whole Spotify and Apple Music playlists in from Downloads on the web.")
            }
        } catch {
            Toast.show(error.localizedDescription)
        }
    }

    private func search(_ q: String) async {
        loading = true
        defer { loading = false }
        if net.offline || Self.looksLikeLink(q) {
            let ql = q.lowercased()
            let songs = net.offline ? downloads.allSongs.filter { $0.title.lowercased().contains(ql) || ($0.artist ?? "").lowercased().contains(ql) || ($0.album ?? "").lowercased().contains(ql) } : []
            library = SearchBody.Result(song: songs, album: nil, artist: nil)
            tidal = nil
            return
        }
        let api = AppSession.shared.api
        async let lib = Library.search(q)
        async let t = api.send(TPSearchResults.self, "/api/search", query: ["q": q])
        library = (try? await lib) ?? SearchBody.Result()
        do {
            let found = try await t
            guard q == query else { return }
            tidal = found
            error = nil
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remember(_ q: String) {
        let t = q.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty, !Self.looksLikeLink(t) else { return }
        var list = recents.filter { $0.caseInsensitiveCompare(t) != .orderedSame }
        list.insert(t, at: 0)
        recentRaw = list.prefix(8).joined(separator: "\n")
    }
}

/// The best match on Tidal, as a big card.
private struct TopResult: View {
    let item: TPCatalogItem
    /// The other songs found, so the top song plays on into them.
    var tracks: [TPTrack] = []
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ShelfHeader(title: "Top result")
            card.padding(.horizontal, 16)
        }
    }

    @ViewBuilder private var card: some View {
        switch item {
        case .artist(let a):
            NavigationLink(value: Route.tidalArtist(a.id)) {
                row(ArtworkView(source: a.picture.map { .tidepool($0) }, size: 96, radius: 48), a.name, a.lib?.state == "full" ? "Artist in your library" : "Artist")
            }
            .buttonStyle(SquishStyle())
        case .album(let a):
            NavigationLink(value: Route.discoverAlbum(a.id)) {
                row(ArtworkView(source: a.cover.map { .tidepool($0) }, size: 96, radius: 12), a.title, [a.artistLine, a.releaseDate.map { String($0.prefix(4)) }].compactMap { $0 }.joined(separator: ", "))
            }
            .buttonStyle(SquishStyle())
        case .track(let t):
            HStack(spacing: 14) {
                Button { DiscoverActions.play(t, queue: [t] + tracks.filter { $0.id != t.id }) } label: {
                    ArtworkView(source: t.album?.cover.map { .tidepool($0) }, size: 96, radius: 12)
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: "play.fill").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.glassInk)
                                .frame(width: 34, height: 34).background(Theme.glass, in: Circle()).padding(6)
                        }
                }
                .buttonStyle(SquishStyle())
                VStack(alignment: .leading, spacing: 4) {
                    Text(t.fullTitle).font(Theme.display(22, .bold)).foregroundStyle(Theme.ink).lineLimit(2)
                    Text("Song by \(t.artistLine)").foregroundStyle(Theme.ink2).lineLimit(1)
                }
                Spacer(minLength: 0)
                GetButton(kind: "track", id: t.id, lib: t.lib, req: t.req)
            }
            .padding(16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        case .other:
            EmptyView()
        }
    }

    private func row(_ art: ArtworkView, _ title: String, _ sub: String) -> some View {
        HStack(spacing: 14) {
            art
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Theme.display(22, .bold)).foregroundStyle(Theme.ink).lineLimit(2).multilineTextAlignment(.leading)
                Text(sub).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}

/// Lays chips out left to right, wrapping onto new lines.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { y += line + spacing; x = 0; line = 0 }
            x += s.width + spacing
            line = max(line, s.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX { y += line + spacing; x = bounds.minX; line = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            line = max(line, s.height)
        }
    }
}
