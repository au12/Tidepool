import XCTest

/// Does a real tap on a song's menu open Show in Playlist? (3.6.2 as released)
final class MenuCheck: XCTestCase {
    private func launch(_ route: String) -> XCUIApplication {
        let app = XCUIApplication()
        let env = ProcessInfo.processInfo.environment
        app.launchEnvironment = ["TP_SERVER": "http://localhost:8433", "TP_TOKEN": env["TP_TOKEN"] ?? "", "TP_ROUTE": route]
        app.launch()
        return app
    }

    private func shot(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? png.write(to: URL(fileURLWithPath: "/tmp/uishots/\(name).png"))
    }

    private func tryMenu(_ route: String, y: CGFloat, name: String) {
        let app = launch(route)
        sleep(8)
        shot("\(name)-0")
        for (i, item) in ["Show in Playlist…", "Add to Playlist…"].enumerated() {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.925, dy: y)).tap()
            let b = app.buttons[item]
            let there = b.waitForExistence(timeout: 5)
            shot("\(name)-\(i)a-menu")
            print("CHECK \(name) menu item \(item):", there)
            if there { b.tap() }
            sleep(3)
            shot("\(name)-\(i)b-after")
            print("CHECK \(name) sheet open:", app.navigationBars[i == 0 ? "Show in Playlist" : "Add to Playlist"].exists, app.navigationBars.allElementsBoundByIndex.map(\.identifier))
            for t in ["Done", "Cancel"] where app.buttons[t].exists { app.buttons[t].tap(); break }
            sleep(1)
        }
    }

    func testSongs() { tryMenu("songs", y: 0.45, name: "songs") }
    func testPlaylist() { tryMenu("playlist:ndp-seed-1", y: 0.8, name: "playlist") }
    func testPlayer() { tryMenu("player", y: 0.09, name: "player") }
}
