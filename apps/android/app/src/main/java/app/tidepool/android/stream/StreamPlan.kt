package app.tidepool.android.stream

import kotlinx.serialization.Serializable

/**
 * One song at one quality, as the server sends it. Kept free of Android so the whole stream cache
 * can be tested on a plain JVM. The iPhone and Mac have the same design in `Playback/Stream/`.
 */
@Serializable
data class StreamSource(
    /** Song id plus quality: the same song at another quality is another file. */
    val key: String,
    val songId: String,
    /** Subsonic `stream` parameters. */
    val params: Map<String, String>,
    /** Navidrome converts it on the fly, so its size isn't known and it may not support ranges yet. */
    val converted: Boolean,
    val ext: String,
    val estimatedBytes: Long,
    val bytesPerSecond: Long,
    /** Navidrome's id for the song's cover, saved and cleared along with the song. */
    val art: String? = null,
)

/** Which bytes of a file are here: sorted, non-touching [start, end) ranges. */
class ByteRanges(initial: List<LongArray> = emptyList()) {
    private val list = ArrayList<LongArray>()

    init { initial.forEach { if (it.size == 2) add(it[0], it[1]) } }

    fun add(start: Long, end: Long) {
        if (end <= start) return
        var s = start
        var e = end
        var i = 0
        while (i < list.size && list[i][1] < s) i++
        while (i < list.size && list[i][0] <= e) {
            s = minOf(s, list[i][0])
            e = maxOf(e, list[i][1])
            list.removeAt(i)
        }
        list.add(i, longArrayOf(s, e))
    }

    /** End of the unbroken stretch that holds `from`; `from` itself when that byte is missing. */
    fun contiguousEnd(from: Long): Long = list.firstOrNull { from >= it[0] && from < it[1] }?.get(1) ?: from

    /** Where the next stretch after a missing byte starts (null: nothing after it). */
    fun nextStart(from: Long): Long? = list.firstOrNull { it[0] > from }?.get(0)

    val bytes: Long get() = list.sumOf { it[1] - it[0] }
    val end: Long get() = list.lastOrNull()?.get(1) ?: 0
    fun clear() = list.clear()
    fun toList(): List<LongArray> = list.map { it.copyOf() }
}

/**
 * Decides what to fetch next. The order is what keeps the music going on a bad connection:
 *
 *  1. The song playing, by itself, until half a minute is safe ahead of the playhead.
 *  2. The opening of the next song, together with the rest of the one playing, then the openings
 *     of the two after it, so skipping starts straight away.
 *  3. Then every song ahead in full, in order.
 */
object StreamPlanner {
    const val SAFE_SECONDS = 30
    const val HEAD_SECONDS = 20
    const val HEADS = 3
    const val PARALLEL = 2

    class View(val key: String, val have: ByteRanges, val total: Long?, val estimated: Long, val bytesPerSecond: Long) {
        fun missingFrom(from: Long): Long? {
            val at = have.contiguousEnd(from)
            return if (total != null && at >= total) null else at
        }
        val complete: Boolean get() = total != null && have.contiguousEnd(0) >= total
    }

    /** Fetch `key` from byte `offset`. An urgent goal is fetched alone. */
    data class Goal(val key: String, val offset: Long, val urgent: Boolean = false)

    /** A player has `view` open and reads from byte `at`; `blocked` when it has nothing to go on with. */
    class Want(val view: View, val at: Long, val blocked: Boolean)

    /** `playhead` is the byte being played in `current`; `wants` is what players have open right now. */
    fun goals(current: View?, playhead: Long, wants: List<Want>, ahead: List<View>): List<Goal> {
        val out = ArrayList<Goal>()
        fun add(v: View, from: Long) {
            if (out.any { it.key == v.key }) return
            v.missingFrom(from)?.let { out += Goal(v.key, it) }
        }

        if (current != null) {
            // Where the player is stuck after a seek wins over the playhead, which moves only once
            // sound does. A player that merely reads ahead of the playhead is not stuck.
            val stuck = wants.firstOrNull { it.blocked && it.view.key == current.key }?.at
                ?.takeIf { it < playhead || it > current.have.contiguousEnd(playhead) }
            val from = stuck ?: playhead
            val gap = current.missingFrom(from)
            if (gap != null && gap - from < SAFE_SECONDS * current.bytesPerSecond) return listOf(Goal(current.key, gap, urgent = true))
        }
        // The next song being opened, or a song outside the plan: enough to go on with.
        for (w in wants) {
            if (w.view.key == current?.key) continue
            val gap = w.view.missingFrom(w.at) ?: continue
            if (gap - w.at < SAFE_SECONDS * w.view.bytesPerSecond) add(w.view, w.at)
        }
        fun head(v: View) {
            if (v.have.contiguousEnd(0) < HEAD_SECONDS * v.bytesPerSecond) add(v, 0)
        }
        ahead.firstOrNull()?.let(::head)
        current?.let { add(it, playhead) }
        ahead.take(HEADS).forEach(::head)
        ahead.forEach { add(it, 0) }
        // What was skipped over by a seek comes last, so the file is whole if it's played again.
        current?.let { add(it, 0) }
        return out
    }
}
