package app.tidepool.android.stream

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.io.RandomAccessFile
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** The server says no and asking again won't help (the song is gone, the sign-in expired). */
class StreamRefusedException(message: String) : IOException(message)

/** The app may not use the network (offline mode) and the song isn't all here. */
class StreamOfflineException : IOException("Not saved on this phone")

/**
 * Streams songs through files on the phone, so playback starts on the first bytes, a lost signal
 * is picked up where it left off, and the songs coming up are here before they're needed.
 *
 * The player reads through `open()`, which waits for bytes instead of failing. What is fetched, and
 * in which order, is `StreamPlanner`'s job; this class runs at most two connections to do it.
 */
class StreamCache(
    private val dir: File,
    client: OkHttpClient,
    /** Builds the request for a song now, so a new address or sign-in counts from the next attempt on. */
    private val request: (source: StreamSource, ahead: Boolean) -> Request,
    private val artRequest: (art: String) -> Request? = { null },
    private val now: () -> Long = System::currentTimeMillis,
    private val note: (message: String, details: Map<String, String>) -> Unit = { _, _ -> },
    /** The server didn't answer: a chance to look for another address (home or away). */
    private val onUnreachable: () -> Unit = {},
) {
    /**
     * HTTP/1.1 on purpose: giving up on a dead connection closes it. With HTTP/2 the next try would
     * go down the same dead connection until the system notices, which takes a minute or more.
     */
    private val client = client.newBuilder()
        .protocols(listOf(Protocol.HTTP_1_1))
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    @Serializable
    private data class Saved(val source: StreamSource, val ranges: List<List<Long>>, val total: Long?, val used: Long, val played: Long = 0)

    private inner class Entry(val source: StreamSource, val have: ByteRanges = ByteRanges(), var total: Long? = null, var used: Long = now()) {
        val file = File(dir, fileName(source.key))
        var art = source.art
        /** When it was last the song playing (0: never). */
        var played = 0L
        var readers = 0
        var failure: IOException? = null
        /** The server answered a range request with that range (a finished conversion, or the plain file). */
        var ranged = !source.converted
        /** Don't fetch it ahead before this time (the server was busy, or the song won't stream). */
        var notBefore = 0L
        var failures = 0
        var gone = false
        val complete get() = total?.let { have.contiguousEnd(0) >= it } ?: false
        fun view() = StreamPlanner.View(source.key, have, total, maxOf(source.estimatedBytes, have.end), source.bytesPerSecond)
    }

    private val indexFile = File(dir, "index.json")
    private val artDir = File(dir, "art")
    /** Covers that are here, and when to ask again for ones that wouldn't come. */
    private val artHere = HashSet<String>()
    private val artAgain = HashMap<String, Long>()
    private var artBusy = false
    private val lock = ReentrantLock()
    private val changed = lock.newCondition()
    private val entries = HashMap<String, Entry>()
    private val fetches = HashMap<String, Fetch>()
    private val open = LinkedHashSet<Reader>()
    private val pool = Executors.newCachedThreadPool { r -> Thread(r, "tidepool-stream").apply { isDaemon = true } }
    private val timer = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "tidepool-stream-timer").apply { isDaemon = true } }
    private var ticking = false
    private var dirty = false
    private var savedAt = 0L

    private var current: StreamSource? = null
    private var positionMs = 0L
    private var ahead: List<StreamSource> = emptyList()
    private var limitBytes = 1L shl 30
    private var allowed = true
    /** Failures in a row to reach the server, and when to try again. */
    private var misses = 0
    private var retryAt = 0L
    private var lastByte = now()

    /** How long nothing has come in from the server, in milliseconds. */
    val quietMs: Long get() = lock.withLock { now() - lastByte }

    init {
        artDir.mkdirs()
        load()
    }

    // MARK: What the player tells us

    /** The song playing and the ones to have ready after it, in play order. */
    fun plan(current: StreamSource?, positionMs: Long, ahead: List<StreamSource>, limitBytes: Long, allowed: Boolean) = lock.withLock {
        this.current = current
        this.positionMs = positionMs
        this.ahead = ahead.distinctBy { it.key }.filter { it.key != current?.key }
        this.limitBytes = limitBytes
        this.allowed = allowed
        val t = now()
        (listOfNotNull(current) + ahead).forEach { entries[it.key]?.used = t }
        if (!allowed) changed.signalAll()
        pump()
    }

    fun position(ms: Long) = lock.withLock {
        positionMs = ms
        pump()
    }

    /** The network changed: try again right away, on a fresh connection. */
    fun networkChanged() {
        lock.withLock {
            misses = 0
            retryAt = 0
            fetches.values.filter { !it.flowing(3_000) }.forEach { it.stop() }
            pump()
        }
        // On a thread of its own: closing sockets isn't allowed on Android's main thread.
        pool.execute { client.connectionPool.evictAll() }
    }

    // MARK: Looking

    /** All of the song is here. */
    fun isComplete(key: String): Boolean = lock.withLock { entries[key]?.complete == true }

    /**
     * The copy to play for a song that exists in several qualities: a whole one, else one that has
     * less left to fetch than `wanted` would take from the start, else `wanted`.
     */
    fun best(wanted: StreamSource): StreamSource = lock.withLock {
        val copies = entries.values.filter { it.source.songId == wanted.songId && it.failure == null }
        copies.filter { it.complete }.maxByOrNull { it.source.bytesPerSecond }?.let { return it.source.copy(art = wanted.art) }
        entries[wanted.key]?.let { return it.source.copy(art = wanted.art) }
        copies.filter { it.have.bytes > 0 && maxOf(it.total ?: it.source.estimatedBytes, it.have.end) - it.have.bytes < wanted.estimatedBytes }
            .maxByOrNull { it.have.bytes }?.source?.copy(art = wanted.art) ?: wanted
    }

    /** The cover saved with a song that's here. */
    fun artFile(art: String): File? = File(artDir, artName(art)).takeIf { it.exists() }

    val bytes: Long get() = lock.withLock { entries.values.sumOf { it.have.bytes } }

    /** Forgets every song that isn't playing. */
    fun clear() = lock.withLock {
        entries.values.filter { it.readers == 0 && it.source.key != current?.key }.forEach(::drop)
        save()
        pump()
    }

    // MARK: Reading

    fun open(source: StreamSource): Reader = lock.withLock {
        val e = entry(source)
        e.readers++
        e.used = now()
        // Someone wants to hear it now: forget earlier trouble and ask again.
        e.failure = null
        e.notBefore = 0
        Reader(e.source.key, e).also { open += it }
    }

    /** Reads one song, waiting for bytes that aren't here yet. One per player load; not shared between threads. */
    inner class Reader internal constructor(val key: String, private val entry: Any) {
        private val e get() = @Suppress("UNCHECKED_CAST") (entry as StreamCache.Entry)
        private var file: RandomAccessFile? = null
        private var closed = false
        internal var at = 0L
        internal var blocked = false

        /** Waits until the byte at `at` is here. False at the end of the song. */
        fun await(at: Long): Boolean = available(at) >= 0

        /** The song's size, once known. */
        val total: Long? get() = lock.withLock { e.total }

        /** At least one byte, or -1 at the end of the song. */
        fun read(at: Long, buffer: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) return 0
            val end = available(at)
            if (end < 0) return -1
            val f = file ?: RandomAccessFile(e.file, "r").also { file = it }
            f.seek(at)
            val n = f.read(buffer, offset, minOf(length.toLong(), end - at).toInt())
            if (n <= 0) throw IOException("The saved song is damaged")
            return n
        }

        private fun available(at: Long): Long = lock.withLock {
            this.at = at
            try {
                while (true) {
                    if (closed) throw IOException("Closed")
                    val end = e.have.contiguousEnd(at)
                    if (end > at) return end
                    e.total?.let { if (at >= it) return -1 }
                    e.failure?.let { throw it }
                    if (!allowed) throw StreamOfflineException()
                    if (!blocked) { blocked = true; pump() }
                    changed.await()
                }
                @Suppress("UNREACHABLE_CODE") -1L
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                throw InterruptedIOException()
            } finally {
                blocked = false
            }
        }

        fun close() = lock.withLock {
            if (closed) return
            closed = true
            open -= this
            runCatching { file?.close() }
            e.readers--
            changed.signalAll()
            pump()
        }
    }

    // MARK: Deciding what to fetch (everything below runs with the lock held)

    private fun entry(source: StreamSource): Entry {
        val e = entries.getOrPut(source.key) { Entry(source) }
        val old = e.art
        // Saved before covers were, or the album has another cover now.
        if (source.art != null && source.art != old) {
            e.art = source.art
            dirty = true
            if (old != null) forgetArt(old)
        }
        return e
    }

    private fun playheadByte(e: Entry): Long {
        val at = positionMs / 1000 * e.source.bytesPerSecond
        return minOf(at, maxOf(0, (e.total ?: Long.MAX_VALUE) - 1))
    }

    private fun pump() {
        val t = now()
        val cur = current?.let(::entry)
        cur?.played = t
        val recent = recentlyPlayed(cur)
        // Songs ahead stay within the size people allowed (the next one always may come).
        var budget = limitBytes * 9 / 10 - (cur?.let { it.total ?: it.source.estimatedBytes } ?: 0) - recent.sumOf { it.have.bytes }
        val coming = ArrayList<Entry>()
        for (s in ahead) {
            val e = entry(s)
            budget -= e.total ?: e.source.estimatedBytes
            if (coming.isNotEmpty() && budget < 0) break
            coming += e
        }
        makeRoom(cur, coming, recent)
        val roomy = dir.usableSpace > MIN_FREE
        val wants = open.mapNotNull { r -> entries[r.key]?.takeIf { it.failure == null }?.let { StreamPlanner.Want(it.view(), r.at, r.blocked) } }

        val goals = if (!allowed) emptyList() else StreamPlanner.goals(
            cur?.takeIf { it.failure == null }?.view(),
            cur?.let(::playheadByte) ?: 0,
            wants,
            if (roomy) coming.filter { it.failure == null && it.notBefore <= t }.map { it.view() } else emptyList(),
        ).filter { entries.getValue(it.key).notBefore <= t }
        val todo = if (goals.firstOrNull()?.urgent == true) goals.take(1) else goals.take(StreamPlanner.PARALLEL)

        val playing = setOfNotNull(cur?.source?.key) + wants.filter { it.blocked }.map { it.view.key }
        for (f in fetches.values.toList()) {
            val g = todo.firstOrNull { it.key == f.entry.source.key }
            // Waiting in the server's line for downloads while someone listens: ask again as playback.
            val promoted = f.ahead && !f.answered && f.entry.source.converted && f.entry.source.key in playing
            if (g == null || promoted || !f.leadsTo(g.offset)) f.stop()
        }
        if (t >= retryAt) for (g in todo) {
            if (g.key in fetches) continue
            val f = Fetch(entries.getValue(g.key), g.offset, ahead = g.key !in playing)
            fetches[g.key] = f
            pool.execute(f)
        }
        val artLeft = allowed && fetchArt(listOfNotNull(cur) + coming, idle = goals.firstOrNull()?.urgent != true)
        val later = allowed && (listOfNotNull(cur) + coming + wants.map { entries.getValue(it.view.key) }).any { it.notBefore > t }
        if (!ticking && (artLeft || fetches.isNotEmpty() || todo.isNotEmpty() || dirty || later)) {
            ticking = true
            timer.schedule(::tick, if (retryAt > t) (retryAt - t).coerceIn(50, TICK_MS) else TICK_MS, TimeUnit.MILLISECONDS)
        }
    }

    /** Once a second while something is going on: spots dead connections and retries when it's time. */
    private fun tick() = lock.withLock {
        ticking = false
        fetches.values.filter { it.stalled() }.forEach {
            it.stop()
            missed("No data for a while")
        }
        if (dirty && now() - savedAt > 5_000) save()
        pump()
    }

    /** The server couldn't be reached. Waits a little longer each time, up to a few seconds. */
    private fun missed(why: String) {
        if (now() < retryAt) return
        retryAt = now() + BACKOFF_MS[minOf(misses, BACKOFF_MS.size - 1)]
        misses++
        if (misses == 3) note("Lost the server while streaming", mapOf("error" to why))
        if (misses >= 2) pool.execute { client.connectionPool.evictAll(); onUnreachable() }
    }

    /**
     * The songs that finished or were skipped last. They keep up to a quarter of the space, so going
     * back or playing one again doesn't need the network.
     */
    private fun recentlyPlayed(cur: Entry?): List<Entry> {
        val next = ahead.map { it.key }.toSet()
        var room = limitBytes / 4
        return entries.values.filter { it.played > 0 && it !== cur && it.source.key !in next && it.have.bytes > 0 }
            .sortedByDescending { it.played }.take(RECENT)
            .takeWhile { room -= it.have.bytes; room >= 0 }
    }

    /** Deletes the songs played longest ago until everything fits, the last few played after all others. */
    private fun makeRoom(cur: Entry?, coming: List<Entry>, recent: List<Entry>) {
        val keep = (listOfNotNull(cur) + coming).map { it.source.key }.toSet()
        var over = entries.values.sumOf { it.have.bytes } - limitBytes
        if (over > 0) for (e in entries.values.filter { it.readers == 0 && it.source.key !in keep && it.have.bytes > 0 }.sortedWith(compareBy({ it in recent }, { it.used }))) {
            over -= e.have.bytes
            drop(e)
            if (over <= 0) break
        }
        // Songs that were only ever looked at.
        entries.values.filter { it.readers == 0 && it.have.bytes == 0L && it.source.key !in keep && it.source.key !in fetches }.forEach { entries.remove(it.source.key) }
    }

    private fun drop(e: Entry) {
        fetches[e.source.key]?.stop()
        e.gone = true
        entries.remove(e.source.key)
        e.file.delete()
        e.art?.let(::forgetArt)
        dirty = true
    }

    // MARK: Covers

    /** Deletes a cover once no song here uses it. */
    private fun forgetArt(art: String) {
        if (entries.values.any { it.art == art }) return
        artAgain.remove(art)
        if (artHere.remove(art)) File(artDir, artName(art)).delete()
    }

    /**
     * Gets the next missing cover for songs that have begun to arrive, one at a time and never while
     * the song playing needs the connection. True while there are covers left to get.
     */
    private fun fetchArt(songs: List<Entry>, idle: Boolean): Boolean {
        val missing = songs.filter { it.have.bytes > 0 }.mapNotNull { it.art }.distinct().filter { it !in artHere && artAgain[it] != Long.MAX_VALUE }
        val t = now()
        if (idle && !artBusy && t >= retryAt) missing.firstOrNull { (artAgain[it] ?: 0) <= t }?.let { art ->
            artBusy = true
            pool.execute { saveArt(art) }
        }
        return missing.isNotEmpty()
    }

    private fun saveArt(art: String) {
        val tmp = File(artDir, artName(art) + ".tmp")
        // Long.MAX_VALUE: the server has no such cover, so don't ask again.
        var again = now() + 5_000
        var ok = false
        try {
            val req = artRequest(art)
            if (req == null) again = Long.MAX_VALUE
            else {
                val c = client.newCall(req)
                c.timeout().timeout(20, TimeUnit.SECONDS)
                c.execute().use { r ->
                    val image = r.isSuccessful && r.header("Content-Type")?.startsWith("image/") == true
                    if (image) {
                        tmp.outputStream().use { out -> r.body!!.byteStream().copyTo(out) }
                        ok = tmp.length() > 0
                    } else if (r.code < 500 && r.code != 429 && r.code != 408) again = Long.MAX_VALUE
                }
            }
        } catch (_: IOException) {
        } catch (_: RuntimeException) {
        }
        lock.withLock {
            artBusy = false
            if (ok && entries.values.any { it.art == art } && tmp.renameTo(File(artDir, artName(art)))) artHere += art
            else { tmp.delete(); if (!ok) artAgain[art] = again }
            pump()
        }
    }

    // MARK: Fetching

    private inner class Fetch(val entry: Entry, val offset: Long, val ahead: Boolean) : Runnable {
        @Volatile private var call: Call? = null
        @Volatile private var stopped = false
        /** The next byte this connection delivers. */
        private var at = offset
        private var lastByte = now()
        var answered = false
            private set

        /** Lock held. The connection closes soon after; a new fetch may start at once. */
        fun stop() {
            if (stopped) return
            stopped = true
            if (fetches[entry.source.key] === this) fetches.remove(entry.source.key)
            pool.execute { call?.cancel() }
        }

        fun flowing(withinMs: Long) = answered && now() - lastByte < withinMs

        fun stalled() = now() - lastByte > when {
            answered -> STALL_MS
            else -> {
                // Navidrome may be waiting for a free converter.
                val patience = if (!entry.source.converted) 12_000L else if (ahead) 40_000L else 25_000L
                // Just lost the signal: a request sent before it came back never gets an answer, so ask again soon.
                if (misses > 0) minOf(patience, 2_000L + 3_000L * misses) else patience
            }
        }

        /** This connection gets to `want` by itself soon, or there's no better way to get there. */
        fun leadsTo(want: Long): Boolean = when {
            !answered -> want == offset || !entry.ranged
            want < at -> false
            want - at <= JOIN_BYTES -> true
            else -> !entry.ranged
        }

        override fun run() {
            var error: IOException? = null
            try {
                fetch()
            } catch (e: IOException) {
                error = e
            } catch (e: RuntimeException) {
                error = StreamRefusedException(e.message ?: e.javaClass.simpleName)
            }
            lock.withLock {
                val mine = fetches[entry.source.key] === this
                if (mine) fetches.remove(entry.source.key)
                if (!stopped && error != null) failed(error)
                changed.signalAll()
                pump()
            }
        }

        private fun failed(e: IOException) {
            when {
                e is StreamRefusedException -> {
                    entry.failure = e
                    entry.notBefore = now() + 60_000
                    note("The server wouldn't stream a song", mapOf("song" to entry.source.songId, "error" to (e.message ?: ""), "ahead" to ahead.toString()))
                }
                e is Busy -> {
                    entry.failures++
                    // Only a song that keeps failing is given up on, and then only for now.
                    if (entry.failures >= 5) { entry.failures = 0; entry.failure = IOException(e.message); entry.notBefore = now() + 60_000 }
                    else entry.notBefore = now() + e.waitMs
                }
                else -> missed("${e.javaClass.simpleName}: ${e.message}")
            }
        }

        private fun fetch() {
            val req = request(entry.source, ahead).newBuilder()
                .header("Accept-Encoding", "identity")
                .apply { if (offset > 0) header("Range", "bytes=$offset-") }
                .build()
            val c = client.newCall(req)
            call = c
            if (stopped) return
            c.execute().use { r ->
                if (!accept(r)) return
                val body = r.body ?: throw IOException("Empty response")
                val buf = ByteArray(64 * 1024)
                RandomAccessFile(entry.file, "rw").use { out ->
                    body.byteStream().use { input ->
                        while (!stopped) {
                            val n = input.read(buf)
                            if (n < 0) { ended(); return }
                            if (n == 0) continue
                            out.seek(at)
                            out.write(buf, 0, n)
                            lock.withLock {
                                if (entry.gone) return
                                entry.have.add(at, at + n)
                                at += n
                                lastByte = now()
                                this@StreamCache.lastByte = lastByte
                                misses = 0
                                entry.failures = 0
                                dirty = true
                                if (entry.complete) save()
                                changed.signalAll()
                                // Reached a stretch that's already here (from before a seek).
                                if (at > offset && entry.have.contiguousEnd(at) > at) return
                                if (!stopped) pump()
                            }
                        }
                    }
                }
            }
        }

        /** Checks the answer's headers. False: nothing to read. */
        private fun accept(r: Response): Boolean {
            val type = r.header("Content-Type") ?: ""
            if (r.code == 416) return lock.withLock {
                // Asked past the end: the answer says how long the song really is.
                val size = r.header("Content-Range")?.substringAfter('/')?.toLongOrNull() ?: throw IOException("Bad range")
                if (size != entry.have.contiguousEnd(0)) restart() else { entry.total = size; dirty = true }
                false
            }
            if (r.code == 429 || r.code >= 500 || r.code == 408) {
                val wait = (r.header("Retry-After")?.toLongOrNull() ?: 3).coerceIn(1, 20)
                // Someone is waiting to hear this one: don't wait the whole time the server suggests.
                throw Busy("Server returned ${r.code}", if (ahead) wait * 1000 else minOf(wait, 3) * 1000)
            }
            if (!r.isSuccessful) throw StreamRefusedException("Server returned ${r.code}")
            // Navidrome reports failures (no converter, song missing) as JSON with a 200.
            if (type.contains("json") || type.contains("xml") || type.contains("html")) {
                val text = r.peekBody(2_000).string()
                throw Busy(Regex("\"message\"\\s*:\\s*\"([^\"]{1,160})").find(text)?.groupValues?.get(1) ?: "The server couldn't send this song", 2_000)
            }
            lock.withLock {
                answered = true
                lastByte = now()
                val size: Long?
                if (r.code == 206) {
                    val m = Regex("bytes (\\d+)-\\d*/(\\d+|\\*)").find(r.header("Content-Range") ?: "") ?: throw IOException("Bad range")
                    at = m.groupValues[1].toLong()
                    size = m.groupValues[2].toLongOrNull()
                    entry.ranged = true
                } else {
                    // From the top, whatever we asked for (a conversion still running). Bytes that are
                    // already here are the same ones, so they're simply written again.
                    at = 0
                    size = r.body?.contentLength()?.takeIf { it > 0 }
                    if (offset > 0) entry.ranged = false
                }
                val known = entry.total
                if (size != null) {
                    if ((known != null && known != size) || size < entry.have.end) { restart(); return false }
                    entry.total = size
                }
            }
            return true
        }

        /** The song changed on the server (new tags, say): what's here no longer fits it. */
        private fun restart() {
            if (entry.readers > 0 && entry.have.bytes > 0) throw StreamRefusedException("The song changed on the server")
            entry.have.clear()
            entry.total = null
            entry.file.delete()
            dirty = true
        }

        private fun ended() = lock.withLock {
            val total = entry.total
            when {
                at == 0L -> throw Busy("The server sent an empty song", 3_000)
                total == null -> { entry.total = at; dirty = true; save() }
                at < total -> throw IOException("Cut off")
                else -> save()
            }
        }
    }

    private class Busy(message: String, val waitMs: Long) : IOException(message)

    // MARK: Remembering across launches

    private fun safe(name: String) = name.map { if (it.isLetterOrDigit() || it == '-' || it == '.') it else '_' }.joinToString("")
    private fun fileName(key: String) = safe(key) + ".part"
    private fun artName(art: String) = safe(art) + ".img"

    private fun load() {
        val saved = runCatching { json.decodeFromString(ListSerializer(Saved.serializer()), indexFile.readText()) }.getOrDefault(emptyList())
        for (s in saved) {
            val ranges = ByteRanges(s.ranges.map { it.toLongArray() })
            val e = Entry(s.source, ranges, s.total, s.used).apply { played = s.played }
            if (ranges.bytes > 0 && e.file.length() >= ranges.end) entries[s.source.key] = e
        }
        val known = entries.values.map { it.file.name }.toSet() + indexFile.name + artDir.name
        dir.listFiles()?.filter { it.name !in known }?.forEach { it.delete() }
        val arts = entries.values.mapNotNull { it.art }.associateBy(::artName)
        artDir.listFiles()?.forEach { f -> arts[f.name]?.let { artHere += it } ?: f.delete() }
    }

    private fun save() {
        dirty = false
        savedAt = now()
        val all = entries.values.filter { it.have.bytes > 0 }.map { e ->
            Saved(e.source.copy(art = e.art), e.have.toList().map { it.toList() }, e.total, e.used, e.played)
        }
        val text = json.encodeToString(ListSerializer(Saved.serializer()), all)
        runCatching {
            val tmp = File(dir, "index.json.tmp")
            tmp.writeText(text)
            tmp.renameTo(indexFile)
        }
    }

    private companion object {
        val json = Json { ignoreUnknownKeys = true }
        /** Once a song is flowing, this long without a byte means the connection is dead. */
        const val STALL_MS = 6_000L
        const val TICK_MS = 1_000L
        /** How many played songs to hold on to. */
        const val RECENT = 10
        const val JOIN_BYTES = 256L * 1024
        const val MIN_FREE = 300L * 1024 * 1024
        val BACKOFF_MS = longArrayOf(300, 1_000, 2_000, 3_000, 5_000)
    }
}
