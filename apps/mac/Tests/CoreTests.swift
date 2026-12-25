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
        [{"id":"a","name":"Road trip","kind":"own","owner":null,"coverArt":null,"songCount":2,"removable":true,"songIds":["s1","s2"]},
         {"id":"b","name":"Hers","kind":"shared","owner":"allison","coverArt":"c1","songCount":1,"removable":false,"songIds":["s1"]},
         {"id":"c","name":"Dinner","kind":"family","owner":null,"coverArt":null,"songCount":1,"removable":true,"songIds":["s3"]}]
        """
        let lists = try JSONDecoder().decode([SongPlaylist].self, from: Data(json.utf8))
        XCTAssertEqual(SongPlaylists.containing(["s1"], in: lists, removable: false).map(\.id), ["a", "b"])
        XCTAssertEqual(SongPlaylists.containing(["s1"], in: lists, removable: true).map(\.id), ["a"])
        XCTAssertEqual(SongPlaylists.containing(["s2", "s3"], in: lists, removable: true).map(\.id), ["a", "c"])
        XCTAssertTrue(SongPlaylists.containing(["s9"], in: lists, removable: false).isEmpty)
        XCTAssertEqual(lists[1].about, "By allison · 1 song")
    }

    func testRowsMapToPlacesInThePlaylist() {
        // Offline the page shows fewer songs than the playlist has; copies keep their order.
        let all = ["a", "b", "a", "c"]
        XCTAssertEqual(SongPlaylists.places(of: [1], shown: ["a", "a", "c"], all: all), [2])
        XCTAssertEqual(SongPlaylists.places(of: [0, 2], shown: ["a", "a", "c"], all: all), [0, 3])
        XCTAssertEqual(SongPlaylists.places(of: [7], shown: ["a"], all: all), [])
    }

    func testPlaylistChangesAreNoticed() {
        XCTAssertTrue(SongPlaylists.isChange(method: "GET", path: "/api/subsonic/updatePlaylist"))
        XCTAssertTrue(SongPlaylists.isChange(method: "POST", path: "/tide/api/playlists/remove-songs"))
        XCTAssertTrue(SongPlaylists.isChange(method: "DELETE", path: "/api/household/playlists/f1/songs/s1"))
        XCTAssertFalse(SongPlaylists.isChange(method: "GET", path: "/api/subsonic/getPlaylists"))
        XCTAssertFalse(SongPlaylists.isChange(method: "GET", path: "/api/playlists/songs"))
    }
}
