package app.tidepool.android.stream

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamPlannerTest {
    private val rate = 1_000L
    private val total = 200_000L
    private fun view(key: String, vararg have: Pair<Long, Long>) =
        StreamPlanner.View(key, ByteRanges(have.map { longArrayOf(it.first, it.second) }), total, total, rate)

    @Test fun ranges() {
        val r = ByteRanges()
        r.add(0, 10); r.add(20, 30)
        assertEquals(10, r.contiguousEnd(3)); assertEquals(12, r.contiguousEnd(12)); assertEquals(20L, r.nextStart(12))
        r.add(10, 20)
        assertEquals(30, r.contiguousEnd(0)); assertEquals(1, r.toList().size)
        assertNull(r.nextStart(30))
        r.add(5, 8); r.add(50, 60); r.add(40, 45); r.add(28, 55)
        assertEquals(60, r.contiguousEnd(0)); assertEquals(60, r.bytes)
    }

    @Test fun `the current song alone until it's safe`() {
        val g = StreamPlanner.goals(view("a", 0L to 29_000L), 0, emptyList(), listOf(view("b")))
        assertEquals(listOf(StreamPlanner.Goal("a", 29_000, urgent = true)), g)
        // Safe ahead of the start isn't safe from where it's playing.
        assertTrue(StreamPlanner.goals(view("a", 0L to 40_000L), 20_000, emptyList(), listOf(view("b"))).single().urgent)
    }

    @Test fun `then openings, then whole songs`() {
        val g = StreamPlanner.goals(view("a", 0L to 40_000L), 0, emptyList(), listOf(view("b"), view("c", 0L to 20_000L), view("d"), view("e")))
        assertEquals(listOf("b", "a", "d", "c", "e"), g.map { it.key })
        assertEquals(20_000L, g.first { it.key == "c" }.offset)
    }

    @Test fun `a seek goes first, the gap it left last`() {
        val v = view("a", 0L to 40_000L)
        assertEquals(StreamPlanner.Goal("a", 150_000, urgent = true), StreamPlanner.goals(v, 1_000, listOf(StreamPlanner.Want(v, 150_000L, blocked = true)), emptyList()).single())
        val after = view("a", 0L to 40_000L, 150_000L to 200_000L)
        assertEquals(listOf(StreamPlanner.Goal("b", 0), StreamPlanner.Goal("a", 40_000)), StreamPlanner.goals(after, 160_000, emptyList(), listOf(view("b"))))
    }

    @Test fun `reading ahead of the playhead isn't a seek, and an open song gets enough to go on with`() {
        val v = view("a", 0L to 40_000L)
        val g = StreamPlanner.goals(v, 0, listOf(StreamPlanner.Want(v, 40_000, true), StreamPlanner.Want(view("x", 0L to 10_000L), 5_000, false), StreamPlanner.Want(view("y", 0L to 60_000L), 5_000, false)), emptyList())
        assertEquals(listOf(StreamPlanner.Goal("x", 10_000), StreamPlanner.Goal("a", 40_000)), g)
    }

    @Test fun `nothing left to do`() {
        assertTrue(StreamPlanner.goals(view("a", 0L to total), 0, emptyList(), listOf(view("b", 0L to total))).isEmpty())
    }
}
