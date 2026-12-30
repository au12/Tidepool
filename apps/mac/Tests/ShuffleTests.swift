import XCTest
@testable import Tidepool

/// The same values as server/test/shuffle.test.ts and Android's ShuffleTest.
@MainActor
final class ShuffleTests: XCTestCase {
    /// From the original firmware routine, run in an ARM emulator: seed in, list size, position, seed out.
    private let vectors: [(UInt32, Int, Int, Int32)] = [
        (0x12345678, 10, 3, 0x2a18e99e),
        (0x2a18e99e, 100, 57, 0x499199a9),
        (0x499199a9, 1000, 921, 0x75ff4bfa),
        (0x75ff4bfa, 32767, 19412, 0x4bd5469b),
        (0x4bd5469b, 2, 0, 0x1f0e9102),
        (0x1f0e9102, 52, 47, 0x75522a3b),
        (0x75522a3b, 7, 5, 0x6552c3a9),
        (0x6552c3a9, 500, 111, 0x1cabc037),
        (0x1cabc037, 12000, 7485, 0x4fd86995),
        (0x4fd86995, 3, 0, 0x08fbde27),
        (0x80000000, 100, 99, 0x7fffbe58),
        (0x7fffffc0, 100, 99, 0x7fefd7e6),
    ]

    func testClassicPicksWhatTheIPodPicked() {
        for (seed, n, j, out) in vectors {
            var r = IPodRandom(seed: seed)
            XCTAssertEqual(r.pick(n), j)
            XCTAssertEqual(r.state, out)
        }
    }

    func testClassicOrders() {
        func order(_ seed: UInt32, _ n: Int, _ current: Int? = nil) -> [Int] {
            var r = IPodRandom(seed: seed)
            return r.order(n, current: current)
        }
        XCTAssertEqual(order(0x12345678, 60), [
            27, 10, 51, 35, 41, 49, 46, 6, 29, 44, 1, 20, 2, 59, 56, 24, 30, 8, 26, 23, 17, 4, 21, 14, 5, 39, 22, 47, 37, 52,
            55, 40, 34, 12, 38, 25, 48, 45, 15, 36, 57, 7, 9, 54, 43, 0, 18, 28, 16, 31, 3, 32, 11, 42, 50, 13, 58, 53, 33, 19,
        ])
        XCTAssertEqual(order(0x12345678, 10, 4), [4, 2, 8, 0, 9, 6, 1, 7, 5, 3])
        XCTAssertEqual(order(0xc0ffee11, 12, 0), [0, 2, 11, 7, 5, 10, 1, 6, 3, 8, 4, 9])
        XCTAssertEqual(order(0x56f92933, 8), [4, 0, 1, 3, 2, 5, 6, 7])
        XCTAssertEqual(order(0x5974205e, 8), [1, 0, 3, 2, 4, 7, 5, 6])
        XCTAssertEqual(order(0x488802dd, 8, 2), [2, 0, 1, 3, 6, 4, 7, 5])
        XCTAssertEqual(order(0x00000000, 8), [1, 3, 6, 5, 2, 4, 7, 0])
    }

    func testEverySongOnceWithTheCurrentOneFirst() {
        for style in ShuffleStyle.allCases {
            let out = Shuffle.list(Array(0..<40_000), current: 123, style: style)
            XCTAssertEqual(out.first, 123)
            XCTAssertNotEqual(out, Array(0..<40_000))
            XCTAssertEqual(out.sorted(), Array(0..<40_000))
            XCTAssertEqual(Shuffle.list([String](), style: style), [])
        }
    }
}
