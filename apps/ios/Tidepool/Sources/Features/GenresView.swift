import SwiftUI

/// Every genre in the library, biggest first in each letter.
struct GenresView: View {
    @State private var genres: [Genre]?
    @State private var error: String?
    @State private var filter = ""

    private var shown: [Genre] {
        let all: [Genre] = genres ?? []
        return filter.isEmpty ? all : all.filter { $0.value.localizedCaseInsensitiveContains(filter) }
    }
    private var showState: Bool { genres?.isEmpty ?? true }

    var body: some View {
        List {
            ForEach(shown) { g in
                NavigationLink(value: Route.genre(g.value)) {
                    HStack {
                        Text(g.value).foregroundStyle(Theme.ink)
                        Spacer()
                        if let n = g.albumCount { Text("\(n) album\(n == 1 ? "" : "s")").font(.subheadline).foregroundStyle(Theme.ink3) }
                    }
                }
                .listRowBackground(Theme.surface.opacity(0.5))
            }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .overlay { if showState { StateView(loading: genres == nil && error == nil, error: error, emptyTitle: genres == nil ? nil : "No genres yet.") } }
        .searchable(text: $filter, prompt: "Filter genres")
        .navigationTitle("Genres")
        .task {
            do { genres = try await Playlists.genres() } catch { self.error = error.localizedDescription }
        }
    }
}

/// One genre: shuffle it, or pick an album.
struct GenreView: View {
    let name: String
    @Environment(Player.self) private var player
    @State private var albums: [Album]?
    @State private var error: String?
    private let cols = [GridItem(.adaptive(minimum: 150), spacing: 16)]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 12) {
                    Button { shuffle() } label: {
                        Label("Shuffle \(name)", systemImage: "shuffle").font(.headline)
                            .padding(.horizontal, 20).frame(height: 46)
                            .foregroundStyle(Theme.glassInk).background(Theme.glass, in: Capsule())
                    }
                    .buttonStyle(SquishStyle())
                }
                .padding(.horizontal, 20)
                if let albums {
                    LazyVGrid(columns: cols, spacing: 20) {
                        ForEach(albums) { AlbumCard(album: $0, width: nil) }
                    }
                    .padding(.horizontal, 20)
                } else {
                    StateView(loading: error == nil, error: error)
                }
            }
            .padding(.vertical, 12)
        }
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle(name)
        .task {
            do { albums = try await Playlists.albums(genre: name) } catch { self.error = error.localizedDescription }
        }
    }

    private func shuffle() {
        Task {
            do {
                let songs = try await Playlists.songs(genre: name, count: 300)
                if songs.isEmpty { Toast.show("Nothing to shuffle in \(name)."); return }
                player.play(songs, shuffle: true, context: "Genre · \(name)", force: true)
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }
}

/// Star ratings (Navidrome's own), remembered here so menus show the new value straight away.
@Observable @MainActor
final class Ratings {
    static let shared = Ratings()
    private var local: [String: Int] = [:]
    func rating(_ song: Song) -> Int { local[song.id] ?? song.userRating ?? 0 }
    nonisolated static func stars(_ n: Int) -> String { String(repeating: "★", count: n) }
    func set(_ song: Song, _ stars: Int) {
        local[song.id] = stars
        Task {
            if await Library.action("setRating", ["id": song.id, "rating": String(stars)]) {
                let msg: String = stars == 0 ? "Rating cleared" : "Rated \(Ratings.stars(stars))"
                Toast.show(msg)
            } else {
                Toast.show("Couldn't save the rating.")
            }
        }
    }
}

/// A Rate submenu for song menus.
struct RatingMenu: View {
    let song: Song
    @State private var ratings = Ratings.shared
    var body: some View {
        let r: Int = ratings.rating(song)
        let title: String = r > 0 ? "Rating: \(Ratings.stars(r))" : "Rate"
        Menu {
            ForEach([5, 4, 3, 2, 1], id: \.self) { (n: Int) in
                let label: String = Ratings.stars(n)
                Button { ratings.set(song, n) } label: {
                    if r == n { Label(label, systemImage: "checkmark") } else { Text(label) }
                }
            }
            if r > 0 { Button("Clear Rating") { ratings.set(song, 0) } }
        } label: {
            Label(title, systemImage: "star")
        }
    }
}
