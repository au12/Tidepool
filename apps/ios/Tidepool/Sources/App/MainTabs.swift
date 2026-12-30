import SwiftUI

struct MainTabs: View {
    @Environment(Router.self) private var router
    @Environment(Player.self) private var player

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.tab) {
            NavigationStack(path: $router.home) { HomeView().routes() }
                .miniPlayerInset()
                .tabItem { Label("Home", systemImage: "house.fill") }
                .tag(Tab.home)
            NavigationStack(path: $router.search) { SearchView().routes() }
                .miniPlayerInset()
                .tabItem { Label("Search", systemImage: "magnifyingglass") }
                .tag(Tab.search)
            NavigationStack(path: $router.library) { LibraryView().routes() }
                .miniPlayerInset()
                .tabItem { Label("Library", systemImage: "square.stack.fill") }
                .tag(Tab.library)
            NavigationStack(path: $router.discover) { TodayView().routes() }
                .miniPlayerInset()
                .tabItem { Label("Discover", systemImage: "sparkles") }
                .tag(Tab.discover)
        }
        .modifier(BottomAccessory())
        .task { await SongPlaylists.shared.restore(); SongPlaylists.shared.refreshIfStale() }
        .sheet(isPresented: $router.showPlayer) {
            NowPlayingView()
                .overlay { ToastOverlay() }
                .presentationDragIndicator(.hidden)
                .presentationCornerRadius(32)
        }
        .confirmationDialog("Replace your queue?", isPresented: Binding(get: { player.pendingReplace != nil }, set: { if !$0 { player.resolvePendingReplace(.cancel) } }), titleVisibility: .visible) {
            Button("Replace queue", role: .destructive) { player.resolvePendingReplace(.replace) }
            Button("Add to queue instead") { player.resolvePendingReplace(.addToQueue) }
            Button("Cancel", role: .cancel) { player.resolvePendingReplace(.cancel) }
        } message: {
            Text("You've lined up \(player.upNext.count) songs. Playing this will replace them.")
        }
        .task {
            await AppSession.shared.chooseAddress()
            await Favorites.shared.refresh()
            Scrobbler.shared.flush()
            Downloads.shared.resumePending()
            ConnectClient.shared.start()
            await AppSession.shared.refreshMe()
            await AppSession.shared.chooseAddress()
            await Bookmarks.shared.refresh()
            await Downloads.shared.syncPlaylists()
        }
    }
}

/// Where the mini player goes. iOS 26's tab bar accessory only shows on iPhone with the new (Liquid Glass) design;
/// the app opts out of that design (`UIDesignRequiresCompatibility`), and then iPhone never draws the accessory.
/// So iPhone in that mode, and iOS 18, put the mini player above the tab bar themselves; iPad keeps the accessory.
enum MiniPlayerPlacement {
    static let usesAccessory: Bool = {
        guard #available(iOS 26.0, *) else { return false }
        if UIDevice.current.userInterfaceIdiom == .pad { return true }
        let classic = Bundle.main.object(forInfoDictionaryKey: "UIDesignRequiresCompatibility") as? Bool ?? false
        return !classic
    }()
}

/// The tab bar accessory, where it shows (see `MiniPlayerPlacement`).
private struct BottomAccessory: ViewModifier {
    @Environment(Player.self) private var player
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), MiniPlayerPlacement.usesAccessory {
            // Applied unconditionally: toggling it would rebuild the TabView and lose navigation.
            content.tabViewBottomAccessory { MiniPlayer(style: .accessory) }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

extension View {
    func miniPlayerInset() -> some View { modifier(MiniPlayerInset()) }
}

private struct MiniPlayerInset: ViewModifier {
    @Environment(Player.self) private var player
    func body(content: Content) -> some View {
        if MiniPlayerPlacement.usesAccessory {
            content
        } else {
            inset(content)
        }
    }

    @ViewBuilder private func inset(_ content: Content) -> some View {
        // Read here, in body, so the bar appears the moment something starts playing.
        let show = player.hasQueue
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            if show {
                MiniPlayer(style: .floating).padding(.horizontal, 8).padding(.bottom, 6)
            }
        }
    }
}
