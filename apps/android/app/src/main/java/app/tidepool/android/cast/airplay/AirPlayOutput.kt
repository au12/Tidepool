package app.tidepool.android.cast.airplay

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/**
 * AirPlay from Android: Tidepool's own player keeps decoding (muted), `AirPlayTap` copies the
 * audio as it goes into the sink, and this sends it to the receiver over AirPlay 1 (RAOP) in
 * real time, 352 frames per packet. Lampan's sender does the protocol.
 */
object AirPlayOutput {
    private const val RATE = 44_100
    private const val FRAME = 352
    private const val FRAME_BYTES = FRAME * 4
    private const val LEAD_NS = 400_000_000L
    /** Roughly how far behind the phone's own position the receiver is (its 2 s buffer). */
    const val LATENCY_MS = 2_000L

    @Volatile var active = false
        private set
    /** ReplayGain and the like, applied here because the phone's own output is muted. */
    @Volatile var gain = 1f

    private var session: RaopSession? = null
    private var sender: Thread? = null
    private val lock = Object()
    private val ring = ByteArray(RATE * 4 * 8)
    private var readAt = 0
    private var size = 0

    /** Connect to the receiver. Throws with a readable message if it refuses. */
    suspend fun start(device: AirPlayDevice, volume: Float) = withContext(Dispatchers.IO) {
        stop()
        val port = device.airPlay1Port ?: throw IllegalStateException("${device.name} only speaks AirPlay 2, which Tidepool on Android can’t send to yet.")
        val s = RaopSession(device.ip, port)
        s.connect(volume.coerceIn(0f, 1f))
        session = s
        synchronized(lock) { readAt = 0; size = 0 }
        active = true
        sender = Thread({ pace(s) }, "tidepool-airplay").apply { priority = Thread.MAX_PRIORITY; start() }
    }

    fun stop() {
        active = false
        sender?.interrupt()
        sender = null
        val s = session ?: return
        session = null
        Thread { runCatching { s.stop() } }.start()
    }

    fun setVolume(v: Float) {
        val s = session ?: return
        Thread { runCatching { s.setVolume(v.coerceIn(0f, 1f)) } }.start()
    }

    /** Pause, seek or a new song: drop what's queued here and on the receiver. */
    fun flush() {
        synchronized(lock) { readAt = 0; size = 0 }
        val s = session ?: return
        Thread { runCatching { s.flush() } }.start()
    }

    /** 16-bit little-endian stereo at 44.1 kHz. Oldest audio is dropped if the queue is full. */
    fun offer(pcm: ByteArray, length: Int) {
        if (!active || length <= 0) return
        synchronized(lock) {
            var n = length
            var from = 0
            if (n > ring.size) { from = n - ring.size; n = ring.size }
            val overflow = size + n - ring.size
            if (overflow > 0) { readAt = (readAt + overflow) % ring.size; size -= overflow }
            var w = (readAt + size) % ring.size
            var left = n
            var src = from
            while (left > 0) {
                val chunk = minOf(left, ring.size - w)
                System.arraycopy(pcm, src, ring, w, chunk)
                w = (w + chunk) % ring.size
                src += chunk
                left -= chunk
            }
            size += n
        }
    }

    private fun take(out: ByteArray): Boolean = synchronized(lock) {
        if (size < out.size) return false
        var r = readAt
        var left = out.size
        var dst = 0
        while (left > 0) {
            val chunk = minOf(left, ring.size - r)
            System.arraycopy(ring, r, out, dst, chunk)
            r = (r + chunk) % ring.size
            dst += chunk
            left -= chunk
        }
        readAt = r
        size -= out.size
        true
    }

    /** Send frames on the wall clock, a little ahead, starting a fresh timeline after any gap. */
    private fun pace(s: RaopSession) {
        val frame = ByteArray(FRAME_BYTES)
        var start = 0L
        var sent = 0L
        var running = false
        var lastData = System.nanoTime()
        try {
            while (active && !Thread.currentThread().isInterrupted) {
                val now = System.nanoTime()
                if (running && now < start + sent * 1_000_000_000L / RATE - LEAD_NS) {
                    Thread.sleep(2)
                    continue
                }
                if (take(frame)) {
                    if (!running) {
                        // After a gap (pause, buffering) the receiver needs to know where "now" is.
                        runCatching { s.synchronizeAtNanos(s.networkClock.unixNanos()) }
                        start = now
                        sent = 0
                        running = true
                    }
                    s.sendFrame(frame)
                    sent += FRAME
                    lastData = now
                } else {
                    if (running && now - lastData > 250_000_000L) running = false
                    Thread.sleep(3)
                }
            }
        } catch (_: InterruptedException) {
            // stopped
        }
    }
}

/**
 * Sits last in ExoPlayer's audio chain: passes audio through untouched and, while AirPlay is on,
 * hands a 44.1 kHz 16-bit stereo copy to `AirPlayOutput`.
 */
@OptIn(UnstableApi::class)
class AirPlayTap : BaseAudioProcessor() {
    private var scratch = ByteArray(0)
    private var pos = 0.0
    private var prevL = 0f
    private var prevR = 0f

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        val e = inputAudioFormat.encoding
        if (e != C.ENCODING_PCM_16BIT && e != C.ENCODING_PCM_FLOAT && e != C.ENCODING_PCM_24BIT && e != C.ENCODING_PCM_32BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return
        if (AirPlayOutput.active) copyOut(inputBuffer.duplicate().order(ByteOrder.LITTLE_ENDIAN))
        val out = replaceOutputBuffer(remaining)
        out.put(inputBuffer)
        out.flip()
    }

    private fun sample(b: ByteBuffer, encoding: Int): Float = when (encoding) {
        C.ENCODING_PCM_16BIT -> b.short / 32768f
        C.ENCODING_PCM_FLOAT -> b.float
        C.ENCODING_PCM_24BIT -> {
            val lo = b.get().toInt() and 0xff
            val mid = b.get().toInt() and 0xff
            val hi = b.get().toInt()
            ((hi shl 16) or (mid shl 8) or lo) / 8_388_608f
        }
        else -> b.int / 2_147_483_648f
    }

    /** Downmix/upmix to stereo and resample to 44.1 kHz (linear; a no-op for CD-rate music). */
    private fun copyOut(b: ByteBuffer) {
        val fmt = inputAudioFormat
        val ch = fmt.channelCount.coerceAtLeast(1)
        val bytesPer = when (fmt.encoding) { C.ENCODING_PCM_16BIT -> 2; C.ENCODING_PCM_24BIT -> 3; else -> 4 }
        val frames = b.remaining() / (bytesPer * ch)
        if (frames == 0) return
        val step = fmt.sampleRate / 44_100.0
        val maxOut = (frames / step).toInt() + 2
        if (scratch.size < maxOut * 4) scratch = ByteArray(maxOut * 4)
        val g = AirPlayOutput.gain
        var o = 0
        for (i in 0 until frames) {
            var l = 0f
            var r = 0f
            for (c in 0 until ch) {
                val v = sample(b, fmt.encoding)
                when {
                    ch == 1 -> { l = v; r = v }
                    c == 0 -> l = v
                    c == 1 -> r = v
                    else -> {}
                }
            }
            // Emit output samples that fall between the previous input frame and this one.
            while (pos < 1.0) {
                val ls = (prevL + (l - prevL) * pos.toFloat()) * g
                val rs = (prevR + (r - prevR) * pos.toFloat()) * g
                val li = (ls * 32767f).roundToInt().coerceIn(-32768, 32767)
                val ri = (rs * 32767f).roundToInt().coerceIn(-32768, 32767)
                if (o + 4 > scratch.size) break
                scratch[o] = li.toByte(); scratch[o + 1] = (li shr 8).toByte()
                scratch[o + 2] = ri.toByte(); scratch[o + 3] = (ri shr 8).toByte()
                o += 4
                pos += step
            }
            pos -= 1.0
            prevL = l
            prevR = r
        }
        AirPlayOutput.offer(scratch, o)
    }

    override fun onFlush() {
        pos = 0.0
        prevL = 0f
        prevR = 0f
        if (AirPlayOutput.active) AirPlayOutput.flush()
    }
}
