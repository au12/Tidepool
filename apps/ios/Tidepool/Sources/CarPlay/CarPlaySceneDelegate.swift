import CarPlay
import UIKit

/// CarPlay: Home, Playlists, Downloads and Favorites, plus the system Now Playing screen.
/// Needs the CarPlay audio entitlement, which comes with a paid Apple developer account.
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var interface: CPInterfaceController?

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
        interface = interfaceController
        MainActor.assumeIsolated { setUp() }
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didDisconnectInterfaceController interfaceController: CPInterfaceController) {
        interface = nil
    }

    @MainActor
    private func setUp() {
        guard AppSession.shared.isSignedIn else {
            let t = CPListTemplate(title: "Tidepool", sections: [CPListSection(items: [CPListItem(text: "Sign in on your iPhone first", detailText: nil)])])
            interface?.setRootTemplate(t, animated: false, completion: nil)
            return
        }
        let home = CPListTemplate(title: "Home", sections: [])
        home.tabImage = UIImage(systemName: "house.fill")
        let playlists = CPListTemplate(title: "Playlists", sections: [])
        playlists.tabImage = UIImage(systemName: "music.note.list")
        let downloads = CPListTemplate(title: "Downloads", sections: [])
        downloads.tabImage = UIImage(systemName: "arrow.down.circle.fill")
        let favorites = CPListTemplate(title: "Favorites", sections: [])
        favorites.tabImage = UIImage(systemName: "heart.fill")
        let tabs = CPTabBarTemplate(templates: [home, playlists, downloads, favorites])
        interface?.setRootTemplate(tabs, animated: false, completion: nil)

        Task {
            await fillHome(home)
            await fillPlaylists(playlists)
            fillDownloads(downloads)
            await fillFavorites(favorites)
        }
    }

    // MARK: Lists

    @MainActor
    private func fillHome(_ t: CPListTemplate) async {
        let shuffle = CPListItem(text: "Shuffle all", detailText: "Your whole library", image: UIImage(systemName: "shuffle"))
        shuffle.handler = { [weak self] _, done in
            MainActor.assumeIsolated {
                Player.shared.shuffleAll()
                self?.showNowPlaying()
            }
            done()
        }
        var sections = [CPListSection(items: [shuffle])]
        if let recent = try? await Library.albums("recent", size: 12), !recent.isEmpty {
            sections.append(CPListSection(items: recent.map(albumItem), header: "Jump back in", sectionIndexTitle: nil))
        }
        if let newest = try? await Library.albums("newest", size: 12), !newest.isEmpty {
            sections.append(CPListSection(items: newest.map(albumItem), header: "Recently added", sectionIndexTitle: nil))
        }
        t.updateSections(sections)
    }

    @MainActor
    private func fillPlaylists(_ t: CPListTemplate) async {
        let list = (try? await Library.playlists()) ?? []
        let items = list.map { p -> CPListItem in
            let item = CPListItem(text: p.name, detailText: "\(p.songCount ?? 0) songs")
            loadImage(p.coverArt, into: item)
            item.handler = { [weak self] _, done in
                MainActor.assumeIsolated {
                    Task {
                        if let songs = try? await Library.playlist(p.id).entry { self?.pushSongs(songs, title: p.name) }
                        done()
                    }
                }
            }
            return item
        }
        t.updateSections([CPListSection(items: items)])
    }

    @MainActor
    private func fillDownloads(_ t: CPListTemplate) {
        let d = Downloads.shared
        var sections: [CPListSection] = []
        if !d.allSongs.isEmpty {
            let all = CPListItem(text: "Shuffle downloads", detailText: "\(d.allSongs.count) songs", image: UIImage(systemName: "shuffle"))
            all.handler = { [weak self] _, done in
                MainActor.assumeIsolated {
                    Player.shared.play(Downloads.shared.allSongs, shuffle: true, context: "Downloads")
                    self?.showNowPlaying()
                }
                done()
            }
            sections.append(CPListSection(items: [all]))
        }
        let albums = d.albums.map { c -> CPListItem in
            let item = CPListItem(text: c.name, detailText: c.artist)
            loadImage(c.coverArt, into: item)
            item.handler = { [weak self] _, done in
                MainActor.assumeIsolated {
                    let songs = Downloads.shared.allSongs.filter { $0.albumId == c.id }
                        .sorted { ($0.discNumber ?? 1, $0.track ?? 0) < ($1.discNumber ?? 1, $1.track ?? 0) }
                    self?.pushSongs(songs, title: c.name)
                }
                done()
            }
            return item
        }
        if !albums.isEmpty { sections.append(CPListSection(items: albums, header: "Albums", sectionIndexTitle: nil)) }
        if sections.isEmpty { sections = [CPListSection(items: [CPListItem(text: "No downloads yet", detailText: "Download music on your iPhone to play it anywhere")])] }
        t.updateSections(sections)
    }

    @MainActor
    private func fillFavorites(_ t: CPListTemplate) async {
        await Favorites.shared.refresh()
        let songs = Favorites.shared.songs
        t.updateSections([CPListSection(items: songItems(songs, context: "Favorites"))])
    }

    // MARK: Helpers

    @MainActor
    private func albumItem(_ a: Album) -> CPListItem {
        let item = CPListItem(text: a.name, detailText: a.artist)
        loadImage(a.coverArt, into: item)
        item.handler = { [weak self] _, done in
            MainActor.assumeIsolated {
                Task {
                    if let songs = try? await Library.album(a.id).song { self?.pushSongs(songs, title: a.name) }
                    done()
                }
            }
        }
        return item
    }

    @MainActor
    private func songItems(_ songs: [Song], context: String) -> [CPListItem] {
        songs.prefix(CPListTemplate.maximumItemCount).enumerated().map { i, s in
            let item = CPListItem(text: s.title, detailText: s.artistLine)
            loadImage(s.coverArt, into: item)
            item.handler = { [weak self] _, done in
                MainActor.assumeIsolated {
                    Player.shared.play(songs, startAt: i, context: context)
                    self?.showNowPlaying()
                }
                done()
            }
            return item
        }
    }

    @MainActor
    private func pushSongs(_ songs: [Song], title: String) {
        let t = CPListTemplate(title: title, sections: [CPListSection(items: songItems(songs, context: title))])
        interface?.pushTemplate(t, animated: true, completion: nil)
    }

    private func showNowPlaying() {
        guard let interface, interface.topTemplate !== CPNowPlayingTemplate.shared else { return }
        interface.pushTemplate(CPNowPlayingTemplate.shared, animated: true, completion: nil)
    }

    private func loadImage(_ coverArt: String?, into item: CPListItem) {
        guard let coverArt else { return }
        Task {
            if let img = await ImagePipeline.shared.image(.navidrome(coverArt), size: 300) {
                await MainActor.run { item.setImage(img) }
            }
        }
    }
}
