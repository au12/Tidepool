import SwiftUI

/// The Discover tab opens on the swipe deck; search and the Fresh finds list are a tap away.
struct DiscoverView: View {
    @Environment(NetworkMonitor.self) private var net
    @State private var tint: Color = Theme.coral

    var body: some View {
        Group {
            if net.offline {
                VStack { OfflineBanner(); StateView(emptyTitle: "Discover needs a connection.", emptySystemImage: "wifi.slash") }
            } else {
                DeckView(tint: $tint)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(PoolBackground(tint: tint, strength: 0.6))
        .navigationTitle("Discover")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink(value: Route.discoverBrowse) { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Search Tidal and fresh finds")
            }
        }
    }
}

/// Find new music on Tidal and get it into the library, using Tidepool's own features.
struct DiscoverBrowseView: View {
    @Environment(NetworkMonitor.self) private var net
    @State private var query = ""
    @State private var forYou: TPForYou?
    @State private var results: TPSearchResults?
    @State private var active: [TPDownloadRequest] = []
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 22) {
                OfflineBanner()
                if net.offline {
                    StateView(emptyTitle: "Discover needs a connection.", emptySystemImage: "wifi.slash")
                } else if !query.trimmingCharacters(in: .whitespaces).isEmpty {
                    searchResults
                } else {
                    home
                }
            }
            .padding(.vertical, 12)
        }
        .background(PoolBackground(tint: Theme.coral, strength: 0.16))
        .navigationTitle("Fresh finds")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search all of Tidal")
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard !q.isEmpty else { results = nil; return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await search(q)
        }
        .refreshable { await loadHome() }
        .task { if forYou == nil { await loadHome() } }
    }

    @ViewBuilder private var home: some View {
        if !active.isEmpty {
            NavigationLink(value: Route.requests) {
                HStack(spacing: 12) {
                    TideDownloadButton(progress: 0.5, size: 36) {}.allowsHitTesting(false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("On its way").font(.headline).foregroundStyle(Theme.ink)
                        Text("\(active.count) request\(active.count == 1 ? "" : "s") heading to your library").font(.subheadline).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").foregroundStyle(Theme.ink3)
                }
                .padding(14)
                .background(Theme.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .padding(.horizontal, 20)
        }
        if let f = forYou {
            VStack(alignment: .leading, spacing: 4) {
                Text("TODAY").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.coral).tracking(1)
                Text("Fresh finds for \(f.greetingName)").font(Theme.display(28, .heavy)).foregroundStyle(Theme.ink)
                Text("Tap to hear a song. Get it to add it to your library.").font(.subheadline).foregroundStyle(Theme.ink2)
            }
            .padding(.horizontal, 20)
            if f.warming && f.finds.isEmpty {
                StateView(emptyTitle: "Tidepool is still learning your taste. Check back after a bit of listening.", emptySystemImage: "sparkles")
            }
            VStack(spacing: 0) {
                ForEach(f.finds, id: \.track.id) { item in
                    TPTrackRow(track: item.track, reason: item.reason.text, queue: f.finds.map(\.track))
                }
            }
            if !f.newReleases.isEmpty {
                Text("New from your artists").font(Theme.display(22)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(f.newReleases) { TPAlbumCard(album: $0) }
                    }
                    .padding(.horizontal, 20)
                }
            }
        } else if loading {
            StateView(loading: true).frame(height: 260)
        } else if let error {
            StateView(error: error) { Task { await loadHome() } }
        }
    }

    @ViewBuilder private var searchResults: some View {
        if let r = results {
            if r.tracks.isEmpty && r.albums.isEmpty {
                StateView(emptyTitle: "Nothing found on Tidal for “\(query)”.", emptySystemImage: "magnifyingglass")
            }
            if !r.albums.isEmpty {
                Text("Albums").font(Theme.display(20)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(r.albums) { TPAlbumCard(album: $0) }
                    }
                    .padding(.horizontal, 20)
                }
            }
            if !r.tracks.isEmpty {
                Text("Songs").font(Theme.display(20)).foregroundStyle(Theme.ink).padding(.horizontal, 20)
                VStack(spacing: 0) {
                    ForEach(r.tracks) { TPTrackRow(track: $0, queue: r.tracks) }
                }
            }
        } else if loading {
            StateView(loading: true)
        } else if let error {
            StateView(error: error)
        }
    }

    private func loadHome() async {
        loading = true
        defer { loading = false }
        let api = AppSession.shared.api
        do {
            forYou = try await api.send(TPForYou.self, "/api/foryou")
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        active = (try? await api.send([TPDownloadRequest].self, "/api/requests", query: ["status": "pending_approval,queued,downloading,processing,importing"])) ?? []
    }

    private func search(_ q: String) async {
        loading = true
        defer { loading = false }
        do {
            results = try await AppSession.shared.api.send(TPSearchResults.self, "/api/search", query: ["q": q])
            error = nil
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

enum DiscoverActions {
    /// The song to play for a Tidal track: the library copy when we have it, otherwise a full-length preview.
    @MainActor
    static func song(for track: TPTrack) async -> Song? {
        let api = AppSession.shared.api
        if let nd = track.lib?.navidromeId, track.lib?.state == "full",
           let song = try? await api.subsonic(SongBody.self, "getSong", ["id": nd]).song {
            return song
        }
        guard track.streamable else { Toast.show("This song can't be previewed."); return nil }
        do {
            let signed = try await api.send(TPSignedURL.self, "/api/preview/sign/\(track.id)")
            return Song(
                id: "tidal-\(track.id)", title: track.fullTitle, album: track.album?.title, albumId: nil,
                artist: track.artistLine, artistId: nil, duration: track.duration,
                externalURL: signed.url, imageRef: track.album?.cover
            )
        } catch {
            Toast.show(error.localizedDescription)
            return nil
        }
    }

    /// Plays from the library when we have it, otherwise a full-length preview from Tidal.
    @MainActor
    static func play(_ track: TPTrack, queue: [TPTrack], catchy: Bool = false) {
        Task {
            guard let song = await song(for: track) else { return }
            let context = song.id.hasPrefix("tidal-") ? "Discover preview" : "Discover"
            let skip = catchy && (AppSession.shared.me?.prefs?.skipIntro ?? true)
            let at = skip ? goodPart(track.duration) : 0
            if at > 0 { Player.shared.play([song], context: context, position: Double(at), force: true) } else { Player.shared.play(song, context: context) }
        }
    }

    /// Where "the catchy part" starts, the same rule as the web: about a third in, between 20 s and a minute.
    static func goodPart(_ duration: Int) -> Int {
        guard duration >= 90 else { return 0 }
        return min(60, max(20, Int((Double(duration) * 0.3).rounded())))
    }

    @MainActor
    static func get(kind: String, id: String, source: String = "manual") async -> TPDownloadRequest? {
        struct Body: Encodable { var kind: String; var id: String; var source: String }
        do {
            let r = try await AppSession.shared.api.send(TPCreateRequestResult.self, "/api/requests", method: "POST", body: Body(kind: kind, id: id, source: source))
            Haptics.success()
            Toast.show(r.deduped ? "Already on its way" : (r.request.status == "pending_approval" ? "Sent for approval" : "Getting it for you"))
            return r.request
        } catch {
            Toast.show(error.localizedDescription)
            return nil
        }
    }
}

extension Song {
    init(id: String, title: String, album: String?, albumId: String?, artist: String?, artistId: String?, duration: Int?, externalURL: String?, imageRef: String?) {
        self.id = id
        self.title = title
        self.album = album
        self.albumId = albumId
        self.artist = artist
        self.artistId = artistId
        self.duration = duration
        self.externalURL = externalURL
        self.imageRef = imageRef
    }
}

/// The library/request state button: "Get", progress, or "In library".
struct GetButton: View {
    let kind: String
    let id: String
    var lib: TPLibraryStatus?
    var req: TPRequestRef?
    var source = "manual"
    /// "Get this song" pill (the Discover deck) instead of the small row button.
    var wide = false
    @State private var localStatus: String?

    var body: some View {
        let status = localStatus ?? req?.status
        Group {
            if wide {
                if lib?.state == "full" {
                    Label("In your library", systemImage: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass)
                        .padding(.horizontal, 14).frame(height: 40)
                } else if let status, ["queued", "downloading", "processing", "importing", "pending_approval", "available"].contains(status) {
                    Label(status == "available" ? "In your library" : "On its way", systemImage: status == "available" ? "checkmark" : "water.waves")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.glass)
                        .padding(.horizontal, 14).frame(height: 40)
                } else {
                    Button {
                        Task { if let r = await DiscoverActions.get(kind: kind, id: id, source: source) { localStatus = r.status } }
                    } label: {
                        Label("Get this song", systemImage: "arrow.down").font(.subheadline.weight(.bold)).foregroundStyle(Theme.glassInk)
                            .padding(.horizontal, 16).frame(height: 40).background(Theme.glass, in: Capsule())
                    }
                    .buttonStyle(SquishStyle())
                }
            } else if lib?.state == "full" {
                Label("In library", systemImage: "checkmark").labelStyle(.iconOnly)
                    .font(.system(size: 14, weight: .bold)).foregroundStyle(Theme.glass)
                    .frame(width: 34, height: 34).background(Theme.glass.opacity(0.14), in: Circle())
            } else if let status, ["queued", "downloading", "processing", "importing", "pending_approval"].contains(status) {
                TideDownloadButton(progress: status == "pending_approval" ? 0.1 : 0.5, size: 34) {}
                    .allowsHitTesting(false)
            } else if status == "available" {
                Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(Theme.glass)
                    .frame(width: 34, height: 34).background(Theme.glass.opacity(0.14), in: Circle())
            } else {
                Button {
                    Task { if let r = await DiscoverActions.get(kind: kind, id: id, source: source) { localStatus = r.status } }
                } label: {
                    Text("Get").font(.subheadline.weight(.bold)).foregroundStyle(Theme.glassInk)
                        .padding(.horizontal, 14).frame(height: 32).background(Theme.glass, in: Capsule())
                }
                .buttonStyle(SquishStyle())
            }
        }
    }
}

struct TPTrackRow: View {
    let track: TPTrack
    var reason: String?
    var queue: [TPTrack] = []
    @Environment(Player.self) private var player

    var body: some View {
        let isCurrent = player.current?.id == "tidal-\(track.id)" || (track.lib?.navidromeId != nil && player.current?.id == track.lib?.navidromeId)
        Button { DiscoverActions.play(track, queue: queue) } label: {
            HStack(spacing: 12) {
                ArtworkView(source: track.album?.cover.map { .tidepool($0) }, size: 52, radius: 8)
                VStack(alignment: .leading, spacing: 2) {
                    Text(track.fullTitle).font(.body.weight(isCurrent ? .semibold : .regular)).foregroundStyle(isCurrent ? Theme.glass : Theme.ink).lineLimit(1)
                    HStack(spacing: 5) {
                        if track.explicit { Badge(text: "E", color: Theme.ink3) }
                        Text(track.artistLine).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(1)
                    }
                    if let reason, !reason.isEmpty {
                        Text(reason).font(.caption).foregroundStyle(Theme.coral.opacity(0.9)).lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                GetButton(kind: "track", id: track.id, lib: track.lib, req: track.req)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowStyle())
    }
}

struct TPAlbumCard: View {
    let album: TPAlbum
    var body: some View {
        NavigationLink(value: Route.discoverAlbum(album.id)) {
            VStack(alignment: .leading, spacing: 6) {
                ArtworkView(source: album.cover.map { .tidepool($0) }, size: 150, radius: 12)
                    .overlay(alignment: .topTrailing) {
                        if album.lib?.state == "full" {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.glass).padding(6)
                        }
                    }
                Text(album.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(album.artistLine).font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
            }
            .frame(width: 150)
        }
        .buttonStyle(SquishStyle())
    }
}

struct DiscoverAlbumView: View {
    let albumID: String
    @State private var detail: TPAlbumDetail?
    @State private var error: String?

    var body: some View {
        let source: ImagePipeline.Source? = detail?.album.cover.map { .tidepool($0) }
        ScrollView {
            VStack(spacing: 22) {
                if let d = detail {
                    DetailHeader(art: source, title: d.album.title, subtitle: d.album.artistLine,
                                 meta: [d.album.releaseDate.map { String($0.prefix(4)) }, "\(d.album.numberOfTracks) songs"].compactMap { $0 }.joined(separator: " · "),
                                 badge: d.album.quality?.uppercased()) {
                        HStack(spacing: 16) {
                            if let nd = d.album.lib?.navidromeId, d.album.lib?.state == "full" {
                                NavigationLink(value: Route.album(nd)) {
                                    Label("Open in library", systemImage: "square.stack").font(.headline)
                                        .padding(.horizontal, 20).frame(height: 46)
                                        .foregroundStyle(Theme.glassInk).background(Theme.glass, in: Capsule())
                                }
                            } else {
                                GetAlbumButton(album: d.album)
                            }
                        }
                    }
                    VStack(spacing: 0) {
                        ForEach(d.tracks) { TPTrackRow(track: $0, queue: d.tracks) }
                    }
                } else {
                    StateView(loading: error == nil, error: error) { Task { await load() } }
                }
            }
            .padding(.bottom, 30)
        }
        .modifier(ArtTint(source: source))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                let lib = detail?.album.lib
                AlbumSourceSwitch(current: .tidal, libraryID: lib?.state == "none" ? nil : lib?.navidromeId, tidalID: albumID)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do { detail = try await AppSession.shared.api.send(TPAlbumDetail.self, "/api/album/\(albumID)"); error = nil } catch { self.error = error.localizedDescription }
    }
}

private struct GetAlbumButton: View {
    let album: TPAlbum
    @State private var status: String?
    var body: some View {
        let s = status ?? album.req?.status
        Button {
            Task { if let r = await DiscoverActions.get(kind: "album", id: album.id) { status = r.status } }
        } label: {
            Label(s == nil ? (album.lib?.state == "partial" ? "Get the rest" : "Get album") : "On its way", systemImage: s == nil ? "arrow.down" : "water.waves")
                .font(.headline).padding(.horizontal, 22).frame(height: 46)
                .foregroundStyle(Theme.glassInk).background(Theme.glass, in: Capsule())
        }
        .buttonStyle(SquishStyle())
        .disabled(s != nil)
    }
}

struct RequestsView: View {
    @State private var items: [TPDownloadRequest] = []
    @State private var loaded = false

    var body: some View {
        List {
            ForEach(items) { r in
                HStack(spacing: 12) {
                    ArtworkView(source: r.image.map { .tidepool($0) }, size: 48, radius: 8)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(r.title).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(statusText(r)).font(.caption).foregroundStyle(r.status == "failed" ? Theme.coral : Theme.ink2).lineLimit(1)
                        if let p = r.progress, p.total > 0, r.status == "downloading" {
                            ProgressView(value: Double(p.current), total: Double(p.total)).tint(Theme.glass)
                        }
                    }
                }
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.12))
        .overlay { if items.isEmpty { StateView(loading: !loaded, emptyTitle: loaded ? "Nothing requested yet." : nil) } }
        .navigationTitle("Requests")
        .refreshable { await load() }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private func statusText(_ r: TPDownloadRequest) -> String {
        switch r.status {
        case "pending_approval": return "Waiting for approval"
        case "queued": return "In line"
        case "downloading": return "Downloading"
        case "processing", "importing": return "Adding to your library"
        case "available": return "In your library"
        case "failed": return r.error ?? "Didn't work"
        case "denied": return "Not approved"
        case "canceled": return "Canceled"
        default: return r.status
        }
    }

    private func load() async {
        items = (try? await AppSession.shared.api.send([TPDownloadRequest].self, "/api/requests", query: ["limit": "50"])) ?? items
        loaded = true
    }
}
