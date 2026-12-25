package app.tidepool.android.core

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class AudioQuality(val label: String, val detail: String, val format: String, val bitRate: Int?, val mbPerMinute: Double?) {
    ORIGINAL("Original", "Exactly as stored. Best quality.", "raw", null, null),
    FLAC("FLAC", "Lossless. Converts other formats to FLAC.", "flac", null, null),
    MP3_320("MP3 320 kbps", "Near CD quality, much smaller.", "mp3", 320, 2.4),
    MP3_256("MP3 256 kbps", "Great everyday quality.", "mp3", 256, 1.9),
    MP3_192("MP3 192 kbps", "Great everyday quality.", "mp3", 192, 1.4),
    MP3_128("MP3 128 kbps", "Saves the most data and space.", "mp3", 128, 0.96),
    AAC_256("AAC 256 kbps", "Near CD quality, much smaller.", "aac", 256, 1.9),
    AAC_192("AAC 192 kbps", "Great everyday quality.", "aac", 192, 1.4),
    AAC_128("AAC 128 kbps", "Saves the most data and space.", "aac", 128, 0.96),
    OPUS_192("Opus 192 kbps", "Efficient and transparent.", "opus", 192, 1.4),
    OPUS_128("Opus 128 kbps", "Small files that still sound great.", "opus", 128, 0.96);

    fun transcodes(song: Song): Boolean {
        val suffix = song.suffix?.lowercase() ?: ""
        return when (this) {
            ORIGINAL -> false
            FLAC -> suffix != "flac"
            else -> !(suffix == format && (song.bitRate ?: Int.MAX_VALUE) <= (bitRate ?: 0))
        }
    }

    fun streamParams(song: Song): Map<String, String> {
        if (!transcodes(song)) return mapOf("id" to song.id, "format" to "raw")
        return buildMap {
            put("id", song.id)
            put("format", format)
            bitRate?.let { put("maxBitRate", it.toString()) }
            put("estimateContentLength", "true")
        }
    }

    fun fileExtension(song: Song): String = if (!transcodes(song)) (song.suffix ?: "flac").lowercase() else when (format) {
        "opus" -> "opus"
        "aac" -> "aac"
        else -> format
    }
}

enum class ReplayGainMode(val label: String) { OFF("Off"), TRACK("Track"), ALBUM("Album") }

/** Sign-in state and app settings, backed by private SharedPreferences. */
class Prefs(context: Context) {
    private val p: SharedPreferences = context.getSharedPreferences("tidepool", Context.MODE_PRIVATE)

    private val _server = MutableStateFlow(p.getString("server", null))
    val server: StateFlow<String?> = _server.asStateFlow()
    private val _token = MutableStateFlow(p.getString("token", null))
    val token: StateFlow<String?> = _token.asStateFlow()
    private val _me = MutableStateFlow(p.getString("me", null)?.let { runCatching { json.decodeFromString(Me.serializer(), it) }.getOrNull() })
    val me: StateFlow<Me?> = _me.asStateFlow()

    val lastServer: String get() = p.getString("server", "") ?: ""

    /** The address in use now: the home (LAN) one when it answers, else the one typed or the away one. */
    private val _active = MutableStateFlow<String?>(null)
    val active: StateFlow<String?> = _active.asStateFlow()
    fun setActive(url: String?) { _active.value = url }

    fun setMe(me: Me) {
        p.edit().putString("me", json.encodeToString(Me.serializer(), me)).apply()
        _me.value = me
    }

    fun signIn(server: String, token: String, me: Me?) {
        p.edit().putString("server", server).putString("token", token).putString("me", me?.let { json.encodeToString(Me.serializer(), it) }).apply()
        _server.value = server
        _active.value = server
        _me.value = me
        _token.value = token
    }

    fun signOut() {
        p.edit().remove("token").remove("me").apply()
        _token.value = null
        _me.value = null
        SongPlaylists.clear()
    }

    val api: Api get() = Api(_active.value ?: _server.value ?: "http://localhost", _token.value)

    // Settings
    private fun <E : Enum<E>> enumFlow(key: String, default: E, values: Array<E>) =
        MutableStateFlow(values.firstOrNull { it.name == p.getString(key, null) } ?: default)

    val wifiQuality = enumFlow("q.wifi", AudioQuality.ORIGINAL, AudioQuality.entries.toTypedArray())
    val cellularQuality = enumFlow("q.cell", AudioQuality.MP3_320, AudioQuality.entries.toTypedArray())
    val downloadQuality = enumFlow("q.download", AudioQuality.ORIGINAL, AudioQuality.entries.toTypedArray())
    val replayGain = enumFlow("rg", ReplayGainMode.OFF, ReplayGainMode.entries.toTypedArray())
    val downloadOverCellular = MutableStateFlow(p.getBoolean("dl.cellular", false))
    val autoDownloadFavorites = MutableStateFlow(p.getBoolean("dl.favorites", false))
    val storageLimitGb = MutableStateFlow(p.getInt("dl.limitGB", 0))
    /** Songs after the one playing to keep ready on this phone, on Wi-Fi and on mobile data. */
    val aheadWifi = MutableStateFlow(p.getInt("stream.ahead.wifi", 10))
    val aheadCellular = MutableStateFlow(p.getInt("stream.ahead.cell", 5))
    /** Space for streamed songs. The ones played longest ago make way first. */
    val streamCacheMb = MutableStateFlow(p.getInt("stream.cacheMB", 2048))
    val offlineOnly = MutableStateFlow(p.getBoolean("offlineOnly", false))
    val scrobble = MutableStateFlow(p.getBoolean("scrobble", true))
    /** Ask before a new album or playlist replaces a queue the person edited. */
    val warnReplace = MutableStateFlow(p.getBoolean("player.warnReplace", true))
    val autoplay: Boolean get() = _me.value?.prefs?.autoplay ?: true
    /** Discover plays each card as it comes to the top. */
    val discoverAutoplay = MutableStateFlow(p.getBoolean("discover.autoplay", true))
    /** The car playlist's id (a server setting, shared with the web; Android Auto's Add to playlist fills it). */
    val carPlaylistId: String? get() = _me.value?.prefs?.carPlaylistId
    /** Home sections in the order shown; missing ones are hidden. Null = the default order. */
    val homeSections = MutableStateFlow(p.getString("home.sections", null)?.split(',')?.filter { it.isNotBlank() })
    fun setHomeSections(v: List<String>?) { homeSections.value = v; p.edit().putString("home.sections", v?.joinToString(",")).apply() }

    fun set(flow: MutableStateFlow<AudioQuality>, key: String, v: AudioQuality) { flow.value = v; p.edit().putString(key, v.name).apply() }
    fun setReplayGain(v: ReplayGainMode) { replayGain.value = v; p.edit().putString("rg", v.name).apply() }
    fun setBool(flow: MutableStateFlow<Boolean>, key: String, v: Boolean) { flow.value = v; p.edit().putBoolean(key, v).apply() }
    fun setInt(flow: MutableStateFlow<Int>, key: String, v: Int) { flow.value = v; p.edit().putInt(key, v).apply() }
    fun setStorageLimit(v: Int) { storageLimitGb.value = v; p.edit().putInt("dl.limitGB", v).apply() }

    fun getString(key: String): String? = p.getString(key, null)
    fun putString(key: String, v: String?) = p.edit().putString(key, v).apply()
    fun getBoolean(key: String, default: Boolean): Boolean = p.getBoolean(key, default)
    fun putBoolean(key: String, v: Boolean) = p.edit().putBoolean(key, v).apply()
}
