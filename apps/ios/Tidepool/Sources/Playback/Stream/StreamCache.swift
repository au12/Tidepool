import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

enum StreamError: LocalizedError, Equatable {
    /// The server says no and asking again won't help (the song is gone, the sign-in expired).
    case refused(String)
    /// The app may not use the network (offline mode) and the song isn't all here.
    case notSaved
    case closed

    var errorDescription: String? {
        switch self {
        case .refused(let m): return m
        case .notSaved: return "Not saved on this device"
        case .closed: return "Closed"
        }
    }
}

/// Streams songs through files on the device, so playback starts on the first bytes, a lost signal
/// is picked up where it left off, and the songs coming up are here before they're needed.
///
/// The player reads through `open`, which waits for bytes instead of failing. What is fetched, and
/// in which order, is `StreamPlanner`'s job; this class runs at most two connections to do it.
/// Everything happens on `queue`.
final class StreamCache: NSObject, @unchecked Sendable {
    let queue = DispatchQueue(label: "tidepool.stream", qos: .userInitiated)
    private let dir: URL
    /// Builds the request for a song now, so a new address or sign-in counts from the next attempt on.
    private let request: @Sendable (_ source: StreamSource, _ ahead: Bool) -> URLRequest?
    private let artRequest: @Sendable (String) -> URLRequest?
    private let artDir: URL
    private let note: @Sendable (_ message: String, _ details: [String: String]) -> Void
    /// The server didn't answer: a chance to look for another address (home or away).
    private let onUnreachable: @Sendable () -> Void
    private var session: URLSession!

    private var entries: [String: Entry] = [:]
    private var fetches: [String: Fetch] = [:]
    private var byTask: [ObjectIdentifier: Fetch] = [:]
    /// Newest first.
    private var reads: [Read] = []

    private var current: StreamSource?
    private var position: Double = 0
    private var ahead: [StreamSource] = []
    private var limitBytes: Int64 = 1 << 30
    private var allowed = true
    /// Failures in a row to reach the server, and when to try again.
    private var misses = 0
    private var retryAt = Date.distantPast
    private var lastByte = Date()
    private var ticking = false
    private var dirty = false
    private var savedAt = Date.distantPast
    private var pumping = false
    private var roomy = true
    private var roomChecked = Date.distantPast
    /// Covers that are here, and when to ask again for ones that wouldn't come.
    private var artHere: Set<String> = []
    private var artAgain: [String: Date] = [:]
    private var artBusy = false

    init(dir: URL,
         request: @escaping @Sendable (_ source: StreamSource, _ ahead: Bool) -> URLRequest?,
         artRequest: @escaping @Sendable (_ art: String) -> URLRequest? = { _ in nil },
         note: @escaping @Sendable (_ message: String, _ details: [String: String]) -> Void = { _, _ in },
         onUnreachable: @escaping @Sendable () -> Void = {}) {
        self.dir = dir
        self.request = request
        self.artRequest = artRequest
        artDir = dir.appendingPathComponent("art", isDirectory: true)
        self.note = note
        self.onUnreachable = onUnreachable
        super.init()
        try? FileManager.default.createDirectory(at: artDir, withIntermediateDirectories: true)
        session = makeSession()
        queue.sync { load() }
    }

    private func makeSession() -> URLSession {
        let c = URLSessionConfiguration.ephemeral
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.urlCache = nil
        c.timeoutIntervalForRequest = 60
        c.httpMaximumConnectionsPerHost = 4
        #if canImport(Darwin)
        c.waitsForConnectivity = false
        c.networkServiceType = .avStreaming
        #endif
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 1
        q.underlyingQueue = queue
        return URLSession(configuration: c, delegate: self, delegateQueue: q)
    }

    // MARK: What the player tells us

    /// The song playing and the ones to have ready after it, in play order.
    func plan(current: StreamSource?, position: Double, ahead: [StreamSource], limitBytes: Int64, allowed: Bool) {
        queue.async { [self] in
            self.current = current
            self.position = position
            var seen = Set([current?.key].compactMap { $0 })
            self.ahead = ahead.filter { seen.insert($0.key).inserted }
            self.limitBytes = limitBytes
            self.allowed = allowed
            for s in [current].compactMap({ $0 }) + self.ahead { entries[s.key]?.used = Date() }
            if !allowed { reads.forEach(feed) }
            pump()
        }
    }

    func moved(to seconds: Double) {
        queue.async { [self] in
            position = seconds
            pump()
        }
    }

    /// The network changed: try again right away, on a fresh connection.
    func networkChanged() {
        queue.async { [self] in
            misses = 0
            retryAt = .distantPast
            if fetches.values.contains(where: { !$0.flowing(within: 3) }) || fetches.isEmpty { renewSession() }
            pump()
        }
    }

    // MARK: Looking

    /// All of the song is here.
    func isComplete(_ key: String) -> Bool { queue.sync { entries[key]?.complete == true } }

    /// The first `seconds` of the song are here (or all of it), so it starts without the network.
    func hasOpening(_ key: String, seconds: Int64 = 10) -> Bool {
        queue.sync {
            guard let e = entries[key] else { return false }
            return e.complete || e.have.contiguousEnd(0) >= seconds * e.source.bytesPerSecond
        }
    }

    /// The copy to play for a song that exists in several qualities: a whole one, else one that has
    /// less left to fetch than `wanted` would take from the start, else `wanted`.
    func best(_ wanted: StreamSource) -> StreamSource {
        // Songs saved by earlier versions don't know their cover.
        func with(_ s: StreamSource) -> StreamSource { var s = s; s.art = wanted.art; return s }
        return queue.sync {
            let copies = entries.values.filter { $0.source.songID == wanted.songID && $0.failure == nil }
            if let whole = copies.filter(\.complete).max(by: { $0.source.bytesPerSecond < $1.source.bytesPerSecond }) { return with(whole.source) }
            if let same = entries[wanted.key] { return with(same.source) }
            func left(_ e: Entry) -> Int64 { max(e.total ?? e.source.estimatedBytes, e.have.end) - e.have.bytes }
            return copies.filter { $0.have.bytes > 0 && left($0) < wanted.estimatedBytes }
                .max { $0.have.bytes < $1.have.bytes }.map { with($0.source) } ?? wanted
        }
    }

    /// The cover saved with a song that's here. Safe to call from anywhere.
    static func artFile(_ art: String, in dir: URL) -> URL? {
        let f = dir.appendingPathComponent("art", isDirectory: true).appendingPathComponent(artName(art))
        return FileManager.default.fileExists(atPath: f.path) ? f : nil
    }

    var bytes: Int64 { queue.sync { entries.values.reduce(0) { $0 + $1.have.bytes } } }

    /// How long nothing has come in from the server, in seconds.
    var quiet: TimeInterval { queue.sync { Date().timeIntervalSince(lastByte) } }

    /// Forgets every song that isn't playing.
    func clear() {
        queue.sync {
            for e in Array(entries.values) where !isOpen(e) && e.source.key != current?.key { drop(e) }
            save()
            pump()
        }
    }

    // MARK: Reading

    /// A stretch of a song a player asked for. `deliver` gets the bytes in order as they come in,
    /// `finish` ends it. All callbacks run on `queue`.
    final class Read {
        fileprivate let entry: Entry
        let start: Int64
        /// Where the stretch ends (nil: the end of the song).
        let end: Int64?
        fileprivate(set) var at: Int64
        fileprivate var feeding = false
        fileprivate var done = false
        fileprivate var handle: FileHandle?
        fileprivate let deliver: (Data) -> Void
        fileprivate let finish: (Error?) -> Void

        fileprivate init(entry: Entry, start: Int64, end: Int64?, deliver: @escaping (Data) -> Void, finish: @escaping (Error?) -> Void) {
            self.entry = entry
            self.start = start
            self.end = end
            self.at = start
            self.deliver = deliver
            self.finish = finish
        }

        fileprivate var blocked: Bool { !done && entry.have.contiguousEnd(at) <= at }
    }

    /// Call on `queue`.
    func open(_ source: StreamSource, from start: Int64, to end: Int64?, deliver: @escaping (Data) -> Void, finish: @escaping (Error?) -> Void) -> Read {
        let e = entry(source)
        e.used = Date()
        // Someone wants to hear it now: forget earlier trouble and ask again.
        e.failure = nil
        e.notBefore = .distantPast
        let r = Read(entry: e, start: start, end: end, deliver: deliver, finish: finish)
        reads.insert(r, at: 0)
        queue.async { [self] in feed(r); pump() }
        return r
    }

    /// Call on `queue`. `finish` isn't called any more.
    func close(_ read: Read) {
        guard !read.done else { return }
        end(read)
        pump()
    }

    /// Call on `queue`. Tells once the server has answered for this song: its size, if that's known.
    func whenKnown(_ source: StreamSource, _ block: @escaping (Int64?) -> Void) {
        let e = entry(source)
        if e.total != nil || e.answered { block(e.total) } else { e.onKnown.append(block) }
    }

    private func end(_ r: Read) {
        r.done = true
        try? r.handle?.close()
        r.handle = nil
        reads.removeAll { $0 === r }
    }

    private static let chunk: Int64 = 256 * 1024

    /// Hands over what's here, a piece at a time, so a player that has enough can say so in between.
    private func feed(_ r: Read) {
        guard !r.done, !r.feeding else { return }
        let e = r.entry
        let stop = min(r.end ?? .max, e.total ?? .max)
        if r.at >= stop { end(r); r.finish(nil); return }
        let here = min(e.have.contiguousEnd(r.at), stop)
        if here > r.at {
            do {
                if r.handle == nil { r.handle = try FileHandle(forReadingFrom: e.file) }
                try r.handle!.seek(toOffset: UInt64(r.at))
                guard let d = try r.handle!.read(upToCount: Int(min(here - r.at, StreamCache.chunk))), !d.isEmpty else {
                    throw StreamError.refused("The saved song is damaged")
                }
                r.at += Int64(d.count)
                r.deliver(d)
            } catch {
                end(r)
                r.finish(error)
                return
            }
            r.feeding = true
            queue.async { [self] in r.feeding = false; feed(r) }
            return
        }
        if let f = e.failure { end(r); r.finish(f) } else if !allowed { end(r); r.finish(StreamError.notSaved) }
    }

    private func isOpen(_ e: Entry) -> Bool { reads.contains { $0.entry === e } }

    // MARK: Deciding what to fetch

    fileprivate final class Entry {
        let source: StreamSource
        let file: URL
        var art: String?
        /// When it was last the song playing.
        var played: Date?
        var have = ByteRanges()
        var total: Int64?
        var used = Date()
        var failure: Error?
        /// The server answered a range request with that range (a finished conversion, or the plain file).
        var ranged: Bool
        /// Don't fetch it before this time (the server was busy, or the song won't stream).
        var notBefore = Date.distantPast
        var failures = 0
        var gone = false
        var answered = false
        /// Where a conversion ended sooner than expected, until a second look confirms it.
        var shortEnd: Int64?
        var onKnown: [(Int64?) -> Void] = []

        init(_ source: StreamSource, dir: URL) {
            self.source = source
            art = source.art
            file = dir.appendingPathComponent(StreamCache.fileName(source.key))
            ranged = !source.converted
        }

        var complete: Bool { total.map { have.contiguousEnd(0) >= $0 } ?? false }
        var view: StreamPlanner.View { .init(key: source.key, have: have, total: total, bytesPerSecond: source.bytesPerSecond) }
        var size: Int64 { total ?? source.estimatedBytes }
    }

    private func entry(_ s: StreamSource) -> Entry {
        if let e = entries[s.key] {
            // Saved before covers were, or the album has another cover now.
            if let art = s.art, art != e.art {
                let old = e.art
                e.art = art
                dirty = true
                if let old { forgetArt(old) }
            }
            return e
        }
        let e = Entry(s, dir: dir)
        entries[s.key] = e
        return e
    }

    private func pump() {
        // Closing connections can call back in here.
        guard !pumping else { return }
        pumping = true
        defer { pumping = false }
        let now = Date()
        let cur = current.map(entry)
        cur?.played = now
        let recent = recentlyPlayed(cur)
        // Songs ahead stay within the size people allowed (the next one always may come).
        var budget = limitBytes * 9 / 10 - (cur?.size ?? 0) - recent.reduce(0) { $0 + $1.have.bytes }
        var coming: [Entry] = []
        for s in ahead {
            let e = entry(s)
            budget -= e.size
            if !coming.isEmpty && budget < 0 { break }
            coming.append(e)
        }
        makeRoom([cur].compactMap { $0 } + coming, recent)
        checkSpace(now)

        let live = reads.filter { $0.entry.failure == nil }
        let wants = live.map { r in
            // An open song that isn't playing yet needs its opening, not everything the player would take.
            StreamPlanner.Want(view: r.entry.view, at: r.entry === cur || r.blocked && r.start > 0 ? r.at : r.start, blocked: r.blocked)
        }
        var playhead: Int64 = 0
        if let cur { playhead = min(Int64(position) * cur.source.bytesPerSecond, max(0, (cur.total ?? .max) - 1)) }
        let goals = !allowed ? [] : StreamPlanner.goals(
            current: cur?.failure == nil ? cur?.view : nil,
            playhead: playhead,
            wants: wants,
            ahead: roomy ? coming.filter { $0.failure == nil && $0.notBefore <= now }.map(\.view) : []
        ).filter { entries[$0.key]!.notBefore <= now }
        let todo = goals.first?.urgent == true ? Array(goals.prefix(1)) : Array(goals.prefix(StreamPlanner.parallel))

        let playing = Set([cur?.source.key].compactMap { $0 } + wants.filter(\.blocked).map(\.view.key))
        for f in Array(fetches.values) {
            let g = todo.first { $0.key == f.entry.source.key }
            // Waiting in the server's line for downloads while someone listens: ask again as playback.
            let promoted = f.ahead && !f.answered && f.entry.source.converted && playing.contains(f.entry.source.key)
            if g == nil || promoted || !f.leads(to: g!.offset) { stop(f) }
        }
        if now >= retryAt {
            for g in todo where fetches[g.key] == nil {
                start(entries[g.key]!, at: g.offset, ahead: !playing.contains(g.key))
            }
        }
        let artLeft = allowed && fetchArt([cur].compactMap { $0 } + coming, idle: goals.first?.urgent != true, now)
        let later = allowed && ([cur].compactMap { $0 } + coming + live.map(\.entry)).contains { $0.notBefore > now }
        if !ticking && (artLeft || !fetches.isEmpty || !todo.isEmpty || dirty || later) {
            ticking = true
            let wait = retryAt > now ? min(1, max(0.05, retryAt.timeIntervalSince(now))) : 1
            queue.asyncAfter(deadline: .now() + wait) { [weak self] in self?.tick() }
        }
    }

    /// Once a second while something is going on: spots dead connections and retries when it's time.
    private func tick() {
        ticking = false
        if fetches.values.contains(where: { $0.stalled(misses) }) {
            missed("No data for a while")
            renewSession()
        }
        if dirty, Date().timeIntervalSince(savedAt) > 5 { save() }
        pump()
    }

    private static let backoff: [TimeInterval] = [0.3, 1, 2, 3, 5]

    /// The server couldn't be reached. Waits a little longer each time, up to a few seconds.
    private func missed(_ why: String) {
        guard Date() >= retryAt else { return }
        retryAt = Date().addingTimeInterval(StreamCache.backoff[min(misses, StreamCache.backoff.count - 1)])
        misses += 1
        if misses == 3 { note("Lost the server while streaming", ["error": why]) }
        if misses >= 2 { onUnreachable() }
    }

    /// Lets go of every connection. A dead one would otherwise be used again for the next try,
    /// until the system notices, which can take a minute or more.
    private func renewSession() {
        for f in Array(fetches.values) { stop(f) }
        let old = session!
        session = makeSession()
        old.invalidateAndCancel()
    }

    private func checkSpace(_ now: Date) {
        #if canImport(Darwin)
        guard now.timeIntervalSince(roomChecked) > 30 else { return }
        roomChecked = now
        let v = try? dir.resourceValues(forKeys: [.volumeAvailableCapacityKey])
        roomy = (v?.volumeAvailableCapacity ?? .max) > 300 * 1024 * 1024
        #endif
    }

    /// The songs that finished or were skipped last. They keep up to a quarter of the space, so going
    /// back or playing one again doesn't need the network.
    private func recentlyPlayed(_ cur: Entry?) -> [Entry] {
        let next = Set(ahead.map(\.key))
        var room = limitBytes / 4
        return entries.values.filter { $0.played != nil && $0 !== cur && !next.contains($0.source.key) && $0.have.bytes > 0 }
            .sorted { $0.played! > $1.played! }
            .prefix(StreamCache.recent)
            .prefix { room -= $0.have.bytes; return room >= 0 }
    }

    /// Deletes the songs played longest ago until everything fits, the last few played after all others.
    private func makeRoom(_ needed: [Entry], _ recent: [Entry]) {
        let keep = Set(needed.map(\.source.key))
        let late = Set(recent.map(\.source.key))
        func order(_ a: Entry, _ b: Entry) -> Bool {
            let (x, y) = (late.contains(a.source.key), late.contains(b.source.key))
            return x == y ? a.used < b.used : y
        }
        var over = entries.values.reduce(0) { $0 + $1.have.bytes } - limitBytes
        if over > 0 {
            for e in entries.values.filter({ !keep.contains($0.source.key) && $0.have.bytes > 0 && !isOpen($0) }).sorted(by: order) {
                over -= e.have.bytes
                drop(e)
                if over <= 0 { break }
            }
        }
        // Songs that were only ever looked at.
        for (k, e) in entries where e.have.bytes == 0 && !keep.contains(k) && fetches[k] == nil && !isOpen(e) && e.onKnown.isEmpty { entries[k] = nil }
    }

    private func drop(_ e: Entry) {
        if let f = fetches[e.source.key] { stop(f) }
        e.gone = true
        entries[e.source.key] = nil
        try? FileManager.default.removeItem(at: e.file)
        if let art = e.art { forgetArt(art) }
        dirty = true
    }

    // MARK: Covers

    /// How many played songs to hold on to.
    private static let recent = 10

    /// Deletes a cover once no song here uses it.
    private func forgetArt(_ art: String) {
        guard !entries.values.contains(where: { $0.art == art }) else { return }
        artAgain[art] = nil
        if artHere.remove(art) != nil { try? FileManager.default.removeItem(at: artDir.appendingPathComponent(StreamCache.artName(art))) }
    }

    /// Gets the next missing cover for songs that have begun to arrive, one at a time and never while
    /// the song playing needs the connection. True while there are covers left to get.
    private func fetchArt(_ songs: [Entry], idle: Bool, _ now: Date) -> Bool {
        let missing = songs.filter { $0.have.bytes > 0 }.compactMap(\.art).filter { !artHere.contains($0) && artAgain[$0] != .distantFuture }
        guard idle, !artBusy, now >= retryAt, let art = missing.first(where: { artAgain[$0] ?? .distantPast <= now }) else { return !missing.isEmpty }
        guard var r = artRequest(art) else { artAgain[art] = .distantFuture; return missing.count > 1 }
        r.timeoutInterval = 20
        artBusy = true
        // The answer comes in on `queue`, like everything else from the session.
        session.dataTask(with: r) { [weak self] data, response, _ in
            self?.gotArt(art, data, response as? HTTPURLResponse)
        }.resume()
        return true
    }

    private func gotArt(_ art: String, _ data: Data?, _ response: HTTPURLResponse?) {
        artBusy = false
        let code = response?.statusCode ?? 0
        let image = code == 200 && response?.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("image/") == true
        if image, let data, !data.isEmpty {
            if entries.values.contains(where: { $0.art == art }),
               (try? data.write(to: artDir.appendingPathComponent(StreamCache.artName(art)), options: .atomic)) != nil {
                artHere.insert(art)
            } else {
                artAgain[art] = Date().addingTimeInterval(5)
            }
        } else {
            // The server has no such cover: don't ask again. Otherwise it's the connection.
            let never = code != 0 && code < 500 && code != 429 && code != 408
            artAgain[art] = never ? .distantFuture : Date().addingTimeInterval(5)
        }
        pump()
    }

    // MARK: Fetching

    fileprivate final class Fetch {
        let entry: Entry
        let offset: Int64
        let ahead: Bool
        let task: URLSessionDataTask
        /// The next byte this connection delivers.
        var at: Int64
        var lastByte = Date()
        var answered = false
        var stopped = false
        var handle: FileHandle?
        /// Why the answer was no good.
        var problem: Error?

        init(entry: Entry, offset: Int64, ahead: Bool, task: URLSessionDataTask) {
            self.entry = entry
            self.offset = offset
            self.ahead = ahead
            self.task = task
            at = offset
        }

        func flowing(within seconds: TimeInterval) -> Bool { answered && Date().timeIntervalSince(lastByte) < seconds }

        func stalled(_ misses: Int) -> Bool {
            // Once a song is flowing, six seconds without a byte means the connection is dead.
            // Before that, Navidrome may be waiting for a free converter.
            var patience: TimeInterval = answered ? 6 : entry.source.converted ? (ahead ? 40 : 25) : 12
            // Just lost the signal: a request sent before it came back never gets an answer, so ask again soon.
            if !answered && misses > 0 { patience = min(patience, TimeInterval(2 + 3 * misses)) }
            return Date().timeIntervalSince(lastByte) > patience
        }

        /// This connection gets to `want` by itself soon, or there's no better way to get there.
        func leads(to want: Int64) -> Bool {
            if !answered { return want == offset || !entry.ranged }
            if want < at { return false }
            return want - at <= 256 * 1024 || !entry.ranged
        }
    }

    private struct Busy: LocalizedError {
        var message: String
        var wait: TimeInterval
        var errorDescription: String? { message }
    }

    private func start(_ e: Entry, at offset: Int64, ahead: Bool) {
        guard var r = request(e.source, ahead) else { return }
        r.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if offset > 0 { r.setValue("bytes=\(offset)-", forHTTPHeaderField: "Range") }
        let task = session.dataTask(with: r)
        let f = Fetch(entry: e, offset: offset, ahead: ahead, task: task)
        #if canImport(Darwin)
        task.priority = ahead ? URLSessionTask.lowPriority : URLSessionTask.highPriority
        #endif
        fetches[e.source.key] = f
        byTask[ObjectIdentifier(task)] = f
        task.resume()
    }

    private func stop(_ f: Fetch) {
        guard !f.stopped else { return }
        f.stopped = true
        if fetches[f.entry.source.key] === f { fetches[f.entry.source.key] = nil }
        byTask[ObjectIdentifier(f.task)] = nil
        try? f.handle?.close()
        f.handle = nil
        f.task.cancel()
    }

    /// Checks the answer's headers. Throws when there's nothing to read.
    private func accept(_ r: HTTPURLResponse, _ f: Fetch) throws {
        let e = f.entry
        let type = r.value(forHTTPHeaderField: "Content-Type") ?? ""
        let range = r.value(forHTTPHeaderField: "Content-Range") ?? ""
        if r.statusCode == 416 {
            // Asked past the end: the answer says how long the song really is.
            guard let size = range.split(separator: "/").last.flatMap({ Int64($0) }) else { throw URLError(.badServerResponse) }
            if size != e.have.contiguousEnd(0) { try restart(e) } else { e.total = size; dirty = true }
            throw Busy(message: "Asked past the end", wait: 0)
        }
        if r.statusCode == 429 || r.statusCode == 408 || r.statusCode >= 500 {
            let wait = min(20, max(1, r.value(forHTTPHeaderField: "Retry-After").flatMap(TimeInterval.init) ?? 3))
            // Someone is waiting to hear this one: don't wait the whole time the server suggests.
            throw Busy(message: "Server returned \(r.statusCode)", wait: f.ahead ? wait : min(wait, 3))
        }
        guard (200..<300).contains(r.statusCode) else { throw StreamError.refused("Server returned \(r.statusCode)") }
        // Navidrome reports failures (no converter, song missing) as JSON with a 200.
        if type.contains("json") || type.contains("xml") || type.contains("html") { throw Busy(message: "The server couldn't send this song", wait: 2) }

        var size: Int64?
        if r.statusCode == 206 {
            // "bytes 100-199/200"
            let parts = range.replacingOccurrences(of: "bytes ", with: "").split(whereSeparator: { "-/".contains($0) })
            guard let first = parts.first.flatMap({ Int64($0) }) else { throw URLError(.badServerResponse) }
            f.at = first
            size = parts.last.flatMap { Int64($0) }
            e.ranged = true
        } else {
            // From the top, whatever we asked for (a conversion still running). Bytes that are
            // already here are the same ones, so they're simply written again.
            f.at = 0
            size = r.expectedContentLength > 0 ? r.expectedContentLength : nil
            if f.offset > 0 { e.ranged = false }
        }
        if let size {
            if (e.total != nil && e.total != size) || size < e.have.end {
                try restart(e)
                throw Busy(message: "The song changed on the server", wait: 0)
            }
            e.total = size
        }
        f.answered = true
        f.lastByte = Date()
        if !FileManager.default.fileExists(atPath: e.file.path) { _ = FileManager.default.createFile(atPath: e.file.path, contents: nil) }
        f.handle = try FileHandle(forWritingTo: e.file)
        known(e)
    }

    private func known(_ e: Entry) {
        e.answered = true
        let blocks = e.onKnown
        e.onKnown = []
        blocks.forEach { $0(e.total) }
    }

    /// The song changed on the server (new tags, say): what's here no longer fits it.
    private func restart(_ e: Entry) throws {
        if e.have.bytes > 0, isOpen(e) { throw StreamError.refused("The song changed on the server") }
        e.have.clear()
        e.total = nil
        try? FileManager.default.removeItem(at: e.file)
        dirty = true
    }

    private func got(_ data: Data, _ f: Fetch) {
        let e = f.entry
        guard !f.stopped, !e.gone, let h = f.handle else { return }
        do {
            try h.seek(toOffset: UInt64(f.at))
            try h.write(contentsOf: data)
        } catch {
            f.problem = StreamError.refused(error.localizedDescription)
            f.task.cancel()
            return
        }
        e.have.add(f.at, f.at + Int64(data.count))
        f.at += Int64(data.count)
        f.lastByte = Date()
        lastByte = f.lastByte
        misses = 0
        e.failures = 0
        dirty = true
        if e.complete { save() }
        // Reached a stretch that's already here (from before a seek).
        if f.at > f.offset, e.have.contiguousEnd(f.at) > f.at { stop(f) }
        for r in reads where r.entry === e { feed(r) }
        pump()
    }

    private func finished(_ f: Fetch, _ error: Error?) {
        let e = f.entry
        byTask[ObjectIdentifier(f.task)] = nil
        try? f.handle?.close()
        f.handle = nil
        guard !f.stopped else { return }
        f.stopped = true
        if fetches[e.source.key] === f { fetches[e.source.key] = nil }
        var problem = f.problem ?? error
        if problem == nil {
            if f.at == 0 {
                problem = Busy(message: "The server sent an empty song", wait: 3)
            } else if let total = e.total {
                if f.at < total { problem = URLError(.networkConnectionLost) }
            } else if f.at < e.source.estimatedBytes * 95 / 100 - e.source.bytesPerSecond, e.shortEnd != f.at {
                // The system calls a conversion that was cut off a finished one. Ask for the rest: the
                // server either has more, or says (416, or the same end again) that this is all of it.
                e.shortEnd = f.at
                problem = URLError(.networkConnectionLost)
            } else {
                e.total = f.at
                save()
            }
        }
        if let problem { failed(e, problem, ahead: f.ahead) }
        for r in reads where r.entry === e { feed(r) }
        pump()
    }

    private func failed(_ e: Entry, _ error: Error, ahead: Bool) {
        if let b = error as? Busy {
            if b.wait == 0 { return }
            e.failures += 1
            // Only a song that keeps failing is given up on, and then only for now.
            if e.failures >= 5 {
                e.failures = 0
                e.failure = StreamError.refused(b.message)
                e.notBefore = Date().addingTimeInterval(60)
                known(e)
            } else {
                e.notBefore = Date().addingTimeInterval(b.wait)
            }
        } else if case StreamError.refused(let m) = error {
            e.failure = error
            e.notBefore = Date().addingTimeInterval(60)
            note("The server wouldn't stream a song", ["song": e.source.songID, "error": m, "ahead": String(ahead)])
            known(e)
        } else {
            missed(error.localizedDescription)
        }
    }

    // MARK: Remembering across launches

    private struct Saved: Codable {
        var source: StreamSource
        var ranges: ByteRanges
        var total: Int64?
        var used: Date
        var played: Date?
    }

    fileprivate static func fileName(_ key: String) -> String {
        safe(key) + ".part"
    }

    private static func artName(_ art: String) -> String { safe(art) + ".img" }

    private static func safe(_ name: String) -> String {
        String(name.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "." ? $0 : "_" })
    }

    private var indexFile: URL { dir.appendingPathComponent("index.json") }

    private func load() {
        let fm = FileManager.default
        let saved = (try? Data(contentsOf: indexFile)).flatMap { try? JSONDecoder().decode([Saved].self, from: $0) } ?? []
        for s in saved {
            let e = Entry(s.source, dir: dir)
            e.have = s.ranges
            e.total = s.total
            e.used = s.used
            e.played = s.played
            e.answered = true
            let size = ((try? fm.attributesOfItem(atPath: e.file.path))?[.size] as? NSNumber)?.int64Value ?? -1
            if s.ranges.bytes > 0, size >= s.ranges.end { entries[s.source.key] = e }
        }
        let known = Set(entries.values.map(\.file.lastPathComponent) + [indexFile.lastPathComponent, artDir.lastPathComponent])
        for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] where !known.contains(name) {
            try? fm.removeItem(at: dir.appendingPathComponent(name))
        }
        var arts: [String: String] = [:]
        for e in entries.values { if let a = e.art { arts[StreamCache.artName(a)] = a } }
        for name in (try? fm.contentsOfDirectory(atPath: artDir.path)) ?? [] {
            if let a = arts[name] { artHere.insert(a) } else { try? fm.removeItem(at: artDir.appendingPathComponent(name)) }
        }
    }

    private func save() {
        dirty = false
        savedAt = Date()
        let all = entries.values.filter { $0.have.bytes > 0 }.map { e in
            var source = e.source
            source.art = e.art
            return Saved(source: source, ranges: e.have, total: e.total, used: e.used, played: e.played)
        }
        if let d = try? JSONEncoder().encode(all) { try? d.write(to: indexFile, options: .atomic) }
    }
}

extension StreamCache: URLSessionDataDelegate {
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let f = byTask[ObjectIdentifier(dataTask)], let r = response as? HTTPURLResponse else { completionHandler(.cancel); return }
        do {
            try accept(r, f)
            completionHandler(.allow)
        } catch {
            f.problem = error
            completionHandler(.cancel)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let f = byTask[ObjectIdentifier(dataTask)] else { return }
        got(data, f)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let f = byTask[ObjectIdentifier(task)] else { return }
        finished(f, error)
    }
}
