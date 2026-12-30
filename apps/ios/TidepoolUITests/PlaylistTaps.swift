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
    private func run(_ how: String) {
        log("=== \(how)")
        let app = XCUIApplication()
        app.launchEnvironment = ["TP_SERVER": "http://localhost:8433", "TP_TOKEN": ProcessInfo.processInfo.environment["TP_TOKEN"] ?? "", "TP_ROUTE": "songs", "TP_PROBE": how]
        app.launch()
        for (n, song) in ["Gardens", "Harbor", "Lanterns", "Moons", "Postcards", "Satellites", "Sparrows"].enumerated() {
            let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Afterglow of \(song)")).firstMatch
            _ = row.waitForExistence(timeout: 60)
            if n == 0 { sleep(8) }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.866, dy: row.frame.midY / app.frame.height)).tap()
            let b = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Show in Playlist")).firstMatch
            var seen: [String] = []
            for _ in 0..<5 { seen.append(b.exists ? "yes" : "NO"); usleep(300_000) }
            log("\(how) \(song): \(seen.joined(separator: " "))")
            shot("\(how)-\(n)")
            if b.exists { app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.12)).tap() }
            sleep(1)
        }
        app.terminate()
    }
    func test1None() { run("none") }
    func test2Same() { run("same") }
    func test3Change() { run("change") }
}
