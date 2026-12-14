package app.tidepool.android.playback

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.EqFilter
import app.tidepool.android.core.EqProfile
import app.tidepool.android.core.EqSearchResult
import app.tidepool.android.core.Prefs
import app.tidepool.android.core.json
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Parametric equalizer for everything the phone plays: an AutoEq headphone correction or ten
 * sliders. The settings live here; [EqProcessor] (inside ExoPlayer's audio pipeline) reads them.
 */
object Equalizer {
    val bands = listOf(31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0)

    @Serializable data class State(
        val enabled: Boolean = false,
        val profile: String = "Custom",
        val preamp: Double = 0.0,
        val filters: List<EqFilter> = emptyList(),
        val custom: List<Double> = List(10) { 0.0 },
        val version: Int = 0,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()
    @Volatile var snapshot: State = State()
        private set
    private var prefs: Prefs? = null

    fun load(p: Prefs) {
        prefs = p
        val s = p.getString("eq")?.let { runCatching { json.decodeFromString(State.serializer(), it) }.getOrNull() } ?: State()
        publish(s.copy(custom = s.custom.takeIf { it.size == bands.size } ?: List(bands.size) { 0.0 }), save = false)
    }

    private fun publish(s: State, save: Boolean = true) {
        val next = s.copy(version = _state.value.version + 1)
        _state.value = next
        snapshot = next
        if (save) prefs?.putString("eq", json.encodeToString(State.serializer(), next))
    }

    private fun customFilters(g: List<Double>) = bands.zip(g).map { (f, gain) -> EqFilter("peak", f, gain, 1.41) }

    fun setEnabled(on: Boolean) = publish(_state.value.copy(enabled = on, filters = _state.value.filters.ifEmpty { customFilters(_state.value.custom) }))

    fun setBand(i: Int, gain: Double) {
        val c = _state.value.custom.toMutableList().also { it[i] = gain }
        publish(_state.value.copy(profile = "Custom", custom = c, filters = customFilters(c), preamp = -(c.maxOrNull() ?: 0.0).coerceAtLeast(0.0)))
    }

    fun flat() = publish(_state.value.copy(profile = "Custom", custom = List(bands.size) { 0.0 }, filters = customFilters(List(bands.size) { 0.0 }), preamp = 0.0))

    fun apply(p: EqProfile) = publish(_state.value.copy(enabled = true, profile = p.name, preamp = p.preamp, filters = p.filters))

    suspend fun search(q: String): List<EqSearchResult> = TidepoolApp.instance.api.get("/api/eq/autoeq", mapOf("q" to q))
    suspend fun profile(r: EqSearchResult): EqProfile = TidepoolApp.instance.api.get("/api/eq/autoeq/profile", mapOf("path" to r.path))
}

/** RBJ cookbook biquad, transposed direct form II. */
private class Biquad(f: EqFilter, fs: Double) {
    var b0 = 1.0; var b1 = 0.0; var b2 = 0.0; var a1 = 0.0; var a2 = 0.0

    init {
        val freq = f.freq.coerceIn(10.0, fs * 0.45)
        val a = 10.0.pow(f.gain / 40)
        val w0 = 2 * PI * freq / fs
        val cw = cos(w0); val sw = sin(w0)
        val alpha = sw / (2 * f.q.coerceAtLeast(0.05))
        val a0: Double
        when (f.type) {
            "lowshelf" -> {
                val s = 2 * sqrt(a) * alpha
                b0 = a * ((a + 1) - (a - 1) * cw + s); b1 = 2 * a * ((a - 1) - (a + 1) * cw); b2 = a * ((a + 1) - (a - 1) * cw - s)
                a0 = (a + 1) + (a - 1) * cw + s; a1 = -2 * ((a - 1) + (a + 1) * cw); a2 = (a + 1) + (a - 1) * cw - s
            }
            "highshelf" -> {
                val s = 2 * sqrt(a) * alpha
                b0 = a * ((a + 1) + (a - 1) * cw + s); b1 = -2 * a * ((a - 1) + (a + 1) * cw); b2 = a * ((a + 1) + (a - 1) * cw - s)
                a0 = (a + 1) - (a - 1) * cw + s; a1 = 2 * ((a - 1) - (a + 1) * cw); a2 = (a + 1) - (a - 1) * cw - s
            }
            else -> {
                b0 = 1 + alpha * a; b1 = -2 * cw; b2 = 1 - alpha * a
                a0 = 1 + alpha / a; a1 = -2 * cw; a2 = 1 - alpha / a
            }
        }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    }
}

/** Runs the equalizer on 16-bit or float PCM inside ExoPlayer's audio sink. */
@OptIn(UnstableApi::class)
class EqProcessor : BaseAudioProcessor() {
    private var version = -1
    private var on = false
    private var gain = 1.0
    private var sections: Array<Biquad> = emptyArray()
    private var z1 = DoubleArray(0)
    private var z2 = DoubleArray(0)

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        // Anything else passes straight through (the processor stays inactive).
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        version = -1
        return inputAudioFormat
    }

    private fun refresh() {
        val s = Equalizer.snapshot
        if (s.version == version) return
        version = s.version
        on = s.enabled && (s.filters.any { it.gain != 0.0 } || s.preamp != 0.0)
        gain = 10.0.pow(s.preamp / 20)
        val fs = inputAudioFormat.sampleRate.toDouble().coerceAtLeast(8000.0)
        sections = s.filters.filter { it.gain != 0.0 }.map { Biquad(it, fs) }.toTypedArray()
        val n = sections.size * inputAudioFormat.channelCount.coerceAtLeast(1)
        if (z1.size != n) { z1 = DoubleArray(n); z2 = DoubleArray(n) }
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        refresh()
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return
        val out = replaceOutputBuffer(remaining)
        if (!on) {
            out.put(inputBuffer)
            out.flip()
            return
        }
        val channels = inputAudioFormat.channelCount.coerceAtLeast(1)
        val float = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        val n = sections.size
        val input = inputBuffer.order(ByteOrder.nativeOrder())
        var ch = 0
        while (input.hasRemaining()) {
            var x = (if (float) input.float.toDouble() else input.short / 32768.0) * gain
            val base = ch * n
            for (s in 0 until n) {
                val q = sections[s]
                val y = q.b0 * x + z1[base + s]
                z1[base + s] = q.b1 * x - q.a1 * y + z2[base + s]
                z2[base + s] = q.b2 * x - q.a2 * y
                x = y
            }
            if (float) out.putFloat(x.coerceIn(-1.5, 1.5).toFloat())
            else out.putShort((x * 32767.0).coerceIn(-32768.0, 32767.0).toInt().toShort())
            ch = (ch + 1) % channels
        }
        out.flip()
    }

    override fun onFlush() {
        z1.fill(0.0)
        z2.fill(0.0)
    }

    override fun onReset() {
        version = -1
        sections = emptyArray()
        z1 = DoubleArray(0)
        z2 = DoubleArray(0)
    }
}
