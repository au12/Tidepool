import XCTest

final class PlaylistTaps: XCTestCase {
    override func setUp() { continueAfterFailure = true }
    private func log(_ s: String) {
        let line = "\(Date().timeIntervalSince1970) test: \(s)\n"
        let url = URL(fileURLWithPath: "/tmp/uishots/trace.txt")
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close() }
    }
    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/uishots/probe-\(name).png"))
    }
    private func run(_ name: String, route: String, song: String?, x: CGFloat, y: CGFloat = 0, wait: UInt32, taps: Int = 3) {
        log("=== \(name)")
        let app = XCUIApplication()
        app.launchEnvironment = ["TP_SERVER": "http://localhost:8433", "TP_TOKEN": ProcessInfo.processInfo.environment["TP_TOKEN"] ?? "", "TP_ROUTE": route]
        app.launch()
        log("launched")
        var at = y
        if let song {
            let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", song)).firstMatch
            _ = row.waitForExistence(timeout: 60)
            log("row there")
            sleep(wait)
            at = row.frame.midY / app.frame.height
            log("frame \(row.frame) type \(row.elementType.rawValue) app \(app.frame)")
        } else { sleep(wait) }
        for n in 1...taps {
            log("tap \(n) at \(at)")
            app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: at)).tap()
            log("tapped")
            let b = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Show in Playlist")).firstMatch
            for i in 0..<8 {
                shot("\(name)-\(n)-\(i)")
                log("menu there: \(b.exists)")
            }
            // Close whatever is open.
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.12)).tap()
            sleep(1)
        }
        app.terminate()
    }
    func test1Fresh() { run("a", route: "songs", song: "Afterglow of Lanterns", x: 0.866, wait: 2) }
    func test2Second() { run("b", route: "songs", song: "Afterglow of Lanterns", x: 0.866, wait: 2) }
    func test3Late() { run("c", route: "songs", song: "Afterglow of Lanterns", x: 0.866, wait: 65, taps: 2) }
    func test4Player() { run("d", route: "player", song: nil, x: 0.886, y: 0.117, wait: 12) }
}
