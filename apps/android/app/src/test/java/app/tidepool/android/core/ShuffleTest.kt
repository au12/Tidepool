package app.tidepool.android.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/** The same values as server/test/shuffle.test.ts and the Mac app's ShuffleTests. */
class ShuffleTest {
    @Test fun `classic picks what the iPod picked`() {
        // From the original firmware routine, run in an ARM emulator: seed in, list size, position, seed out.
        val vectors = listOf(
            listOf(0x12345678, 10, 3, 0x2a18e99e),
            listOf(0x2a18e99e, 100, 57, 0x499199a9),
            listOf(0x499199a9, 1000, 921, 0x75ff4bfa),
            listOf(0x75ff4bfa, 32767, 19412, 0x4bd5469b),
            listOf(0x4bd5469b, 2, 0, 0x1f0e9102),
            listOf(0x1f0e9102, 52, 47, 0x75522a3b),
            listOf(0x75522a3b, 7, 5, 0x6552c3a9),
            listOf(0x6552c3a9, 500, 111, 0x1cabc037),
            listOf(0x1cabc037, 12000, 7485, 0x4fd86995),
            listOf(0x4fd86995, 3, 0, 0x08fbde27),
            listOf(0x80000000.toInt(), 100, 99, 0x7fffbe58),
            listOf(0x7fffffc0, 100, 99, 0x7fefd7e6),
        )
        for ((seed, n, j, out) in vectors) {
            val r = IpodRandom(seed)
            assertEquals(j, r.pick(n))
            assertEquals(out, r.state)
        }
    }

    @Test fun `classic orders`() {
        fun check(seed: Int, n: Int, current: Int?, vararg order: Int) = assertArrayEquals(order, IpodRandom(seed).order(n, current))
        check(
            0x12345678, 60, null,
            27, 10, 51, 35, 41, 49, 46, 6, 29, 44, 1, 20, 2, 59, 56, 24, 30, 8, 26, 23, 17, 4, 21, 14, 5, 39, 22, 47, 37, 52,
            55, 40, 34, 12, 38, 25, 48, 45, 15, 36, 57, 7, 9, 54, 43, 0, 18, 28, 16, 31, 3, 32, 11, 42, 50, 13, 58, 53, 33, 19,
        )
        check(0x12345678, 10, 4, 4, 2, 8, 0, 9, 6, 1, 7, 5, 3)
        check(0xc0ffee11.toInt(), 12, 0, 0, 2, 11, 7, 5, 10, 1, 6, 3, 8, 4, 9)
        check(0x56f92933, 8, null, 4, 0, 1, 3, 2, 5, 6, 7)
        check(0x5974205e, 8, null, 1, 0, 3, 2, 4, 7, 5, 6)
        check(0x488802dd, 8, 2, 2, 0, 1, 3, 6, 4, 7, 5)
        check(0x00000000, 8, null, 1, 3, 6, 5, 2, 4, 7, 0)
    }

    @Test fun `every song once with the current one first`() {
        val all = IntArray(40_000) { it }
        for (style in ShuffleStyle.entries) {
            val out = Shuffle.order(all.size, 123, style)
            assertEquals(123, out[0])
            assertArrayEquals(all, out.sortedArray())
            assertEquals(0, Shuffle.order(0, null, style).size)
        }
    }
}
