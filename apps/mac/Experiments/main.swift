// Temporary: how does AVPlayer end a song whose size it was told too large?
import AVFoundation
import UniformTypeIdentifiers

struct Way { var name: String; var ranges = true; var length: ((Int64, Int64) -> Int64)? = { _, est in est }; var pad: UInt8? = nil; var error = false; var endAtLoaded = false; var endAtKnown = false }
let q = DispatchQueue(label: "l")
let seconds = 5.3
let t0 = Date()
func log(_ s: String) { print("EXP \(String(format: "%5.2f", Date().timeIntervalSince(t0))) \(s)") }

final class Loader: NSObject, AVAssetResourceLoaderDelegate {
    let data: Data, type: String, est: Int64, way: Way, name: String
    var began: Date?
    var pending: [AVAssetResourceLoadingRequest] = []
    var asked = 0
    var allSent = false
    init(_ d: Data, _ type: String, _ est: Int64, _ w: Way, _ n: String) { data = d; self.type = type; self.est = est; way = w; name = n }
    /// Four times as fast as it plays.
    var here: Int64 { min(Int64(data.count), Int64(Date().timeIntervalSince(began ?? Date()) * 4 * Double(data.count) / seconds) + 40_000) }
    func resourceLoader(_ l: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource r: AVAssetResourceLoadingRequest) -> Bool {
        if began == nil { began = Date() }
        asked += 1
        if let i = r.contentInformationRequest {
            i.contentType = type
            if let f = way.length { i.contentLength = f(Int64(data.count), est) }
            i.isByteRangeAccessSupported = way.ranges
        }
        if r.dataRequest == nil { r.finishLoading(); return true }
        pending.append(r)
        go()
        return true
    }
    func resourceLoader(_ l: AVAssetResourceLoader, didCancel r: AVAssetResourceLoadingRequest) { pending.removeAll { $0 === r } }
    var ticking = false
    func go() {
        let total = Int64(data.count)
        let done = here == total
        for r in pending {
            let d = r.dataRequest!
            let end = d.requestsAllDataToEndOfResource ? Int64.max : d.requestedOffset + Int64(d.requestedLength)
            let to = min(end, here)
            if to > d.currentOffset { d.respond(with: data.subdata(in: Int(d.currentOffset)..<Int(to))) }
            var over = d.currentOffset >= end
            if done, d.currentOffset >= total {
                allSent = true
                if let p = way.pad {
                    let stop = min(end, way.length?(total, est) ?? total)
                    if stop > d.currentOffset { d.respond(with: Data(repeating: p, count: Int(stop - d.currentOffset))) }
                }
                over = true
            }
            if over {
                pending.removeAll { $0 === r }
                if way.error && d.currentOffset < end { r.finishLoading(with: URLError(.cannotDecodeRawData)) } else { r.finishLoading() }
            }
        }
        if !pending.isEmpty && !ticking { ticking = true; q.asyncAfter(deadline: .now() + 0.05) { self.ticking = false; self.go() } }
    }
}

final class Run {
    let player = AVQueuePlayer()
    var a: AVPlayerItem, b: AVPlayerItem, la: Loader, lb: Loader, name: String, way: Way
    var started: Date?, ended: Date?, next: Date?, bEnded: Date?, failed: String?
    var tokens: [Any] = []
    init(_ file: String, _ d: Data, _ type: String, _ est: Int64, _ w: Way) {
        name = "\(file) \(w.name)"; way = w
        la = Loader(d, type, est, w, name + " a"); lb = Loader(d, type, est, w, name + " b")
        func item(_ l: Loader, _ n: String) -> AVPlayerItem {
            let asset = AVURLAsset(url: URL(string: "exp-stream://song/\(n).\(file)")!)
            asset.resourceLoader.setDelegate(l, queue: q)
            return AVPlayerItem(asset: asset, automaticallyLoadedAssetKeys: ["playable", "duration"])
        }
        a = item(la, "a"); b = item(lb, "b")
        for i in [a, b] {
            tokens.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: i, queue: .main) { [unowned self] _ in if i === a { ended = Date() } else { bEnded = Date() } })
            tokens.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: i, queue: .main) { [unowned self] n in failed = "\((n.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? NSError)?.code ?? 0) at \(i.currentTime().seconds)" })
        }
        player.isMuted = true
        player.insert(a, after: nil); player.insert(b, after: a)
        player.play()
    }
    func check() {
        if started == nil, a.currentTime().seconds > 0.02 { started = Date() }
        if next == nil, player.currentItem === b, b.currentTime().seconds > 0.02 { next = Date() }
        for (i, l) in [(a, la), (b, lb)] where l.allSent && !i.forwardPlaybackEndTime.isNumeric {
            if way.endAtLoaded, let r = i.loadedTimeRanges.last?.timeRangeValue, r.end.seconds > seconds - 0.6 { i.forwardPlaybackEndTime = r.end }
            if way.endAtKnown { i.forwardPlaybackEndTime = CMTime(seconds: seconds, preferredTimescale: 44_100) }
        }
    }
    func report() {
        func s(_ d: Date?, _ from: Date?) -> String { d.flatMap { d in from.map { String(format: "%.3f", d.timeIntervalSince($0)) } } ?? "never" }
        log("RESULT \(name): start \(s(started, t0)) aEnd \(s(ended, started)) bStarts \(s(next, started)) bEnd \(s(bEnded, next)) dur \(a.duration.seconds) loaded \(a.loadedTimeRanges.last?.timeRangeValue.end.seconds ?? -1) at \(a.currentTime().seconds) status \(a.status.rawValue)/\(b.status.rawValue) err \(a.error.map { String(($0 as NSError).code) } ?? "-") failed \(failed ?? "-") asked \(la.asked)/\(lb.asked)")
    }
}

let over: (Int64, Int64) -> Int64 = { real, _ in real + real / 33 + 80_000 }
let far: (Int64, Int64) -> Int64 = { real, _ in real * 14 / 10 }
let ways: [Way] = [
    Way(name: "exact", length: { r, _ in r }),
    Way(name: "over", length: over),
    Way(name: "over+zeros", length: over, pad: 0),
    Way(name: "far+zeros", length: far, pad: 0),
    Way(name: "over+FF", length: over, pad: 0xFF),
    Way(name: "over+error", length: over, error: true),
    Way(name: "over+endLoaded", length: over, endAtLoaded: true),
    Way(name: "over+endKnown", length: over, endAtKnown: true),
    Way(name: "over+zeros+endKnown", length: over, pad: 0, endAtKnown: true),
    Way(name: "noranges over", ranges: false, length: over),
    Way(name: "noranges far", ranges: false, length: far),
    Way(name: "noranges none", ranges: false, length: nil),
    Way(name: "noranges minus1", ranges: false, length: { _, _ in -1 }),
    Way(name: "noranges over+zeros", ranges: false, length: over, pad: 0),
    Way(name: "noranges under", ranges: false, length: { r, _ in r * 9 / 10 }),
    Way(name: "ranges none", length: nil),
]
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
for (file, type) in [("mp3", "public.mp3"), ("aac", UTType(filenameExtension: "aac")!.identifier), ("flac", "org.xiph.flac")] {
    log("\(file) type \(type)")
    let d = try! Data(contentsOf: dir.appendingPathComponent("a.\(file)"))
    // A few at a time, so they don't slow each other down.
    for part in stride(from: 0, to: ways.count, by: 8) {
        let runs = ways[part..<min(part + 8, ways.count)].map { Run(file, d, type, 0, $0) }
        let end = Date().addingTimeInterval(16)
        while Date() < end, runs.contains(where: { $0.bEnded == nil }) { runs.forEach { $0.check() }; RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        runs.forEach { $0.report(); $0.player.removeAllItems() }
    }
}
