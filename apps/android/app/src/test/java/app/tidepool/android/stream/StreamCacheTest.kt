package app.tidepool.android.stream

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.Random
import kotlin.concurrent.thread

class StreamCacheTest {
    private val server = BadServer()
    private lateinit var dir: File
    private lateinit var cache: StreamCache
    private var base = server.url

    @Before fun setUp() {
        dir = Files.createTempDirectory("stream").toFile()
        cache = make()
    }

    @After fun tearDown() {
        server.close()
        dir.deleteRecursively()
    }

    private fun make() = StreamCache(dir, OkHttpClient(), { s, ahead ->
        Request.Builder().url("$base/${s.key}").apply { if (ahead) header("X-Tidepool-Purpose", "download") }.build()
    }, artRequest = { Request.Builder().url("$base/art/$it").build() })

    /** A song of `seconds` at 40 kB/s (MP3 320). */
    private fun song(id: String, seconds: Int = 200, converted: Boolean = false): StreamSource {
        val bytes = ByteArray(seconds * RATE).also { Random(id.hashCode().toLong()).nextBytes(it) }
        server.songs[id] = bytes
        if (converted) server.converting += id
        return StreamSource(id, id.substringBefore('.'), emptyMap(), converted, "mp3", bytes.size.toLong(), RATE.toLong())
    }

    private fun readAll(s: StreamSource, from: Long = 0): ByteArray {
        val r = cache.open(s)
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(32_768)
        var at = from
        while (true) {
            val n = r.read(at, buf, 0, buf.size)
            if (n < 0) break
            out.write(buf, 0, n)
            at += n
        }
        r.close()
        return out.toByteArray()
    }

    private fun waitFor(ms: Long = 10_000, what: String = "", check: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!check()) {
            if (System.currentTimeMillis() > end) fail("Timed out: $what")
            Thread.sleep(10)
        }
    }

    private fun plan(cur: StreamSource?, ahead: List<StreamSource> = emptyList(), pos: Long = 0, limit: Long = 1L shl 30, allowed: Boolean = true) =
        cache.plan(cur, pos, ahead, limit, allowed)

    @Test fun `plays from the first bytes, long before the song is here`() {
        server.bytesPerSecond = 400_000
        val s = song("a")
        plan(s)
        val started = System.currentTimeMillis()
        val r = cache.open(s)
        val buf = ByteArray(4096)
        assertTrue(r.read(0, buf, 0, buf.size) > 0)
        assertTrue(System.currentTimeMillis() - started < 1_000)
        assertFalse(cache.isComplete("a"))
        r.close()
    }

    @Test fun `keeps songs ahead ready, in order, and no more than asked`() {
        val songs = (0..5).map { song("s$it") }
        plan(songs[0], songs.subList(1, 4))
        waitFor(what = "three ahead") { (0..3).all { cache.isComplete("s$it") } }
        Thread.sleep(300)
        assertTrue(server.hits.none { it.id == "s4" || it.id == "s5" })
        assertTrue(server.hits.filter { it.id != "s0" }.all { it.ahead })
        assertTrue(server.hits.filter { it.id == "s0" }.none { it.ahead })
        assertArrayEquals(server.songs["s3"], readAll(songs[3]))
    }

    @Test fun `the song playing comes first on a slow connection`() {
        server.bytesPerSecond = 2_000_000
        val songs = (0..3).map { song("s$it") }
        plan(songs[0], songs.drop(1))
        waitFor(what = "first song ahead") { server.hits.any { it.id == "s1" } }
        val r = cache.open(songs[0])
        // Half a minute of the first song was there before the second one was asked for.
        val buf = ByteArray(1)
        val t = System.currentTimeMillis()
        assertEquals(1, r.read(30L * RATE - 1, buf, 0, 1))
        assertTrue(System.currentTimeMillis() - t < 100)
        r.close()
    }

    @Test fun `music goes on through a dead zone and the songs after it`() {
        val songs = (0..3).map { song("s$it") }
        plan(songs[0], songs.drop(1))
        waitFor { (0..3).all { cache.isComplete("s$it") } }
        server.dead = true
        for (s in songs) assertArrayEquals(server.songs[s.key], readAll(s))
    }

    @Test fun `a connection that goes dead is picked up where it stopped`() {
        server.bytesPerSecond = 3_000_000
        val s = song("a")
        plan(s)
        var got: ByteArray? = null
        val t = thread { got = readAll(s) }
        waitFor { server.sent > 1_000_000 }
        server.dead = true
        Thread.sleep(2_000)
        server.dead = false
        server.dropAll()
        t.join(20_000)
        assertArrayEquals(server.songs["a"], got)
        assertTrue("resumed, not restarted", server.hits.drop(1).all { (it.from ?: 0) > 500_000 })
    }

    @Test fun `a silent connection is given up on and replaced`() {
        server.dead = true
        val s = song("a")
        plan(s)
        var got: ByteArray? = null
        val t = thread { got = readAll(s) }
        Thread.sleep(500)
        // The signal is back, but the first connection never answers.
        server.dead = false
        cache.networkChanged()
        t.join(5_000)
        assertArrayEquals(server.songs["a"], got)
    }

    @Test fun `without a network change it still recovers within seconds`() {
        server.bytesPerSecond = 3_000_000
        val s = song("a")
        plan(s)
        var got: ByteArray? = null
        val t = thread { got = readAll(s) }
        waitFor { server.sent > 1_000_000 }
        server.dead = true
        Thread.sleep(9_000)
        server.dead = false
        val back = System.currentTimeMillis()
        t.join(30_000)
        assertArrayEquals(server.songs["a"], got)
        assertTrue("took ${System.currentTimeMillis() - back}", System.currentTimeMillis() - back < 20_000)
    }

    @Test fun `skipping several songs starts the new one at once and drops the old ones`() {
        server.bytesPerSecond = 1_000_000
        val songs = (0..9).map { song("s$it") }
        plan(songs[0], songs.subList(1, 6))
        for (i in 1..5) plan(songs[i], songs.subList(i + 1, minOf(i + 6, 10)))
        val t = System.currentTimeMillis()
        val r = cache.open(songs[5])
        r.read(0, ByteArray(10), 0, 10)
        assertTrue(System.currentTimeMillis() - t < 1_000)
        r.close()
        waitFor(20_000) { cache.isComplete("s5") }
        assertFalse(cache.isComplete("s1"))
    }

    @Test fun `a skip on a dead connection plays the opening that was saved`() {
        server.bytesPerSecond = 3_000_000
        val songs = (0..3).map { song("s$it") }
        plan(songs[0], songs.drop(1))
        waitFor(20_000) { server.hits.any { it.id == "s3" } }
        server.dead = true
        plan(songs[2], songs.drop(3))
        val r = cache.open(songs[2])
        val buf = ByteArray(1)
        val t = System.currentTimeMillis()
        assertEquals(1, r.read(20L * RATE - 40_000, buf, 0, 1))
        assertTrue(System.currentTimeMillis() - t < 200)
        r.close()
    }

    @Test fun `converted songs have no size until they end`() {
        server.bytesPerSecond = 5_000_000
        val s = song("a", converted = true)
        plan(s)
        val r = cache.open(s)
        r.read(0, ByteArray(10), 0, 10)
        assertEquals(null, r.total)
        r.close()
        assertArrayEquals(server.songs["a"], readAll(s))
        assertEquals(server.songs["a"]!!.size.toLong(), cache.open(s).total)
    }

    @Test fun `a cut off conversion resumes, from the start if it must`() {
        server.bytesPerSecond = 5_000_000
        val s = song("a", converted = true)
        plan(s)
        var got: ByteArray? = null
        val t = thread { got = readAll(s) }
        waitFor { server.sent > 1_000_000 }
        server.dropAll()
        t.join(20_000)
        assertArrayEquals(server.songs["a"], got)
    }

    @Test fun `seeking past what is here jumps there and fills the gap later`() {
        server.bytesPerSecond = 4_000_000
        val s = song("a", seconds = 600)
        plan(s)
        waitFor { server.sent > 200_000 }
        val r = cache.open(s)
        val at = 500L * RATE
        val buf = ByteArray(100)
        val t = System.currentTimeMillis()
        assertTrue(r.read(at, buf, 0, 100) > 0)
        assertTrue(System.currentTimeMillis() - t < 1_500)
        r.close()
        waitFor(20_000) { cache.isComplete("a") }
        assertArrayEquals(server.songs["a"], readAll(s))
    }

    @Test fun `survives a restart of the app`() {
        val a = song("a")
        plan(a)
        waitFor { cache.isComplete("a") }
        Thread.sleep(100)
        cache = make()
        assertTrue(cache.isComplete("a"))
        server.dead = true
        assertArrayEquals(server.songs["a"], readAll(a))
    }

    @Test fun `stays within its size and keeps what is coming up`() {
        val songs = (0..7).map { song("s$it") } // 8 MB each
        val limit = 30_000_000L
        for (i in 0..5) {
            plan(songs[i], songs.subList(i + 1, i + 3), limit = limit)
            waitFor { cache.isComplete("s$i") && cache.isComplete("s${i + 1}") }
        }
        waitFor { cache.isComplete("s7") }
        plan(songs[5], songs.subList(6, 8), limit = limit)
        assertTrue("${cache.bytes}", cache.bytes <= limit)
        assertTrue(cache.isComplete("s6") && cache.isComplete("s7"))
        assertFalse(cache.isComplete("s0"))
    }

    @Test fun `played and skipped songs stay for a while, also after a restart`() {
        val songs = (0..9).map { song("s$it", seconds = 50) } // 2 MB each
        val limit = 16_000_000L // a quarter holds two played songs
        for (i in 0..5) {
            plan(songs[i], songs.subList(i + 1, i + 4), limit = limit)
            // s2 is skipped a moment after it starts.
            waitFor(what = "s$i") { (i == 2 || cache.isComplete("s$i")) && cache.isComplete("s${i + 1}") }
        }
        waitFor { cache.isComplete("s8") }
        assertTrue(cache.isComplete("s4") && cache.isComplete("s3"))
        assertFalse(cache.isComplete("s0"))
        assertTrue(cache.bytes <= limit)
        cache = make()
        plan(songs[5], songs.subList(6, 10), limit = limit)
        waitFor { cache.isComplete("s8") }
        assertTrue(cache.isComplete("s4") && cache.isComplete("s3"))
    }

    @Test fun `covers come with the songs and go with them`() {
        server.covers["one"] = ByteArray(50_000) { 1 }
        server.covers["two"] = ByteArray(50_000) { 2 }
        val a = song("a", 20).copy(art = "one")
        val b = song("b", 20).copy(art = "one")
        val c = song("c", 20).copy(art = "two")
        val d = song("d", 20).copy(art = "gone")
        plan(a, listOf(b, c, d))
        waitFor { cache.artFile("one") != null && cache.artFile("two") != null && cache.isComplete("d") }
        assertArrayEquals(server.covers["two"], cache.artFile("two")!!.readBytes())
        assertEquals(1, server.hits.count { it.id == "art/one" })
        Thread.sleep(1_500)
        assertEquals("a missing cover is asked for once", 1, server.hits.count { it.id == "art/gone" })
        cache = make()
        assertTrue("still here after a restart", cache.artFile("one") != null)
        // b still uses the first cover; c is gone and takes the second along.
        plan(b)
        waitFor { cache.isComplete("b") }
        cache.clear()
        assertTrue(cache.artFile("one") != null)
        assertEquals(null, cache.artFile("two"))
        plan(d)
        cache.clear()
        assertEquals(null, cache.artFile("one"))
        assertEquals(0, File(dir, "art").list()!!.size)
    }

    @Test fun `covers follow when the signal is back, and for songs saved before covers were`() {
        server.covers["one"] = ByteArray(50_000) { 1 }
        val a = song("a", 20)
        plan(a)
        waitFor { cache.isComplete("a") }
        server.dead = true
        val now = cache.best(a.copy(art = "one"))
        assertEquals("one", now.art)
        plan(now)
        Thread.sleep(500)
        assertEquals(null, cache.artFile("one"))
        server.dead = false
        server.dropAll()
        waitFor(15_000) { plan(now); Thread.sleep(200); cache.artFile("one") != null }
    }

    @Test fun `a missing song fails, a busy server doesn't`() {
        val a = song("a")
        server.refuse["a"] = 404
        plan(a)
        try { readAll(a); fail("should fail") } catch (_: StreamRefusedException) {}
        val b = song("b")
        server.refuse["b"] = 503
        plan(b)
        var got: ByteArray? = null
        val t = thread { got = readAll(b) }
        Thread.sleep(1_500)
        server.refuse.clear()
        t.join(10_000)
        assertArrayEquals(server.songs["b"], got)
    }

    @Test fun `offline mode uses no network`() {
        val a = song("a")
        plan(a, allowed = false)
        try { readAll(a); fail("should fail") } catch (_: StreamOfflineException) {}
        assertTrue(server.hits.isEmpty())
    }

    @Test fun `prefers a whole copy, and a nearly whole one over starting again`() {
        val flac = song("x.raw").copy(estimatedBytes = 8_000_000)
        val mp3 = StreamSource("x.mp3", "x", emptyMap(), true, "mp3", 2_000_000, 10_000)
        assertEquals(mp3, cache.best(mp3))
        plan(flac)
        waitFor { cache.isComplete("x.raw") }
        assertEquals(flac, cache.best(mp3))
    }

    @Test fun `carries on at a new address`() {
        server.bytesPerSecond = 3_000_000
        val s = song("a")
        plan(s)
        var got: ByteArray? = null
        val t = thread { got = readAll(s) }
        waitFor { server.sent > 1_000_000 }
        BadServer().use { away ->
            away.songs["a"] = server.songs["a"]!!
            server.dead = true
            base = away.url
            Thread.sleep(3_100)
            cache.networkChanged()
            t.join(5_000)
            assertArrayEquals(away.songs["a"], got)
            assertTrue(away.hits.all { (it.from ?: 0) > 500_000 })
        }
    }

    private companion object { const val RATE = 40_000 }
}
