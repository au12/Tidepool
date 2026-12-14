import SwiftUI

/// Internet radio: stations saved in Navidrome, played through Tidepool.
struct RadioView: View {
    @Environment(Player.self) private var player
    @Environment(AppSession.self) private var session
    @State private var stations: [RadioStation] = []
    @State private var loading = true
    @State private var error: String?
    @State private var finding = false

    var body: some View {
        List {
            if stations.isEmpty && !loading {
                StateView(error: error, emptyTitle: "No stations yet. Find one to add it for everyone.", emptySystemImage: "dot.radiowaves.left.and.right")
                    .listRowBackground(Color.clear)
            }
            ForEach(stations) { st in
                Button { player.play(Song.radio(st), context: "Radio") } label: {
                    HStack(spacing: 12) {
                        ArtworkView(source: .server("/api/radio/\(st.id)/icon"), size: 48, radius: 10)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(st.name).foregroundStyle(player.current?.id == "radio:\(st.id)" ? Theme.glass : Theme.ink).lineLimit(1)
                            Text(detail(st)).font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
                        }
                        Spacer()
                        if player.current?.id == "radio:\(st.id)" && player.isPlaying { EqualizerBars() }
                    }
                }
                .swipeActions {
                    if session.me?.isAdmin == true {
                        Button(role: .destructive) { remove(st) } label: { Label("Remove", systemImage: "trash") }
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(PoolBackground(tint: Theme.glass, strength: 0.1))
        .navigationTitle("Radio")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { finding = true } label: { Label("Find stations", systemImage: "plus") }
            }
        }
        .sheet(isPresented: $finding) {
            FindStationsView { stations = $0 }
                .presentationDragIndicator(.visible)
        }
        .refreshable { await load() }
        .task { await load() }
    }

    private func detail(_ st: RadioStation) -> String {
        var parts = [String]()
        if let c = st.country { parts.append(c) }
        if let tags = st.tags, !tags.isEmpty { parts.append(tags.prefix(3).joined(separator: ", ")) }
        if let codec = st.codec { parts.append(codec.uppercased() + (st.bitrate.map { $0 > 0 ? " \($0)" : "" } ?? "")) }
        return parts.isEmpty ? "Internet radio" : parts.joined(separator: " · ")
    }

    private func load() async {
        defer { loading = false }
        do { stations = try await session.api.send([RadioStation].self, "/api/radio"); error = nil } catch { self.error = error.localizedDescription }
    }

    private func remove(_ st: RadioStation) {
        Task {
            do { try await session.api.call("/api/radio/\(st.id)", method: "DELETE"); await load() } catch { Toast.show(error.localizedDescription) }
        }
    }
}

/// Search the community station directory and add one.
struct FindStationsView: View {
    var added: ([RadioStation]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var results: [RadioSearchResult] = []
    @State private var searching = false
    @State private var error: String?
    private let genres = ["jazz", "classical", "ambient", "rock", "pop", "news", "lofi", "country"]

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(genres, id: \.self) { g in
                                Button(g.capitalized) { Task { await search(tag: g) } }
                                    .buttonStyle(.bordered).tint(Theme.glass)
                            }
                        }
                    }
                    .listRowBackground(Color.clear)
                }
                if searching { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.coral) }
                ForEach(results) { r in
                    Button { add(r) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.name).foregroundStyle(Theme.ink).lineLimit(1)
                            Text([r.country, r.codec?.uppercased(), r.tags?.prefix(3).joined(separator: ", ")].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(Theme.ink3).lineLimit(1)
                        }
                    }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Station name")
            .onSubmit(of: .search) { Task { await search() } }
            .navigationTitle("Find stations")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func search(tag: String? = nil) async {
        searching = true
        defer { searching = false }
        var q: [String: String] = [:]
        if let tag { q["tag"] = tag } else { q["q"] = query }
        do { results = try await AppSession.shared.api.send([RadioSearchResult].self, "/api/radio/search", query: q); error = nil } catch { self.error = error.localizedDescription }
    }

    private struct NewStation: Encodable {
        var name: String
        var streamUrl: String
        var homePageUrl: String?
        var favicon: String?
        var tags: [String]?
        var country: String?
        var codec: String?
        var bitrate: Int?
    }

    private func add(_ r: RadioSearchResult) {
        Task {
            do {
                let body = NewStation(name: r.name, streamUrl: r.streamUrl, homePageUrl: r.homePageUrl, favicon: r.favicon, tags: r.tags.map { Array($0.prefix(10)) }, country: r.country, codec: r.codec, bitrate: r.bitrate)
                let list = try await AppSession.shared.api.send([RadioStation].self, "/api/radio", method: "POST", body: body)
                added(list)
                Haptics.success()
                Toast.show("Added \(r.name)")
            } catch {
                Toast.show(error.localizedDescription)
            }
        }
    }
}
