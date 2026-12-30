import XCTest

/// Real taps through the Playlists sheet, against the dev mock. Started by the App screenshots workflow
/// (platforms `taps`), which passes the server's token and collects the screenshots from /tmp/uishots.
final class PlaylistTaps: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    private class func environment(_ route: String) -> [String: String] {
        ["TP_SERVER": "http://localhost:8433", "TP_TOKEN": ProcessInfo.processInfo.environment["TP_TOKEN"] ?? "", "TP_ROUTE": route]
    }

    private func launch(_ route: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = PlaylistTaps.environment(route)
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/uishots/taps-\(name).png"))
    }

    private func button(_ app: XCUIApplication, _ start: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    /// Opens a song's … menu (x across the screen, in line with its title) and picks an item.
    private func pick(_ app: XCUIApplication, _ item: String, song: String, x: CGFloat, shot name: String) {
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", song)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 60), "\(song) is on the page")
        sleep(2)
        pick(app, item, x: x, y: row.frame.midY / app.frame.height, shot: name)
    }

    /// Opens the … menu at this place on the screen and picks an item.
    private func pick(_ app: XCUIApplication, _ item: String, x: CGFloat, y: CGFloat, shot name: String) {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
        let b = button(app, item)
        if !b.waitForExistence(timeout: 15) { shot("failed-\(name)") }
        XCTAssertTrue(b.exists, "\(item) is in the menu")
        shot(name)
        b.tap()
    }

    /// Runs first (they go by name) and checks nothing: the first launch under XCTest on a simulator that
    /// just started stalls for up to a minute, whichever page it opens, and would fail the test it's in.
    func testAWarmUp() {
        XCTExpectFailure("The first launch can stall", strict: false)
        let app = launch("songs")
        _ = app.buttons["More"].firstMatch.waitForExistence(timeout: 90)
        sleep(10)
        app.terminate()
    }

    func testFromAList() {
        let app = launch("songs")
        pick(app, "Show in Playlist", song: "Afterglow of Lanterns", x: 0.866, shot: "1-menu")
        XCTAssertTrue(app.navigationBars["Playlists"].waitForExistence(timeout: 5), "The sheet opens from the menu")
        sleep(1)
        shot("2-sheet")
        // Add with the check, take off again, add again: the row stays put.
        let add = button(app, "Add to ")
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        let name = String(add.label.dropFirst("Add to ".count))
        add.tap()
        let check = app.buttons["Remove from \(name)"]
        XCTAssertTrue(check.waitForExistence(timeout: 3), "It's checked at once")
        check.tap()
        XCTAssertTrue(app.buttons["Add to \(name)"].waitForExistence(timeout: 3))
        app.buttons["Add to \(name)"].tap()
        sleep(1)
        shot("3-added")
        // Open it: the page shows the song.
        button(app, "Open \(name)").tap()
        // The page is scrolled to the song (the third one in Songs).
        sleep(2)
        shot("4-opened")
        XCTAssertFalse(app.navigationBars["Playlists"].exists, "The sheet is gone and the playlist is open")
        XCTAssertTrue(button(app, "Afterglow of Lanterns").exists || app.staticTexts["Afterglow of Lanterns"].exists)
    }

    func testNewPlaylist() {
        let app = launch("songs")
        pick(app, "Add to a Playlist", song: "Afterglow of Lanterns", x: 0.866, shot: "5-menu")
        let new = app.buttons["New Playlist"]
        XCTAssertTrue(new.waitForExistence(timeout: 5))
        new.tap()
        let field = app.textFields["Name the new playlist"]
        XCTAssertTrue(field.waitForExistence(timeout: 3))
        field.tap()
        field.typeText("Beach day")
        shot("6-new")
        app.buttons["Make"].tap()
        XCTAssertTrue(app.buttons["Remove from Beach day"].waitForExistence(timeout: 6), "The new playlist is there, checked")
        sleep(1)
        shot("7-made")
        app.buttons["Done"].tap()
    }

    func testInsideAPlaylist() {
        let app = launch("playlist:ndp-seed-1")
        pick(app, "Remove from This Playlist", song: "Say It Slow", x: 0.925, shot: "8-inside")
        let undo = app.buttons["Undo"]
        XCTAssertTrue(undo.waitForExistence(timeout: 5), "It says so, with an Undo")
        shot("9-removed")
        undo.tap()
        sleep(2)
        shot("10-undone")
    }

    func testFromNowPlaying() {
        let app = launch("player")
        sleep(12)
        pick(app, "Show in Playlist", x: 0.886, y: 0.117, shot: "11-player-menu")
        XCTAssertTrue(app.navigationBars["Playlists"].waitForExistence(timeout: 5), "The sheet opens over Now Playing")
        sleep(1)
        shot("12-player-sheet")
        let open = button(app, "Open ")
        if open.exists {
            open.tap()
            sleep(3)
            shot("13-player-opened")
            XCTAssertFalse(app.navigationBars["Playlists"].exists)
        }
    }
}
