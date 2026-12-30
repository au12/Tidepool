package app.tidepool.android.core

import app.tidepool.android.TidepoolApp
import kotlin.random.Random

// Shuffle for the Android app. The web and the server have the same code in shared/src/shuffle.ts
// and the iPhone and Mac apps in Core/Shuffle.swift; keep the three alike.
//
// Classic is the iPod's own Shuffle Songs (iPod 5.5G, firmware 1.3), ported from the
// reconstruction Adam supplied, which was checked against Apple's routine in an ARM emulator.
// Given the same seed and list it gives the same order as the iPod.

/** The Tidepool preference `shuffleStyle`, shared with the web. */
enum class ShuffleStyle(val id: String, val label: String) {
    CLASSIC("classic", "Classic (original iPod)"),
    MODERN("modern", "Modern"),
}

/** Park–Miller "minimal standard" generator, mapped to a range in single-precision floats. */
class IpodRandom(seed: Int) {
    /** 0, 0x7fffffff and 0x80000001 lock the generator on one value. */
    var state: Int = if (seed == 0 || seed == Int.MAX_VALUE || seed == -Int.MAX_VALUE) 1 else seed
        private set

    private fun step(): Int {
        var x = 16807L * (state % 127773) - 2836L * (state / 127773)
        if (x <= 0) x += Int.MAX_VALUE
        state = x.toInt()
        return state
    }

    /**
     * A position from 0 to n - 1. For 63 states the float rounds up and the iPod got n: it then
     * swapped with the slot after, which is kept as long as that slot is in the list ([last]).
     */
    fun pick(n: Int, last: Int = n - 1): Int {
        val u: Float = step().toFloat() * (1f / 2147483648f)
        val j = (n.toFloat() * u).toInt()
        return if (j > last) n - 1 else j
    }

    /** The play order of a list of [count] songs. The [current] one moves to the front. */
    fun order(count: Int, current: Int? = null): IntArray {
        val a = IntArray(count) { it }
        for (i in count - 1 downTo 1) {
            val j = pick(i + 1, count - 1)
            val t = a[i]; a[i] = a[j]; a[j] = t
        }
        return Shuffle.toFront(a, current)
    }
}

object Shuffle {
    /** Like the iPod: seeded once, at the first shuffle, then carried on from shuffle to shuffle. */
    private val ipod by lazy { IpodRandom(Random.nextInt()) }

    val style: ShuffleStyle
        get() = TidepoolApp.instance.prefs.me.value?.prefs?.shuffleStyle.let { s -> ShuffleStyle.entries.firstOrNull { it.id == s } } ?: ShuffleStyle.CLASSIC

    /** The shuffled order of [count] songs. With [current] (a position in the list), that one comes first. */
    @Synchronized
    fun order(count: Int, current: Int? = null, style: ShuffleStyle = this.style): IntArray = when (style) {
        ShuffleStyle.CLASSIC -> ipod.order(count, current)
        ShuffleStyle.MODERN -> toFront(IntArray(count) { it }.apply { shuffle() }, current)
    }

    fun <T> list(items: List<T>, style: ShuffleStyle = this.style): List<T> = order(items.size, style = style).map { items[it] }

    fun toFront(order: IntArray, current: Int?): IntArray {
        val at = if (current == null) -1 else order.indexOf(current)
        if (at > 0) {
            order.copyInto(order, 1, 0, at)
            order[0] = current!!
        }
        return order
    }
}
