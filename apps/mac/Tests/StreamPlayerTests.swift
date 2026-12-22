import AVFoundation
import XCTest
@testable import Tidepool

/// AVPlayer itself, playing through the stream cache from a server on a bad connection.
@MainActor
final class StreamPlayerTests: XCTestCase {
    private var server: BadServer!
    private var dir: URL!
    private var cache: StreamCache!
    private let player = AVQueuePlayer()
    private var ended: [String] = []
    private var failures: [String] = []
    private var tokens: [NSObjectProtocol] = []
    private let began = Date()

    override func setUp() async throws {
        server = BadServer()
        dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let url = server.url
        cache = StreamCache(dir: dir, request: { s, _ in URLRequest(url: url.appendingPathComponent(s.key)) })
        player.isMuted = true
        for name in [Notification.Name.AVPlayerItemDidPlayToEndTime, .AVPlayerItemFailedToPlayToEndTime] {
            tokens.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] n in
                let title = (n.object as? SongItem)?.song.id ?? "?"
                let error = String(describing: n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] ?? "")
                MainActor.assumeIsolated {
                    if name == .AVPlayerItemDidPlayToEndTime { self?.ended.append(title) } else { self?.failures.append("\(title) \(error)") }
                    self?.log("\(name.rawValue) \(title) \(error)")
                }
            })
        }
    }

    override func tearDown() async throws {
        player.removeAllItems()
        tokens.forEach(NotificationCenter.default.removeObserver)
        server.stop()
        try? FileManager.default.removeItem(at: dir)
    }

    private func log(_ s: String) { print("STREAM: \(name) +\(String(format: "%.2f", Date().timeIntervalSince(began))) \(s)") }

    /// Silence as a real MP3 at 320 kbps: a frame with an empty body is a valid one.
    private func song(_ id: String, seconds: Double, converted: Bool, guess: Double = 1) -> SongItem {
        let frame: [UInt8] = [0xFF, 0xFB, 0xE0, 0x04] + [UInt8](repeating: 0, count: 1040)
        let frames = Int(seconds * 44_100 / 1_152)
        var bytes: [UInt8] = []
        bytes.reserveCapacity(frames * frame.count)
        for _ in 0..<frames { bytes += frame }
        server.songs[id] = bytes
        if converted { server.converting.insert(id) }
        let whole = Int64(seconds)
        let source = StreamSource(key: id, songID: id, params: [:], converted: converted, ext: "mp3",
                                  estimatedBytes: converted ? Int64(Double(whole * 40_000) * guess) : Int64(bytes.count), bytesPerSecond: 40_000)
        let loader = StreamLoader(source: source, cache: cache)
        return SongItem(asset: loader.makeAsset(), entryID: UUID(), song: Song(id: id, title: id), loader: loader)
    }

    private var planned = Date.distantPast

    /// Once a second the app tells the cache what's playing and what's next (`Player.watchStream`).
    private func plan() {
        guard Date().timeIntervalSince(planned) >= 1 else { return }
        planned = Date()
        let songs = player.items().compactMap { ($0 as? SongItem)?.loader?.source }
        cache.plan(current: songs.first, position: max(0, time), ahead: Array(songs.dropFirst()), limitBytes: 1 << 30, allowed: true)
    }

    private func wait(_ seconds: Double, _ what: String, file: StaticString = #filePath, line: UInt = #line, _ check: () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while !check() {
            plan()
            if Date() > end {
                XCTFail("Timed out: \(what). status \(player.timeControlStatus.rawValue) \(player.reasonForWaitingToPlay?.rawValue ?? "") at \(player.currentTime().seconds) item \(player.currentItem?.status.rawValue ?? -1) \(String(describing: player.currentItem?.error)) hits \(server.hits.count) failures \(failures)", file: file, line: line)
                return
            }
            try? await Task.sleep(for: .milliseconds(20))
        }
    }

    private var time: Double { player.currentTime().seconds }

    private func playThrough(converted: Bool) async {
        let a = song("a", seconds: 5.6, converted: converted), b = song("b", seconds: 4.4, converted: converted)
        player.insert(a, after: nil)
        player.insert(b, after: a)
        player.play()
        await wait(3, "start") { time > 0.05 }
        log("started; hits \(server.hits)")
        await wait(9, "first song ends") { ended == ["a"] }
        let gap = Date()
        await wait(3, "second song starts") { player.currentItem === b && time > 0.05 }
        log("next after \(Date().timeIntervalSince(gap)); durations \(a.duration.seconds) \(b.duration.seconds)")
        await wait(9, "second song ends") { ended == ["a", "b"] }
        XCTAssertEqual(failures, [])
    }

    func testStoredSongsPlayThrough() async { await playThrough(converted: false) }
    func testConvertedSongsPlayThrough() async { await playThrough(converted: true) }

    /// Told far too large a size, a song still ends where its sound ends.
    func testBadGuessOfTheSizeStillEndsOnTime() async {
        let a = song("a", seconds: 5.6, converted: true, guess: 1.6)
        player.insert(a, after: nil)
        player.play()
        await wait(3, "start") { time > 0.05 }
        await wait(9, "it ends") { ended == ["a"] }
        XCTAssertEqual(a.currentTime().seconds, 5.6, accuracy: 0.2)
        XCTAssertEqual(failures, [])
    }

    func testStartsFastWhileTheRestIsStillComing() async {
        // Four times as fast as it plays: two minutes take half a minute to fetch.
        server.bytesPerSecond = 160_000
        for converted in [false, true] {
            player.removeAllItems()
            let s = song(converted ? "c" : "r", seconds: 120, converted: converted)
            let asked = Date()
            player.insert(s, after: nil)
            player.play()
            await wait(6, "start") { time > 0.05 }
            let took = Date().timeIntervalSince(asked)
            log("converted \(converted): sound after \(took), \(cache.bytes) bytes here, hits \(server.hits)")
            XCTAssertLessThan(took, 3)
            XCTAssertFalse(cache.isComplete(converted ? "c" : "r"))
        }
    }

    func testCarriesOnAfterTheSignalWasGone() async {
        server.bytesPerSecond = 160_000
        player.insert(song("a", seconds: 60, converted: true), after: nil)
        player.play()
        await wait(6, "start") { time > 0.5 }
        server.dead = true
        let lost = Date()
        await wait(10, "nine seconds") { Date().timeIntervalSince(lost) >= 9 }
        log("dead for 9 s, at \(time), status \(player.timeControlStatus.rawValue)")
        server.dead = false
        let at = time
        await wait(12, "music again") { time > at + 1 }
        log("music again; \(cache.bytes) bytes here")
        await wait(25, "all of it here") { cache.isComplete("a") }
        log("all here at \(time)")
        XCTAssertEqual(failures, [])
    }

    func testSeeksInASongThatIsStillBeingConverted() async {
        server.bytesPerSecond = 400_000
        player.insert(song("a", seconds: 60, converted: true), after: nil)
        player.play()
        await wait(6, "start") { time > 0.2 }
        await player.seek(to: CMTime(seconds: 40, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        await wait(10, "plays from there") { time > 40.3 }
        log("seeked, hits \(server.hits)")
        XCTAssertEqual(failures, [])
    }
}
