import Foundation

// Shuffle for the iPhone and Mac apps. The web and the server have the same code in
// shared/src/shuffle.ts and Android in core/Shuffle.kt; keep the three alike.
//
// Classic is the iPod's own Shuffle Songs (iPod 5.5G, firmware 1.3), ported from the
// reconstruction Adam supplied, which was checked against Apple's routine in an ARM emulator.
// Given the same seed and list it gives the same order as the iPod.

/// The Tidepool preference `shuffleStyle`, shared with the web.
enum ShuffleStyle: String, CaseIterable, Identifiable {
    case classic, modern
    var id: String { rawValue }
    var label: String { self == .classic ? "Classic (original iPod)" : "Modern" }
}

/// Park–Miller "minimal standard" generator, mapped to a range in single-precision floats.
struct IPodRandom {
    private(set) var state: Int32

    init(seed: UInt32) {
        // These three seeds lock the generator on one value.
        state = [0, 0x7FFF_FFFF, 0x8000_0001].contains(seed) ? 1 : Int32(bitPattern: seed)
    }

    private mutating func step() -> Int32 {
        var x = 16807 * Int64(state % 127_773) - 2836 * Int64(state / 127_773)
        if x <= 0 { x += 0x7FFF_FFFF }
        state = Int32(x)
        return state
    }

    /// A position in 0..<n. For 63 states the float rounds up and the iPod got n: it then
    /// swapped with the slot after, which is kept as long as that slot is in the list (`last`).
    mutating func pick(_ n: Int, last: Int? = nil) -> Int {
        let u = Float(step()) * 0x1p-31
        let j = Int(Float(n) * u)
        return j > last ?? n - 1 ? n - 1 : j
    }

    /// The play order of a list of `count` songs. The current song moves to the front.
    mutating func order(_ count: Int, current: Int? = nil) -> [Int] {
        var a = Array(0..<count)
        var i = count - 1
        while i > 0 {
            a.swapAt(i, pick(i + 1, last: count - 1))
            i -= 1
        }
        return Shuffle.toFront(a, current)
    }
}

@MainActor
enum Shuffle {
    /// Like the iPod: seeded once, at the first shuffle, then carried on from shuffle to shuffle.
    private static var ipod = IPodRandom(seed: .random(in: .min ... .max))

    static var style: ShuffleStyle { AppSession.shared.me?.prefs?.shuffleStyle.flatMap { ShuffleStyle(rawValue: $0) } ?? .classic }

    /// The list in shuffled order. With `current` (a position in the list), that one comes first.
    static func list<T>(_ items: [T], current: Int? = nil, style: ShuffleStyle? = nil) -> [T] {
        let order = switch style ?? self.style {
        case .classic: ipod.order(items.count, current: current)
        case .modern: toFront(items.indices.shuffled(), current)
        }
        return order.map { items[$0] }
    }

    nonisolated static func toFront(_ order: [Int], _ current: Int?) -> [Int] {
        guard let current, let at = order.firstIndex(of: current) else { return order }
        var a = order
        a.insert(a.remove(at: at), at: 0)
        return a
    }
}
