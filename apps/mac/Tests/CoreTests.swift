import XCTest
@testable import Tidepool

/// The shared engine's plain logic, as the Mac app builds it.
@MainActor
final class CoreTests: XCTestCase {
    func testServerAddressIsNormalized() {
        XCTAssertEqual(AppSession.normalize("music.example.com/")?.absoluteString, "https://music.example.com")
        XCTAssertEqual(AppSession.normalize(" http://10.0.0.5:8686 ")?.absoluteString, "http://10.0.0.5:8686")
        XCTAssertNil(AppSession.normalize("   "))
    }

    func testQualityLabels() {
        var s = Song(id: "1", title: "Blue")
        s.suffix = "flac"; s.bitDepth = 24; s.samplingRate = 96000
        XCTAssertEqual(s.qualityLabel, "FLAC 24/96")
        XCTAssertTrue(s.isHiRes)
        s = Song(id: "2", title: "Red")
        s.suffix = "mp3"; s.bitRate = 320
        XCTAssertEqual(s.qualityLabel, "MP3 320")
    }

    func testStreamingAsStoredWhenNoConversionIsNeeded() {
        var mp3 = Song(id: "1", title: "Blue")
        mp3.suffix = "mp3"; mp3.bitRate = 256
        XCTAssertEqual(AudioQuality.mp3_320.streamParams(for: mp3)["format"], "raw")
        XCTAssertEqual(AudioQuality.original.streamParams(for: mp3)["format"], "raw")

        var flac = Song(id: "2", title: "Red")
        flac.suffix = "flac"
        let p = AudioQuality.aac_256.streamParams(for: flac)
        XCTAssertEqual(p["format"], "aac")
        XCTAssertEqual(p["maxBitRate"], "256")
    }

    func testMacFilesLiveInTheAppsOwnFolders() {
        XCTAssertTrue(AppPaths.support.path.hasSuffix("/Application Support/com.au12.tidepool"), AppPaths.support.path)
        XCTAssertTrue(AppPaths.caches.path.hasSuffix("/Caches/com.au12.tidepool"), AppPaths.caches.path)
    }

    func testUserAgentNamesTheMac() {
        XCTAssertTrue(API.userAgent.contains("Mac OS X"), API.userAgent)
    }

    func testDurations() {
        XCTAssertEqual(formatDuration(0), "0:00")
        XCTAssertEqual(formatDuration(61.9), "1:01")
        XCTAssertEqual(formatDuration(3725), "1:02:05")
        XCTAssertEqual(formatLongDuration(3900), "1 hr 5 min")
    }

    func testSidebarAndRoutesNavigate() {
        let nav = Nav.shared
        nav.selection = .albums
        nav.open(.album("a1"))
        nav.open(.album("a1"))
        XCTAssertEqual(nav.path, [.album("a1")], "Opening the same page twice doesn't stack it")
        nav.selection = .artists
        XCTAssertEqual(nav.path, [], "Changing the sidebar place starts fresh")
    }

    // MARK: Show in Playlist, Remove from Playlist

    func testWhichPlaylistsASongIsOn() throws {
        let json = """
        [{"id":"a","name":"Road trip","kind":"own","owner":null,"coverArt":null,"songCount":2,"removable":true,"songIds":["s1","s2","s1b"],"changed":"2026-12-30","copies":{"s1b":"s1"}},
         {"id":"b","name":"Hers","kind":"shared","owner":"allison","coverArt":"c1","songCount":1,"removable":false,"songIds":["s1"]},
         {"id":"c","name":"Dinner","kind":"family","owner":null,"coverArt":null,"songCount":1,"removable":true,"songIds":["s3"]}]
        """
        let lists = try JSONDecoder().decode([SongPlaylist].self, from: Data(json.utf8))
        XCTAssertEqual(SongPlaylists.containing(["s1"], in: lists, removable: false).map(\.id), ["a", "b"])
        XCTAssertEqual(SongPlaylists.containing(["s1"], in: lists, removable: true).map(\.id), ["a"])
        XCTAssertEqual(SongPlaylists.containing(["s2", "s3"], in: lists, removable: true).map(\.id), ["a", "c"])
        XCTAssertTrue(SongPlaylists.containing(["s9"], in: lists, removable: false).isEmpty)
        XCTAssertEqual(lists[1].about, "By allison · 1 song")
        // The copy on the best-of counts, and opens at the copy that's on the playlist.
        XCTAssertEqual(lists[0].place(of: "s1b"), "s1")
        XCTAssertEqual(lists[0].place(of: "s2"), "s2")
        XCTAssertNil(lists[0].place(of: "s3"))
        // Kept on disk between launches.
        XCTAssertEqual(try JSONDecoder().decode([SongPlaylist].self, from: JSONEncoder().encode(lists)), lists)
    }

    /// Records what was sent; each call waits for `go` when it's slow.
    @MainActor private final class FakePlaylists {
        var calls: [String] = []
        var slow = false
        var fail: Error?

        func answer(_ call: String, undo: String? = nil) async throws -> PlaylistChange {
            calls.append(call)
            while slow { try await Task.sleep(for: .milliseconds(5)) }
            if let fail { throw fail }
            return PlaylistChange(undo: undo)
        }

        func editor(_ songs: [String]) -> PlaylistEditor {
            PlaylistEditor(songs: songs, change: { s, add, remove in
                try await self.answer((add.isEmpty ? "remove " : "add ") + s.joined(), undo: remove.isEmpty ? nil : "token")
            }, undo: { try await self.answer("undo " + $0) })
        }
    }

    private func roadTrip() throws -> SongPlaylist {
        try JSONDecoder().decode(SongPlaylist.self, from: Data(#"{"id":"a","name":"Road trip","kind":"own","songCount":2,"removable":true,"songIds":["s1","s2"]}"#.utf8))
    }

    @MainActor func testUncheckingAndCheckingAgainPutsTheSongBack() async throws {
        let server = FakePlaylists(), p = try roadTrip()
        let e = server.editor(["s1"])
        XCTAssertEqual(e.held(p), .all)
        e.toggle(p)
        XCTAssertEqual(e.held(p), .none, "It shows at once")
        try await Task.sleep(for: .milliseconds(50))
        e.toggle(p)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(server.calls, ["remove s1", "undo token"])
        XCTAssertEqual(e.held(p), .all)
        XCTAssertEqual(server.editor(["s1", "s9"]).held(p), .some)
    }

    @MainActor func testQuickTapsEndAsTheyLook() async throws {
        let server = FakePlaylists(), p = try roadTrip()
        server.slow = true
        let e = server.editor(["s1"])
        for _ in 0..<4 { e.toggle(p); try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(server.calls, ["remove s1"])
        server.slow = false
        try await Task.sleep(for: .milliseconds(80))
        XCTAssertEqual(server.calls, ["remove s1", "undo token"])
        XCTAssertEqual(e.held(p), .all)
    }

    @MainActor func testAFailedChangeGoesBackAndSaysWhy() async throws {
        let server = FakePlaylists(), p = try roadTrip()
        server.fail = APIError.server("Not found.")
        let e = server.editor(["s1"])
        e.toggle(p)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(e.held(p), .all)
        XCTAssertEqual(e.problems["a"], "Your Tidepool server needs an update for this.")
    }

    func testPlaylistChangesAreNoticed() {
        XCTAssertTrue(SongPlaylists.isChange(method: "GET", path: "/api/subsonic/updatePlaylist"))
        XCTAssertTrue(SongPlaylists.isChange(method: "POST", path: "/tide/api/playlists/change"))
        XCTAssertTrue(SongPlaylists.isChange(method: "DELETE", path: "/api/household/playlists/f1/songs/s1"))
        XCTAssertFalse(SongPlaylists.isChange(method: "GET", path: "/api/subsonic/getPlaylists"))
        XCTAssertFalse(SongPlaylists.isChange(method: "GET", path: "/api/playlists/songs"))
    }
}
