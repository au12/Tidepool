package app.tidepool.android.stream

import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

/** A tiny music server on a connection that can be slow, drop, or go dead, like a phone in a car. */
class BadServer : AutoCloseable {
    data class Hit(val id: String, val from: Long?, val ahead: Boolean, val at: Long)

    private val socket = ServerSocket(0)
    private val open = CopyOnWriteArrayList<Socket>()
    val hits = CopyOnWriteArrayList<Hit>()
    val covers = ConcurrentHashMap<String, ByteArray>()
    val songs = ConcurrentHashMap<String, ByteArray>()
    /** Ids that are being converted: no size, no ranges, until `converted` holds them. */
    val converting = ConcurrentHashMap.newKeySet<String>()
    /** Answer this status to the next requests for an id. */
    val refuse = ConcurrentHashMap<String, Int>()
    @Volatile var bytesPerSecond = 50_000_000L
    /** No signal: connections stay open but nothing moves, like a phone in a tunnel. */
    @Volatile var dead = false
    @Volatile var sent = 0L

    val url get() = "http://127.0.0.1:${socket.localPort}"

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val s = runCatching { socket.accept() }.getOrNull() ?: break
                open += s
                thread(isDaemon = true) { runCatching { serve(s) }; runCatching { s.close() }; open -= s }
            }
        }
    }

    /** The signal comes back; connections from before never recover. */
    fun dropAll() = open.forEach { runCatching { it.close() } }

    private fun serve(s: Socket) {
        val input = BufferedReader(InputStreamReader(s.getInputStream()))
        val out = s.getOutputStream()
        val bornDead = dead
        while (true) {
            val line = input.readLine() ?: return
            val headers = HashMap<String, String>()
            while (true) {
                val h = input.readLine() ?: return
                if (h.isEmpty()) break
                headers[h.substringBefore(':').lowercase()] = h.substringAfter(':').trim()
            }
            if (bornDead || dead) { Thread.sleep(120_000); return }
            val id = line.split(' ')[1].removePrefix("/")
            val from = headers["range"]?.removePrefix("bytes=")?.substringBefore('-')?.toLong()
            hits += Hit(id, from, headers["x-tidepool-purpose"] == "download", System.currentTimeMillis())
            if (id.startsWith("art/")) {
                val art = covers[id.removePrefix("art/")]
                if (art == null) out.write("HTTP/1.1 404 Nope\r\nContent-Length: 0\r\n\r\n".toByteArray())
                else { out.write("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: ${art.size}\r\n\r\n".toByteArray()); out.write(art) }
                out.flush()
                continue
            }
            refuse[id]?.let { code ->
                out.write("HTTP/1.1 $code Nope\r\nContent-Length: 0\r\nRetry-After: 1\r\n\r\n".toByteArray())
                return@let
            } ?: run {
                val body = songs[id] ?: ByteArray(0)
                val whole = id in converting
                val start = if (whole) 0 else (from ?: 0).toInt()
                if (whole) out.write("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nAccept-Ranges: none\r\nTransfer-Encoding: chunked\r\n\r\n".toByteArray())
                else if (from != null) out.write("HTTP/1.1 206 Partial\r\nContent-Type: audio/mpeg\r\nContent-Range: bytes $start-${body.size - 1}/${body.size}\r\nContent-Length: ${body.size - start}\r\n\r\n".toByteArray())
                else out.write("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: ${body.size}\r\n\r\n".toByteArray())
                var at = start
                while (at < body.size) {
                    while (dead) { Thread.sleep(20); if (s.isClosed) return }
                    val n = minOf(16_384, body.size - at)
                    if (whole) out.write("${n.toString(16)}\r\n".toByteArray())
                    out.write(body, at, n)
                    if (whole) out.write("\r\n".toByteArray())
                    out.flush()
                    at += n
                    sent += n
                    Thread.sleep(maxOf(0, n * 1000L / bytesPerSecond))
                }
                if (whole) out.write("0\r\n\r\n".toByteArray())
            }
            out.flush()
        }
    }

    override fun close() {
        socket.close()
        dropAll()
    }
}
