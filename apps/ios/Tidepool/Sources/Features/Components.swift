import SwiftUI
import UIKit

/// One song in a list. Tapping plays from here; long-press shows actions.
struct SongRow: View {
    let song: Song
    var showArt = true
    var number: Int?
    /// Replaces the artist line ("Added by Allison").
    var subtitle: String?
    /// Multi-select: tapping picks the row instead of playing it.
    var selecting = false
    var selected = false
    /// Press and hold: starts selecting (lists that can select). Without it, holding shows the song's actions.
    var onHold: (() -> Void)?
    /// In a playlist you can change: takes this song out of it (Remove from This Playlist).
    var removeHere: (() -> Void)?
    var onTap: () -> Void

    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @State private var held = false

    var body: some View {
        let isCurrent = player.current?.id == song.id
        Button(action: tapped) {
            HStack(spacing: 12) {
                if selecting {
                    Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 22))
                        .foregroundStyle(selected ? Theme.glass : Theme.ink3)
                        .contentTransition(.symbolEffect(.replace))
                }
                if showArt {
                    ArtworkView(source: artSource(song), size: 46, radius: 8)
                } else if let number {
                    Group {
                        if isCurrent && player.isPlaying { EqualizerBars() } else {
                            Text("\(number)").font(.subheadline.monospacedDigit()).foregroundStyle(isCurrent ? Theme.glass : Theme.ink3)
                        }
                    }
                    .frame(width: 26)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(song.title)
                        .font(.body.weight(isCurrent ? .semibold : .regular))
                        .foregroundStyle(isCurrent ? Theme.glass : Theme.ink)
                        .lineLimit(1)
                    HStack(spacing: 5) {
                        DownloadDot(songID: song.id)
                        if favorites.contains(song.id) {
                            Image(systemName: "heart.fill").font(.system(size: 10)).foregroundStyle(Theme.coral)
                        }
                        Text(subtitle ?? (showArt ? [song.artist, song.album].compactMap { $0 }.joined(separator: " · ") : song.artistLine))
                            .font(.subheadline)
                            .foregroundStyle(Theme.ink2)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                if let d = song.duration { Text(formatDuration(Double(d))).font(.footnote.monospacedDigit()).foregroundStyle(Theme.ink3) }
                if !selecting {
                    SongMenu(song: song, removeHere: removeHere) {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.ink2)
                            .frame(width: 32, height: 40)
                            .contentShape(Rectangle())
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowStyle())
        .modifier(RowHold(song: song, onHold: holdAction, removeHere: removeHere))
    }

    private var holdAction: (() -> Void)? {
        guard let onHold else { return nil }
        let flag = $held
        return {
            flag.wrappedValue = true
            onHold()
        }
    }

    private func tapped() {
        // The finger lifting after a hold also counts as a tap; that one only ends the hold.
        if held { held = false; return }
        onTap()
    }
}

/// Holding a row: selects it where the list can select, else shows the song's actions.
private struct RowHold: ViewModifier {
    let song: Song
    let onHold: (() -> Void)?
    let removeHere: (() -> Void)?

    func body(content: Content) -> some View {
        if let onHold {
            content.simultaneousGesture(
                LongPressGesture(minimumDuration: 0.45).onEnded { _ in
                    Haptics.soft()
                    onHold()
                }
            )
        } else {
            content.contextMenu { SongMenuItems(song: song, removeHere: removeHere) } preview: {
                VStack(alignment: .leading, spacing: 8) {
                    ArtworkView(source: artSource(song), size: 240, radius: 14)
                    Text(song.title).font(.headline)
                    Text(song.artistLine).font(.subheadline).foregroundStyle(.secondary)
                }
                .padding()
            }
        }
    }
}

struct RowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(configuration.isPressed ? Theme.ink.opacity(0.06) : .clear)
    }
}

struct SongMenu<Label: View>: View {
    let song: Song
    var removeHere: (() -> Void)?
    @ViewBuilder var label: () -> Label
    var body: some View {
        Menu { SongMenuItems(song: song, removeHere: removeHere) } label: { label() }
    }
}

struct SongMenuItems: View {
    let song: Song
    var removeHere: (() -> Void)?
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @Environment(Downloads.self) private var downloads
    @Environment(Router.self) private var router
    @State private var addToPlaylist = false

    var body: some View {
        Button { player.playNext([song]) } label: { Label("Play Next", systemImage: "text.line.first.and.arrowtriangle.forward") }
        Button { player.append([song], announce: true) } label: { Label("Add to Queue", systemImage: "text.line.last.and.arrowtriangle.forward") }
        if !song.isPreview && !song.isRadio {
            Button { player.startRadio(from: song) } label: { Label("Song Mix", systemImage: "wand.and.stars") }
            Divider()
            Button { favorites.toggle(song.id, song: song) } label: {
                favorites.contains(song.id) ? Label("Remove from Favorites", systemImage: "heart.slash") : Label("Favorite", systemImage: "heart")
            }
            if downloads.state(of: song.id) != nil {
                Button(role: .destructive) { downloads.remove([song.id]) } label: { Label("Remove Download", systemImage: "trash") }
            } else {
                Button { downloads.download([song]) } label: { Label("Download", systemImage: "arrow.down.circle") }
            }
            SongPlaylistItems(song: song, removeHere: removeHere)
            RatingMenu(song: song)
            Menu { FamilyPickerItems(songs: [song]) } label: { Label("Add to Family Playlist", systemImage: "person.2") }
            Divider()
            if let a = song.albumId { Button { router.go(.album(a)) } label: { Label("Go to Album", systemImage: "square.stack") } }
            let artists = song.linkedArtists.filter { $0.id != nil }
            if artists.count > 1 {
                Menu {
                    ForEach(Array(artists.enumerated()), id: \.offset) { _, a in
                        Button(a.name) { if let id = a.id { router.go(.artist(id)) } }
                    }
                } label: { Label("Go to Artist", systemImage: "music.mic") }
            } else if let a = artists.first?.id {
                Button { router.go(.artist(a)) } label: { Label("Go to Artist", systemImage: "music.mic") }
            }
        }
    }
}

/// Add to playlist: every playlist you can change, with the ones that already have the song(s)
/// marked, so nothing lands anywhere twice.
struct PlaylistPickerSheet: View {
    let songs: [Song]
    var dismiss: () -> Void = {}
    @State private var rows: [PlaylistMembership]?
    @State private var failed = false
    @State private var busy: String?

    private var ids: [String] { Array(Set(songs.map(\.id))) }

    var body: some View {
        NavigationStack {
            List {
                if songs.count == 1, let rows {
                    let inside = rows.filter { $0.contains.contains(songs[0].id) }.map(\.name)
                    if !inside.isEmpty {
                        Text("Already in \(ListFormatter.localizedString(byJoining: inside)).")
                            .font(.subheadline).foregroundStyle(Theme.ink2)
                            .listRowBackground(Color.clear)
                    }
                }
                Button {
                    dismiss()
                    PlaylistActions.createWith(songs)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "plus").font(.title3.weight(.semibold)).foregroundStyle(Theme.glass)
                            .frame(width: 44, height: 44).background(Theme.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        Text("New Playlist").foregroundStyle(Theme.ink)
                    }
                }
                if let rows {
                    ForEach(rows) { r in row(r) }
                } else if failed {
                    Text("Couldn't load your playlists.").foregroundStyle(Theme.ink3)
                } else {
                    HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(songs.count == 1 ? "Add to Playlist" : "Add \(songs.count) Songs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: dismiss) } }
        }
        .task {
            do { rows = try await Playlists.membership(ids) } catch { failed = true }
        }
    }

    private func row(_ r: PlaylistMembership) -> some View {
        let have = Set(r.contains)
        let all = ids.allSatisfy { have.contains($0) }
        return Button {
            guard busy == nil else { return }
            busy = r.id
            Task {
                let msg = await Playlists.add(songs, to: r.id, name: r.name, have: have)
                Toast.show(msg)
                Haptics.success()
                dismiss()
            }
        } label: {
            HStack(spacing: 12) {
                ArtworkView(coverArt: r.coverArt, size: 44, radius: 8)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).foregroundStyle(all ? Theme.ink3 : Theme.ink).lineLimit(1)
                    Text(subtitle(r, have: have, all: all)).font(.caption).foregroundStyle(Theme.ink3)
                }
                Spacer()
                if busy == r.id { ProgressView() }
                else if all { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.glass) }
            }
        }
        .disabled(all)
    }

    private func subtitle(_ r: PlaylistMembership, have: Set<String>, all: Bool) -> String {
        if all { return songs.count == 1 ? "Already here" : "All already here" }
        let some = ids.filter { have.contains($0) }.count
        if some > 0 { return "\(some) of \(ids.count) already here" }
        return r.songCount == 1 ? "1 song" : "\(r.songCount) songs"
    }
}

@MainActor
enum PlaylistActions {
    /// Opens the Add to Playlist sheet over whatever is showing (Now Playing included).
    static func pick(_ songs: [Song]) {
        let songs = songs.filter { !$0.isPreview && !$0.isRadio }
        guard !songs.isEmpty else { return }
        present { PlaylistPickerSheet(songs: songs, dismiss: $0) }
    }

    /// Shows a half-height sheet on top of everything; the view gets a closure that closes it.
    static func present<Content: View>(_ content: (@escaping () -> Void) -> Content) {
        guard let top = UIApplication.shared.topViewController else { return }
        weak var host: UIViewController?
        let view = content { host?.dismiss(animated: true) }
            .environment(AppSession.shared)
            .tint(Theme.glass)
            .preferredColorScheme(Theme.isLight ? .light : .dark)
        let vc = UIHostingController(rootView: view)
        host = vc
        if let sheet = vc.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        top.present(vc, animated: true)
    }

    static func add(_ songs: [Song], to p: Playlist) {
        Task {
            Toast.show(await Playlists.add(songs, to: p.id, name: p.name))
            Haptics.success()
        }
    }

    /// "Save as playlist" for the whole queue, in order, in one call.
    static func saveQueue(_ songs: [Song]) {
        let alert = UIAlertController(title: "Save queue as playlist", message: "\(songs.count) songs", preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "Name"; $0.autocapitalizationType = .words; $0.text = Player.shared.contextTitle.map { "\($0) queue" } }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Save", style: .default) { _ in
            let name = alert.textFields?.first?.text?.trimmingCharacters(in: .whitespaces) ?? ""
            guard !name.isEmpty else { return }
            Task { @MainActor in
                do {
                    try await Library.createPlaylist(name: name, songs: songs)
                    Haptics.success()
                    Toast.show("Saved \(name)")
                } catch {
                    Toast.show("Couldn't save the playlist.")
                }
            }
        })
        UIApplication.shared.topViewController?.present(alert, animated: true)
    }

    static func createWith(_ songs: [Song]) {
        let alert = UIAlertController(title: "New Playlist", message: nil, preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "Name"; $0.autocapitalizationType = .words }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Create", style: .default) { _ in
            let name = alert.textFields?.first?.text?.trimmingCharacters(in: .whitespaces) ?? ""
            guard !name.isEmpty else { return }
            Task { @MainActor in
                do {
                    try await Library.createPlaylist(name: name, songs: songs)
                    Haptics.success()
                    Toast.show("Created \(name)")
                } catch {
                    Toast.show("Couldn't create the playlist.")
                }
            }
        })
        UIApplication.shared.topViewController?.present(alert, animated: true)
    }
}

extension UIApplication {
    var topViewController: UIViewController? {
        let scene = connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive } ?? connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var vc = scene?.keyWindow?.rootViewController
        while let presented = vc?.presentedViewController { vc = presented }
        return vc
    }
}

struct EqualizerBars: View {
    @State private var on = false
    var body: some View {
        HStack(alignment: .bottom, spacing: 2) {
            ForEach(0..<3) { i in
                Capsule().fill(Theme.glass)
                    .frame(width: 3, height: on ? [12, 6, 10][i] : [5, 12, 4][i])
                    .animation(.easeInOut(duration: [0.45, 0.35, 0.5][i]).repeatForever(), value: on)
            }
        }
        .frame(height: 13)
        .onAppear { on = true }
    }
}

/// Album tile for grids and horizontal rails.
struct AlbumCard: View {
    let album: Album
    var width: CGFloat? = 150
    var body: some View {
        NavigationLink(value: Route.album(album.id)) {
            VStack(alignment: .leading, spacing: 6) {
                if let width {
                    ArtworkView(coverArt: album.coverArt, size: width, radius: 12)
                } else {
                    FlexibleArtwork(source: album.coverArt.map { .navidrome($0) })
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(album.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(album.artist ?? "").font(.caption).foregroundStyle(Theme.ink2).lineLimit(1)
                }
            }
            .frame(width: width)
        }
        .buttonStyle(SquishStyle())
        .contextMenu { AlbumMenuItems(album: album) }
    }
}

struct AlbumMenuItems: View {
    let album: Album
    @Environment(Player.self) private var player
    @Environment(Favorites.self) private var favorites
    @Environment(Downloads.self) private var downloads
    var body: some View {
        Button { load { player.play($0, context: album.name) } } label: { Label("Play", systemImage: "play") }
        Button { load { player.play($0, shuffle: true, context: album.name) } } label: { Label("Shuffle", systemImage: "shuffle") }
        Button { load { player.playNext($0) } } label: { Label("Play Next", systemImage: "text.line.first.and.arrowtriangle.forward") }
        Button { load { player.append($0, announce: true) } } label: { Label("Add to Queue", systemImage: "text.line.last.and.arrowtriangle.forward") }
        Divider()
        Button { favorites.toggle(album.id, kind: .album) } label: {
            favorites.contains(album.id) ? Label("Remove from Favorites", systemImage: "heart.slash") : Label("Favorite", systemImage: "heart")
        }
        Button { load { downloads.download($0) } } label: { Label("Download", systemImage: "arrow.down.circle") }
    }

    private func load(_ then: @escaping ([Song]) -> Void) {
        Task {
            do { then(try await Library.album(album.id).song ?? []) } catch { Toast.show(error.localizedDescription) }
        }
    }
}

struct ArtistCircle: View {
    let artist: Artist
    var size: CGFloat = 110
    var body: some View {
        NavigationLink(value: Route.artist(artist.id)) {
            VStack(spacing: 8) {
                ArtworkView(coverArt: artist.coverArt, size: size, radius: size / 2)
                Text(artist.name).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(1)
            }
            .frame(width: size)
        }
        .buttonStyle(SquishStyle())
    }
}

/// Loading / error / empty placeholder.
struct StateView: View {
    var loading = false
    var error: String?
    var emptyTitle: String?
    var emptySystemImage = "music.note"
    var retry: (() -> Void)?

    var body: some View {
        VStack(spacing: 14) {
            if loading {
                ProgressView().tint(Theme.glass).controlSize(.large)
            } else if let error {
                Image(systemName: "wifi.exclamationmark").font(.largeTitle).foregroundStyle(Theme.ink3)
                Text(error).font(.callout).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
                if let retry { Button("Try again", action: retry).buttonStyle(.bordered).tint(Theme.glass) }
            } else if let emptyTitle {
                Image(systemName: emptySystemImage).font(.largeTitle).foregroundStyle(Theme.ink3)
                Text(emptyTitle).font(.callout).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
            }
        }
        .padding(40)
        .frame(maxWidth: .infinity)
    }
}

/// The offline banner shown at the top of lists.
struct OfflineBanner: View {
    @Environment(NetworkMonitor.self) private var net
    @Environment(AppSettings.self) private var settings
    var body: some View {
        if net.offline {
            HStack(spacing: 8) {
                Image(systemName: settings.offlineOnly ? "airplane" : "wifi.slash")
                Text(settings.offlineOnly ? "Offline mode. Only downloads play." : "No connection. Downloads still play.")
                Spacer()
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(Theme.sand)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Theme.sand.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.horizontal, 20)
        }
    }
}
