import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(StreamCore)
@testable import StreamCore
#else
@testable import Tidepool
#endif

/// The stream cache against a slow, dropping and dead connection. The same cases as Android's.
final class StreamCacheTests: XCTestCase {
    private let rate = 40_000
    private var server: BadServer!
    private var dir: URL!
    private var cache: StreamCache!
    private let base = Box()

    final class Box: @unchecked Sendable {
        private let lock = NSLock()
        private var _url = URL(string: "http://127.0.0.1")!
        var url: URL { get { lock.lock(); defer { lock.unlock() }; return _url } set { lock.lock(); _url = newValue; lock.unlock() } }
    }

    override func setUp() {
        server = BadServer()
        base.url = server.url
        dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        cache = make()
    }

    override func tearDown() {
        server.stop()
        try? FileManager.default.removeItem(at: dir)
    }

    private func make() -> StreamCache {
        let base = base
        return StreamCache(dir: dir, request: { s, ahead in
            var r = URLRequest(url: base.url.appendingPathComponent(s.key))
            if ahead { r.setValue("download", forHTTPHeaderField: "X-Tidepool-Purpose") }
            return r
        }, artRequest: { URLRequest(url: base.url.appendingPathComponent("art").appendingPathComponent($0)) })
    }

    /// A song of `seconds` at 40 kB/s (MP3 320).
    private func song(_ id: String, seconds: Int = 200, converted: Bool = false) -> StreamSource {
        var x = UInt32(truncatingIfNeeded: id.hashValue) | 1
        let bytes = (0..<(seconds * rate)).map { _ -> UInt8 in x = x &* 1_664_525 &+ 1_013_904_223; return UInt8(x >> 24) }
        server.songs[id] = bytes
        if converted { server.converting.insert(id) }
        return StreamSource(key: id, songID: String(id.prefix { $0 != "." }), params: [:], converted: converted, ext: "mp3", estimatedBytes: Int64(bytes.count), bytesPerSecond: Int64(rate))
    }

    final class Sink: @unchecked Sendable {
        private let lock = NSLock()
        private var _data = Data()
        private var _finished = false
        private var _error: Error?
        var data: Data { lock.lock(); defer { lock.unlock() }; return _data }
        var finished: Bool { lock.lock(); defer { lock.unlock() }; return _finished }
        var error: Error? { lock.lock(); defer { lock.unlock() }; return _error }
        func add(_ d: Data) { lock.lock(); _data.append(d); lock.unlock() }
        func end(_ e: Error?) { lock.lock(); _finished = true; _error = e; lock.unlock() }
    }

    @discardableResult
    private func read(_ s: StreamSource, from: Int64 = 0, to: Int64? = nil) -> Sink {
        let sink = Sink()
        let cache = cache!
        cache.queue.async { _ = cache.open(s, from: from, to: to, deliver: { sink.add($0) }, finish: { sink.end($0) }) }
        return sink
    }

    private func plan(_ cur: StreamSource?, _ ahead: [StreamSource] = [], at: Double = 0, limit: Int64 = 1 << 30, allowed: Bool = true) {
        cache.plan(current: cur, position: at, ahead: ahead, limitBytes: limit, allowed: allowed)
    }

    private func wait(_ seconds: Double = 15, _ what: String = "", file: StaticString = #filePath, line: UInt = #line, _ check: () -> Bool) {
        let end = Date().addingTimeInterval(seconds)
        while !check() {
            if Date() > end { XCTFail("Timed out \(what)", file: file, line: line); return }
            usleep(10_000)
        }
    }

    private func same(_ sink: Sink, _ id: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertNil(sink.error, file: file, line: line)
        XCTAssertTrue(sink.data == Data(server.songs[id]!), "\(id): \(sink.data.count) of \(server.songs[id]!.count) bytes, or different ones", file: file, line: line)
    }

    func testPlaysFromTheFirstBytes() {
        server.bytesPerSecond = 400_000
        let s = song("a")
        plan(s)
        let sink = read(s)
        wait(1) { sink.data.count > 0 }
        XCTAssertFalse(cache.isComplete("a"))
    }

    func testKeepsSongsAheadReadyAndNoMoreThanAsked() {
        let songs = (0..<6).map { song("s\($0)") }
        plan(songs[0], Array(songs[1..<4]))
        wait { (0..<4).allSatisfy { cache.isComplete("s\($0)") } }
        usleep(300_000)
        XCTAssertFalse(server.hits.contains { $0.id == "s4" || $0.id == "s5" })
        XCTAssertTrue(server.hits.allSatisfy { $0.ahead == ($0.id != "s0") })
        let r = read(songs[3])
        wait { r.finished }
        same(r, "s3")
    }

    func testMusicGoesOnThroughADeadZoneAndTheSongsAfterIt() {
        let songs = (0..<4).map { song("s\($0)") }
        plan(songs[0], Array(songs.dropFirst()))
        wait { (0..<4).allSatisfy { cache.isComplete("s\($0)") } }
        server.dead = true
        for s in songs {
            let r = read(s)
            wait(3) { r.finished }
            same(r, s.key)
        }
    }

    func testDroppedConnectionIsPickedUpWhereItStopped() {
        server.bytesPerSecond = 3_000_000
        let s = song("a")
        plan(s)
        let r = read(s)
        wait { server.sent > 1_000_000 }
        server.dead = true
        sleep(2)
        server.dead = false
        server.dropAll()
        wait(20) { r.finished }
        same(r, "a")
        XCTAssertTrue(server.hits.dropFirst().allSatisfy { ($0.from ?? 0) > 500_000 }, "\(server.hits)")
    }

    func testDeadConnectionIsReplacedWithinSeconds() {
        server.bytesPerSecond = 3_000_000
        let s = song("a")
        plan(s)
        let r = read(s)
        wait { server.sent > 1_000_000 }
        server.dead = true
        sleep(9)
        server.dead = false
        wait(20) { r.finished }
        same(r, "a")
    }

    func testSilentConnectionIsReplacedWhenTheNetworkChanges() {
        server.dead = true
        let s = song("a")
        plan(s)
        let r = read(s)
        usleep(500_000)
        server.dead = false
        cache.networkChanged()
        wait(5) { r.finished }
        same(r, "a")
    }

    func testSkippingStartsTheNewSongAtOnceAndDropsTheOldOnes() {
        server.bytesPerSecond = 1_000_000
        let songs = (0..<10).map { song("s\($0)") }
        for i in 0...5 { plan(songs[i], Array(songs[(i + 1)..<min(i + 6, 10)])) }
        let r = read(songs[5])
        wait(1) { r.data.count > 0 }
        wait(20) { cache.isComplete("s5") }
        XCTAssertFalse(cache.isComplete("s1"))
    }

    func testSkipOnADeadConnectionPlaysTheOpeningThatWasSaved() {
        server.bytesPerSecond = 3_000_000
        let songs = (0..<4).map { song("s\($0)") }
        plan(songs[0], Array(songs.dropFirst()))
        wait(20) { server.hits.contains { $0.id == "s3" } }
        server.dead = true
        plan(songs[2], [songs[3]])
        let r = read(songs[2])
        wait(1) { r.data.count >= 19 * rate }
        XCTAssertTrue(cache.hasOpening("s2"))
    }

    func testConvertedSongsHaveNoSizeUntilTheyEnd() {
        server.bytesPerSecond = 5_000_000
        let s = song("a", converted: true)
        plan(s)
        let size = Sink()
        let cache = cache!
        cache.queue.async { cache.whenKnown(s) { size.end($0 == nil ? nil : StreamError.closed) } }
        let r = read(s)
        wait { r.finished && size.finished }
        XCTAssertNil(size.error, "a size was known before the end")
        same(r, "a")
        XCTAssertTrue(cache.isComplete("a"))
    }

    func testCutOffConversionResumes() {
        server.bytesPerSecond = 5_000_000
        let s = song("a", converted: true)
        plan(s)
        let r = read(s)
        wait { server.sent > 1_000_000 }
        server.dropAll()
        wait(20) { r.finished }
        same(r, "a")
    }

    func testConversionSmallerThanExpectedIsStillWhole() {
        server.bytesPerSecond = 5_000_000
        var s = song("a", seconds: 20, converted: true)
        s.estimatedBytes *= 2
        plan(s)
        let r = read(s)
        wait(20) { r.finished }
        same(r, "a")
        XCTAssertTrue(cache.isComplete("a"))
        XCTAssertEqual(server.hits.count, 2)
    }

    func testSeekingJumpsThereAndFillsTheGapLater() {
        server.bytesPerSecond = 4_000_000
        let s = song("a", seconds: 400)
        plan(s)
        wait { server.sent > 200_000 }
        let r = read(s, from: Int64(350 * rate))
        wait(1.5) { r.data.count > 0 }
        wait(20) { cache.isComplete("a") }
        let all = read(s)
        wait { all.finished }
        same(all, "a")
    }

    func testSurvivesARestart() {
        let a = song("a")
        plan(a)
        wait { cache.isComplete("a") }
        cache = make()
        XCTAssertTrue(cache.isComplete("a"))
        server.dead = true
        let r = read(a)
        wait(3) { r.finished }
        same(r, "a")
    }

    func testStaysWithinItsSizeAndKeepsWhatIsComingUp() {
        let songs = (0..<8).map { song("s\($0)", seconds: 100) } // 4 MB each
        let limit: Int64 = 15_000_000
        for i in 0..<6 {
            plan(songs[i], Array(songs[(i + 1)..<(i + 3)]), limit: limit)
            wait { cache.isComplete("s\(i)") && cache.isComplete("s\(i + 1)") }
        }
        wait { cache.isComplete("s7") }
        plan(songs[5], Array(songs[6..<8]), limit: limit)
        wait { cache.bytes <= limit }
        XCTAssertTrue(cache.isComplete("s6") && cache.isComplete("s7"))
        XCTAssertFalse(cache.isComplete("s0"))
    }

    func testPlayedAndSkippedSongsStayForAWhileAlsoAfterARestart() {
        let songs = (0..<10).map { song("s\($0)", seconds: 25) } // 1 MB each
        let limit: Int64 = 8_000_000 // a quarter holds two played songs
        for i in 0..<6 {
            plan(songs[i], Array(songs[(i + 1)..<(i + 4)]), limit: limit)
            // s2 is skipped a moment after it starts.
            wait { (i == 2 || cache.isComplete("s\(i)")) && cache.isComplete("s\(i + 1)") }
        }
        wait { cache.isComplete("s8") }
        XCTAssertTrue(cache.isComplete("s4") && cache.isComplete("s3"))
        XCTAssertFalse(cache.isComplete("s0"))
        XCTAssertLessThanOrEqual(cache.bytes, limit)
        cache = make()
        plan(songs[5], Array(songs[6..<10]), limit: limit)
        wait { cache.isComplete("s8") }
        XCTAssertTrue(cache.isComplete("s4") && cache.isComplete("s3"))
    }

    func testCoversComeWithTheSongsAndGoWithThem() {
        server.covers = ["one": [UInt8](repeating: 1, count: 50_000), "two": [UInt8](repeating: 2, count: 50_000)]
        func covered(_ id: String, _ art: String) -> StreamSource { var s = song(id, seconds: 20); s.art = art; return s }
        func file(_ art: String) -> URL? { StreamCache.artFile(art, in: dir) }
        func asked(_ art: String) -> Int { server.hits.filter { $0.id == "art/\(art)" }.count }
        let a = covered("a", "one"), b = covered("b", "one"), c = covered("c", "two"), d = covered("d", "gone")
        plan(a, [b, c, d])
        wait { file("one") != nil && file("two") != nil && cache.isComplete("d") && asked("gone") == 1 }
        XCTAssertEqual(file("two").flatMap { try? Data(contentsOf: $0) }, Data(server.covers["two"]!))
        usleep(1_500_000)
        XCTAssertEqual(asked("one"), 1)
        XCTAssertEqual(asked("gone"), 1, "a missing cover is asked for once")
        cache = make()
        XCTAssertNotNil(file("one"), "still here after a restart")
        // b still uses the first cover; c is gone and takes the second along.
        plan(b)
        wait { cache.isComplete("b") }
        cache.clear()
        XCTAssertNotNil(file("one"))
        XCTAssertNil(file("two"))
        plan(d)
        cache.clear()
        XCTAssertNil(file("one"))
    }

    func testCoversFollowWhenTheSignalIsBackAlsoForSongsSavedBeforeCoversWere() {
        server.covers = ["one": [UInt8](repeating: 1, count: 50_000)]
        var a = song("a", seconds: 20)
        plan(a)
        wait { cache.isComplete("a") }
        server.dead = true
        a.art = "one"
        let now = cache.best(a)
        XCTAssertEqual(now.art, "one")
        plan(now)
        usleep(500_000)
        XCTAssertNil(StreamCache.artFile("one", in: dir))
        server.dead = false
        server.dropAll()
        wait { StreamCache.artFile("one", in: dir) != nil }
    }

    func testMissingSongFailsABusyServerDoesNot() {
        let a = song("a", seconds: 20)
        server.refuse["a"] = 404
        plan(a)
        let r = read(a)
        wait(3) { r.finished }
        XCTAssertNotNil(r.error)
        let b = song("b", seconds: 20)
        server.refuse["b"] = 503
        plan(b)
        let r2 = read(b)
        usleep(1_500_000)
        XCTAssertFalse(r2.finished)
        server.refuse = [:]
        wait(8) { r2.finished }
        same(r2, "b")
    }

    func testOfflineModeUsesNoNetwork() {
        let a = song("a", seconds: 5)
        plan(a, allowed: false)
        let r = read(a)
        wait(2) { r.finished }
        XCTAssertEqual(r.error as? StreamError, .notSaved)
        XCTAssertTrue(server.hits.isEmpty)
    }

    func testCarriesOnAtANewAddress() {
        server.bytesPerSecond = 3_000_000
        let s = song("a")
        plan(s)
        let r = read(s)
        wait { server.sent > 1_000_000 }
        let away = BadServer()
        defer { away.stop() }
        away.songs = server.songs
        server.dead = true
        base.url = away.url
        usleep(3_100_000)
        cache.networkChanged()
        wait(5) { r.finished }
        same(r, "a")
        XCTAssertTrue(away.hits.allSatisfy { ($0.from ?? 0) > 500_000 })
    }

    // MARK: The order things are fetched in

    private func view(_ key: String, _ have: Range<Int64>...) -> StreamPlanner.View {
        .init(key: key, have: ByteRanges(have), total: 200_000, bytesPerSecond: 1_000)
    }

    func testRanges() {
        var r = ByteRanges([0..<10, 20..<30])
        XCTAssertEqual(r.contiguousEnd(3), 10)
        XCTAssertEqual(r.contiguousEnd(12), 12)
        r.add(10, 20)
        XCTAssertEqual(r.list, [0..<30])
        r.add(5, 8); r.add(50, 60); r.add(40, 45); r.add(28, 55)
        XCTAssertEqual(r.list, [0..<60])
    }

    func testPlanner() {
        typealias Goal = StreamPlanner.Goal
        // The current song alone until it's safe, from where it's playing.
        XCTAssertEqual(StreamPlanner.goals(current: view("a", 0..<29_000), playhead: 0, wants: [], ahead: [view("b")]), [Goal(key: "a", offset: 29_000, urgent: true)])
        XCTAssertTrue(StreamPlanner.goals(current: view("a", 0..<40_000), playhead: 20_000, wants: [], ahead: [view("b")])[0].urgent)
        // Then openings, then whole songs.
        let g = StreamPlanner.goals(current: view("a", 0..<40_000), playhead: 0, wants: [], ahead: [view("b"), view("c", 0..<20_000), view("d"), view("e")])
        XCTAssertEqual(g.map(\.key), ["b", "a", "d", "c", "e"])
        // A seek goes first.
        let v = view("a", 0..<40_000)
        XCTAssertEqual(StreamPlanner.goals(current: v, playhead: 1_000, wants: [.init(view: v, at: 150_000, blocked: true)], ahead: []), [Goal(key: "a", offset: 150_000, urgent: true)])
        // Reading ahead of the playhead isn't a seek.
        XCTAssertFalse(StreamPlanner.goals(current: v, playhead: 0, wants: [.init(view: v, at: 40_000, blocked: true)], ahead: [])[0].urgent)
    }
}
