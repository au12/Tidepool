import SwiftUI

struct TPDeckCard: Decodable, Hashable { var track: TPTrack; var reason: TPFindReason? }
struct TPDeckPage: Decodable { var source: String; var title: String; var cards: [TPDeckCard]; var cursor: String? }

/// Discover's swipe deck, like the web's: right to love, left to skip, up to get it.
/// Each song plays as its card comes up (Settings → Discover), from the catchy part if that's on.
struct DeckView: View {
    /// The page's wash, taken from the top card's art.
    @Binding var tint: Color
    /// Where the cards come from ("foryou", "new", "radio:artist:<id>"…); nil is For you.
    var initialSource: String?
    @Environment(Player.self) private var player
    @Environment(AppSession.self) private var session
    @Environment(AppSettings.self) private var settings
    @State private var source = "foryou"
    @State private var title = "For you"
    @State private var cards: [TPDeckCard] = []
    @State private var cursor: String? = "0"
    @State private var loading = false
    @State private var failed: String?
    @State private var sources: [(id: String, label: String)] = [("foryou", "For you"), ("new", "New releases")]
    /// The song id the player uses for the top card, once we've started it.
    @State private var playingID: String?
    @State private var started = false
    @State private var drag: CGSize = .zero
    @State private var flying: (id: String, to: CGSize)?
    @State private var hearts = 0
    @AppStorage("deck.hintSeen") private var hintSeen = false

    private var top: TPDeckCard? { cards.first }

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                if cards.count > 1 {
                    DeckCardView(card: cards[1]).scaleEffect(0.94).offset(y: 14).opacity(0.7).allowsHitTesting(false)
                }
                if let top {
                    DeckCardView(card: top, drag: drag)
                        .offset(flying?.id == top.track.id ? flying!.to : drag)
                        .rotationEffect(.degrees(Double((flying?.id == top.track.id ? flying!.to.width : drag.width) / 18)))
                        .gesture(swipe)
                        .overlay { if !isTopPlaying(orLoaded: true) && !settings.discoverAutoplay { startButton } }
                        .id(top.track.id)
                        .transition(.identity)
                } else if loading {
                    RoundedRectangle(cornerRadius: 28, style: .continuous).fill(Theme.surface.opacity(0.6))
                        .overlay(ProgressView())
                } else {
                    emptyState
                }
                HeartBurst(trigger: hearts)
            }
            .aspectRatio(0.8, contentMode: .fit)
            .frame(maxWidth: 420, maxHeight: .infinity)
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .layoutPriority(1)

            progress.padding(.horizontal, 28).padding(.top, 14)
            controls.padding(.top, 16)
            HStack(spacing: 14) {
                if let t = top?.track {
                    GetButton(kind: "track", id: t.id, lib: t.lib, req: t.req, source: "deck", wide: true).id(t.id)
                    if let a = t.album {
                        NavigationLink(value: Route.discoverAlbum(a.id)) {
                            Text("See the album").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
                                .padding(.horizontal, 14).frame(height: 40)
                        }
                    }
                }
            }
            .frame(height: 44)
            .padding(.top, 10)
            if !hintSeen, top != nil {
                Text("Swipe right to love it, left to skip, up to get it.")
                    .font(.footnote).foregroundStyle(Theme.ink2).padding(.top, 8)
            }
        }
        .padding(.bottom, 12)
        .task(id: top?.track.album?.cover) {
            guard let c = top?.track.album?.cover, let ui = await ImagePipeline.shared.color(.tidepool(c)) else { return }
            withAnimation(.easeInOut(duration: 0.6)) { tint = Color(uiColor: ui) }
        }
        .toolbar {
            ToolbarItem(placement: .principal) {
                Menu {
                    Picker("Swipe through", selection: Binding(get: { source }, set: { switchTo($0) })) {
                        ForEach(sources, id: \.id) { Text($0.label).tag($0.id) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(title).font(.headline).foregroundStyle(Theme.ink).lineLimit(1)
                        Image(systemName: "chevron.down").font(.caption.weight(.bold)).foregroundStyle(Theme.ink2)
                    }
                }
            }
        }
        .task {
            if cards.isEmpty {
                if let initialSource { source = initialSource }
                await fetch(reset: true)
            }
            if let saved = try? await session.api.send([TPTrack].self, "/api/saved") {
                sources = [("foryou", "For you"), ("new", "New releases")] + saved.prefix(4).map { ("radio:track:\($0.id)", "More like “\($0.title)”") }
            }
        }
        .onChange(of: top?.track.id) { _, _ in autoplayTop() }
        .onAppear { autoplayTop() }
    }

    // MARK: Pieces

    private var startButton: some View {
        Button { playTop() } label: {
            Image(systemName: "play.fill").font(.system(size: 34)).foregroundStyle(Theme.glassInk)
                .frame(width: 84, height: 84).background(Theme.glass, in: Circle()).shadow(radius: 16)
        }
        .accessibilityLabel("Start listening")
    }

    private var progress: some View {
        let on = isTopPlaying(orLoaded: true) && player.duration > 0
        return GeometryReader { g in
            Capsule().fill(Theme.ink.opacity(0.1))
                .overlay(alignment: .leading) {
                    Capsule().fill(Theme.glass).frame(width: on ? g.size.width * min(1, player.currentTime / player.duration) : 0)
                }
        }
        .frame(height: 4)
        .animation(.linear(duration: 0.3), value: player.currentTime)
    }

    private var controls: some View {
        HStack(spacing: 22) {
            Button { fling(.skip) } label: {
                Image(systemName: "xmark").font(.system(size: 24, weight: .bold)).foregroundStyle(Theme.ink)
                    .frame(width: 64, height: 64).background(Theme.surface, in: Circle())
                    .overlay(Circle().strokeBorder(Theme.lineStrong))
            }
            .accessibilityLabel("Skip")
            Button { isTopPlaying(orLoaded: true) ? player.togglePlayPause() : playTop() } label: {
                Image(systemName: isTopPlaying(orLoaded: false) ? "pause.fill" : "play.fill").font(.system(size: 30))
                    .foregroundStyle(Theme.bg).frame(width: 74, height: 74).background(Theme.ink, in: Circle())
            }
            .accessibilityLabel(isTopPlaying(orLoaded: false) ? "Pause" : "Play")
            Button { fling(.love) } label: {
                Image(systemName: "heart.fill").font(.system(size: 26)).foregroundStyle(Theme.coralInk)
                    .frame(width: 64, height: 64).background(Theme.coral, in: Circle())
            }
            .accessibilityLabel("Love")
        }
        .buttonStyle(SquishStyle())
        .disabled(top == nil)
        .opacity(top == nil ? 0.4 : 1)
    }

    @ViewBuilder private var emptyState: some View {
        RoundedRectangle(cornerRadius: 28, style: .continuous).fill(Theme.surface.opacity(0.6))
            .overlay {
                VStack(spacing: 12) {
                    Text(failed == nil ? "That's everything for now" : "Couldn't load songs").font(.headline).foregroundStyle(Theme.ink)
                    Text(failed ?? "Come back tomorrow for a fresh batch, or pick something else to swipe through.")
                        .font(.subheadline).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
                    Button(failed == nil ? "Try another mix" : "Try again") {
                        if failed != nil { Task { await fetch(reset: true) } } else { switchTo(source == "foryou" ? "new" : "foryou") }
                    }
                    .buttonStyle(.borderedProminent)
                }
                .padding(24)
            }
    }

    private var swipe: some Gesture {
        DragGesture()
            .onChanged { drag = $0.translation }
            .onEnded { v in
                let t = v.predictedEndTranslation
                if v.translation.width > 110 || t.width > 260 { fling(.love) }
                else if v.translation.width < -110 || t.width < -260 { fling(.skip) }
                else if v.translation.height < -130 || t.height < -320 { fling(.get) }
                else { withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) { drag = .zero } }
            }
    }

    // MARK: Actions

    enum Verdict { case love, skip, get }

    private func fling(_ v: Verdict) {
        guard let card = top else { return }
        let to: CGSize = switch v {
        case .love: CGSize(width: 600, height: drag.height + 40)
        case .skip: CGSize(width: -600, height: drag.height + 40)
        case .get: CGSize(width: drag.width, height: -900)
        }
        v == .skip ? Haptics.tap() : Haptics.success()
        if v != .skip { hearts += 1 }
        withAnimation(.easeIn(duration: 0.22)) { flying = (card.track.id, to) }
        Task {
            try? await Task.sleep(for: .milliseconds(220))
            drag = .zero
            flying = nil
            cards.removeAll { $0.track.id == card.track.id }
            hintSeen = true
            if cards.isEmpty, playingID != nil, player.isPlaying { player.pause() }
            if cards.count <= 3, cursor != nil, !loading { await fetch(reset: false) }
        }
        Task { await send(v, card.track) }
    }

    private func send(_ v: Verdict, _ t: TPTrack) async {
        struct Feedback: Encodable { var trackId: String; var verdict: String; var source = "deck" }
        try? await session.api.call("/api/feedback", body: Feedback(trackId: t.id, verdict: v == .skip ? "skip" : "love"))
        if v == .get {
            _ = await DiscoverActions.get(kind: "track", id: t.id, source: "deck")
        } else if v == .love, session.me?.prefs?.downloadOnLove == true, t.lib?.state != "full" {
            Toast.show("Loved. Getting \(t.title)")
        }
    }

    private func isTopPlaying(orLoaded: Bool) -> Bool {
        guard let id = playingID, player.current?.id == id else { return false }
        return orLoaded || player.isPlaying
    }

    private func autoplayTop() {
        guard top != nil, settings.discoverAutoplay || started else { return }
        playTop()
    }

    private func playTop() {
        guard let t = top?.track else { return }
        started = true
        let skip = session.me?.prefs?.skipIntro ?? true
        Task {
            guard let song = await DiscoverActions.song(for: t) else { return }
            guard top?.track.id == t.id else { return }
            playingID = song.id
            let at = skip ? DiscoverActions.goodPart(t.duration) : 0
            player.play([song], context: "Discover · \(title)", position: at > 0 ? Double(at) : nil, force: true)
        }
    }

    private func switchTo(_ s: String) {
        guard s != source else { return }
        source = s
        Task { await fetch(reset: true) }
    }

    private func fetch(reset: Bool) async {
        if reset { cards = []; cursor = "0" }
        guard let cur = cursor else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await session.api.send(TPDeckPage.self, "/api/deck", query: ["source": source, "cursor": cur])
            title = page.title
            let seen = Set(cards.map(\.track.id))
            cards += page.cards.filter { !seen.contains($0.track.id) }
            cursor = page.cursor
            failed = nil
        } catch {
            failed = error.localizedDescription
        }
    }
}

/// One card: big art, then the song, artist and why it's here.
private struct DeckCardView: View {
    let card: TPDeckCard
    var drag: CGSize = .zero

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .bottomLeading) {
                ArtworkView(source: card.track.album?.cover.map { .tidepool($0) }, size: g.size.width, radius: 0)
                    .frame(width: g.size.width, height: g.size.height)
                    .clipped()
                LinearGradient(colors: [.clear, .black.opacity(0.82)], startPoint: .center, endPoint: .bottom)
                VStack(alignment: .leading, spacing: 4) {
                    if let r = card.reason?.text, !r.isEmpty {
                        Text(r).font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.8)).lineLimit(1)
                    }
                    Text(card.track.fullTitle).font(Theme.display(26, .heavy)).foregroundStyle(.white).lineLimit(2)
                    HStack(spacing: 6) {
                        if card.track.explicit { Badge(text: "E", color: .white.opacity(0.8)) }
                        Text(card.track.artistLine).font(.headline).foregroundStyle(.white.opacity(0.85)).lineLimit(1)
                        if card.track.lib?.state == "full" {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(.white.opacity(0.85)).accessibilityLabel("In your library")
                        }
                    }
                }
                .padding(20)
                stamp("LOVE", Theme.coral, show: drag.width > 30, opacity: Double((drag.width - 30) / 80))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(22)
                stamp("SKIP", .white, show: drag.width < -30, opacity: Double((-drag.width - 30) / 80))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(22)
                stamp("GET IT", Theme.glass, show: drag.height < -40 && abs(drag.width) < 60, opacity: Double((-drag.height - 40) / 90))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).padding(22)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .shadow(color: .black.opacity(0.3), radius: 20, y: 12)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func stamp(_ text: String, _ color: Color, show: Bool, opacity: Double) -> some View {
        if show {
            Text(text).font(Theme.display(24, .black)).foregroundStyle(color)
                .padding(.horizontal, 12).padding(.vertical, 4)
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(color, lineWidth: 3))
                .opacity(min(1, max(0, opacity)))
        }
    }
}

/// A little burst of hearts when a song is loved.
private struct HeartBurst: View {
    let trigger: Int
    @State private var go = false
    var body: some View {
        ZStack {
            ForEach(0..<6) { i in
                let a = Double(i) / 6 * 2 * .pi
                Image(systemName: "heart.fill").font(.system(size: 26)).foregroundStyle(Theme.coral)
                    .offset(x: go ? cos(a) * 100 : 0, y: go ? sin(a) * 100 - 20 : 0)
                    .scaleEffect(go ? 1.2 : 0.4)
                    .opacity(go ? 0 : (trigger > 0 ? 1 : 0))
            }
        }
        .allowsHitTesting(false)
        .onChange(of: trigger) { _, _ in
            go = false
            Task {
                try? await Task.sleep(for: .milliseconds(16))
                withAnimation(.easeOut(duration: 0.8)) { go = true }
            }
        }
    }
}
