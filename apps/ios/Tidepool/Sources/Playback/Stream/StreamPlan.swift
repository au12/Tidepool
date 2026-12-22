import Foundation

/// One song at one quality, as the server sends it. This file and `StreamCache` know nothing about
/// AVFoundation or the app, so they can be tested on their own. Android has the same design in
/// `stream/`; when one changes, change the other.
struct StreamSource: Codable, Hashable, Sendable {
    /// Song id plus quality: the same song at another quality is another file.
    var key: String
    var songID: String
    /// Subsonic `stream` parameters.
    var params: [String: String]
    /// Navidrome converts it on the fly, so its size isn't known and it may not support ranges yet.
    var converted: Bool
    var ext: String
    var estimatedBytes: Int64
    var bytesPerSecond: Int64
    /// Navidrome's id for the song's cover, saved and cleared along with the song.
    var art: String?
}

/// Which bytes of a file are here: sorted, non-touching ranges.
struct ByteRanges: Codable, Equatable, Sendable {
    private(set) var list: [Range<Int64>] = []

    init(_ ranges: [Range<Int64>] = []) { ranges.forEach { add($0.lowerBound, $0.upperBound) } }

    mutating func add(_ start: Int64, _ end: Int64) {
        guard end > start else { return }
        var s = start, e = end
        let i = list.firstIndex { $0.upperBound >= s } ?? list.count
        var j = i
        while j < list.count, list[j].lowerBound <= e {
            s = min(s, list[j].lowerBound)
            e = max(e, list[j].upperBound)
            j += 1
        }
        list.replaceSubrange(i..<j, with: [s..<e])
    }

    /// End of the unbroken stretch that holds `from`; `from` itself when that byte is missing.
    func contiguousEnd(_ from: Int64) -> Int64 { list.first { $0.contains(from) }?.upperBound ?? from }

    var bytes: Int64 { list.reduce(0) { $0 + $1.upperBound - $1.lowerBound } }
    var end: Int64 { list.last?.upperBound ?? 0 }
    mutating func clear() { list = [] }
}

/// Decides what to fetch next. The order is what keeps the music going on a bad connection:
///
///  1. The song playing, by itself, until half a minute is safe ahead of the playhead.
///  2. The opening of the next song, together with the rest of the one playing, then the openings
///     of the two after it, so skipping starts straight away.
///  3. Then every song ahead in full, in order.
enum StreamPlanner {
    static let safeSeconds: Int64 = 30
    static let headSeconds: Int64 = 20
    static let heads = 3
    static let parallel = 2

    struct View {
        var key: String
        var have: ByteRanges
        var total: Int64?
        var bytesPerSecond: Int64

        func missing(from: Int64) -> Int64? {
            let at = have.contiguousEnd(from)
            if let total, at >= total { return nil }
            return at
        }
    }

    /// Fetch `key` from byte `offset`. An urgent goal is fetched alone.
    struct Goal: Equatable {
        var key: String
        var offset: Int64
        var urgent = false
    }

    /// A player has `view` open and reads from byte `at`; `blocked` when it has nothing to go on with.
    struct Want {
        var view: View
        var at: Int64
        var blocked: Bool
    }

    /// `playhead` is the byte being played in `current`; `wants` is what players have open right now.
    static func goals(current: View?, playhead: Int64, wants: [Want], ahead: [View]) -> [Goal] {
        var out: [Goal] = []
        func add(_ v: View, _ from: Int64) {
            guard !out.contains(where: { $0.key == v.key }), let at = v.missing(from: from) else { return }
            out.append(Goal(key: v.key, offset: at))
        }

        if let current {
            // Where the player is stuck after a seek wins over the playhead, which moves only once
            // sound does. A player that merely reads ahead of the playhead is not stuck.
            let end = current.have.contiguousEnd(playhead)
            let stuck = wants.first { $0.blocked && $0.view.key == current.key && ($0.at < playhead || $0.at > end) }?.at
            let from = stuck ?? playhead
            if let gap = current.missing(from: from), gap - from < safeSeconds * current.bytesPerSecond {
                return [Goal(key: current.key, offset: gap, urgent: true)]
            }
        }
        // The next song being opened, or a song outside the plan: enough to go on with.
        for w in wants where w.view.key != current?.key {
            guard let gap = w.view.missing(from: w.at), gap - w.at < safeSeconds * w.view.bytesPerSecond else { continue }
            add(w.view, w.at)
        }
        func head(_ v: View) {
            if v.have.contiguousEnd(0) < headSeconds * v.bytesPerSecond { add(v, 0) }
        }
        if let next = ahead.first { head(next) }
        if let current { add(current, playhead) }
        ahead.prefix(heads).forEach(head)
        ahead.forEach { add($0, 0) }
        // What was skipped over by a seek comes last, so the file is whole if it's played again.
        if let current { add(current, 0) }
        return out
    }
}
