package app.tidepool.android.core

import app.tidepool.android.TidepoolApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.serializer
import okhttp3.Request
import java.util.concurrent.TimeUnit

/** Home and away: use the home address when it answers (and we're not on mobile data; a VPN on Wi-Fi is fine). */
class AddressPicker(private val app: TidepoolApp) {
    private val probe = Api.client.newBuilder().connectTimeout(2500, TimeUnit.MILLISECONDS).readTimeout(2500, TimeUnit.MILLISECONDS).build()
    @Volatile private var choosing = false

    suspend fun refreshMe() {
        if (app.prefs.token.value == null) return
        runCatching { app.api.get<Me>("/api/me") }.onSuccess { app.prefs.setMe(it) }
    }

    suspend fun choose() {
        val server = app.prefs.server.value ?: return
        if (choosing) return
        choosing = true
        try {
            val me = app.prefs.me.value
            val candidates = buildList {
                me?.addresses?.home?.let { Api.normalize(it) }?.takeIf { !app.network.cellular.value }?.let { add(it) }
                add(server)
                me?.addresses?.away?.let { Api.normalize(it) }?.takeIf { it != server }?.let { add(it) }
            }
            val pick = candidates.firstOrNull { answers(it) } ?: server
            if (app.prefs.active.value != pick) app.prefs.setActive(pick)
        } finally {
            choosing = false
        }
    }

    val usingHome: Boolean
        get() = app.prefs.me.value?.addresses?.home?.let { Api.normalize(it) }?.let { it == app.prefs.active.value && it != app.prefs.server.value } == true

    private suspend fun answers(base: String): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            probe.newCall(Request.Builder().url(base.trimEnd('/') + "/healthz").header("User-Agent", Api.userAgent).build()).execute().use { it.code == 200 }
        }.getOrDefault(false)
    }

    /** Saves a server-side preference (autoplay, share listening, theme...). Shared with the web. */
    fun setPref(
        autoplay: Boolean? = null,
        shareListening: Boolean? = null,
        theme: String? = null,
        skipIntro: Boolean? = null,
        downloadOnLove: Boolean? = null,
        shuffleStyle: String? = null,
    ) {
        val me = app.prefs.me.value ?: return
        val p = me.prefs ?: MePrefs()
        app.prefs.setMe(
            me.copy(
                prefs = p.copy(
                    autoplay = autoplay ?: p.autoplay,
                    shareListening = shareListening ?: p.shareListening,
                    theme = theme ?: p.theme,
                    skipIntro = skipIntro ?: p.skipIntro,
                    downloadOnLove = downloadOnLove ?: p.downloadOnLove,
                    shuffleStyle = shuffleStyle ?: p.shuffleStyle,
                ),
            ),
        )
        val body = buildJsonObject {
            autoplay?.let { put("autoplay", it) }
            shareListening?.let { put("shareListening", it) }
            theme?.let { put("theme", it) }
            skipIntro?.let { put("skipIntro", it) }
            downloadOnLove?.let { put("downloadOnLove", it) }
            shuffleStyle?.let { put("shuffleStyle", it) }
        }.toString()
        app.scope.launch { runCatching { app.api.call("/api/me/prefs", "PATCH", body) }.onFailure { Toasts.show(it.message ?: "Couldn't save that.") } }
    }
}

/** Sets (or clears) the car playlist. */
fun AddressPicker.setCarPlaylist(id: String?) {
    val app = TidepoolApp.instance
    val me = app.prefs.me.value ?: return
    app.prefs.setMe(me.copy(prefs = (me.prefs ?: MePrefs()).copy(carPlaylistId = id)))
    val body = buildJsonObject { put("carPlaylistId", id) }.toString()
    app.scope.launch { runCatching { app.api.call("/api/me/prefs", "PATCH", body) }.onFailure { Toasts.show(it.message ?: "Couldn't save that.") } }
}

/**
 * Resume long tracks: songs of 10 minutes or more remember their place as Navidrome bookmarks,
 * so the spot follows the person to their other devices; a local copy covers offline.
 */
class Bookmarks(private val app: TidepoolApp) {
    companion object {
        const val MIN_SECONDS = 600
        fun qualifies(s: Song) = (s.duration ?: 0) >= MIN_SECONDS && !s.isPreview && !s.isRadio
    }

    private val ser = MapSerializer(String.serializer(), Long.serializer())
    private var positions: MutableMap<String, Long> =
        app.prefs.getString("bookmarks")?.let { runCatching { json.decodeFromString(ser, it).toMutableMap() }.getOrNull() } ?: mutableMapOf()
    private val lastSent = mutableMapOf<String, Long>()

    private fun persist() = app.prefs.putString("bookmarks", json.encodeToString(ser, positions))

    suspend fun refresh() {
        if (app.offline) return
        val list = runCatching { app.api.subsonic<BookmarksBody>("getBookmarks").bookmarks?.bookmark }.getOrNull() ?: return
        positions = list.associate { it.entry.id to it.position }.toMutableMap()
        persist()
    }

    /** Where to start, in ms, if this song was left part way through. */
    fun position(s: Song): Long? {
        if (!qualifies(s)) return null
        val p = positions[s.id] ?: return null
        val dur = (s.duration ?: 0) * 1000L
        return p.takeIf { it > 30_000 && it < dur - 30_000 }
    }

    fun save(s: Song, ms: Long) {
        if (!qualifies(s) || ms < 30_000 || ms > (s.duration ?: 0) * 1000L - 30_000) return
        lastSent[s.id]?.let { if (kotlin.math.abs(it - ms) < 5000) return }
        lastSent[s.id] = ms
        positions[s.id] = ms
        persist()
        app.scope.launch { app.library.action("createBookmark", mapOf("id" to s.id, "position" to "$ms")) }
    }

    fun forget(s: Song) {
        if (positions.remove(s.id) == null) return
        lastSent.remove(s.id)
        persist()
        app.scope.launch { app.library.action("deleteBookmark", mapOf("id" to s.id)) }
    }
}

/** Hearts changed while offline wait here until the connection comes back. */
class PendingStars(private val app: TidepoolApp) {
    @Serializable data class Op(val id: String, val param: String, val on: Boolean)
    private val ser = ListSerializer(Op.serializer())

    var ops: List<Op>
        get() = app.prefs.getString("favorites.pending")?.let { runCatching { json.decodeFromString(ser, it) }.getOrNull() } ?: emptyList()
        private set(v) = app.prefs.putString("favorites.pending", json.encodeToString(ser, v))

    fun add(op: Op) { ops = ops.filterNot { it.id == op.id } + op }

    fun flush() {
        val todo = ops
        if (todo.isEmpty() || app.offline) return
        app.scope.launch {
            val left = todo.filterNot { app.library.action(if (it.on) "star" else "unstar", mapOf(it.param to it.id)) }
            ops = left
            if (left.isEmpty()) app.favorites.refresh()
        }
    }
}

/** Family playlists, Blend and who's playing what. */
object Family {
    private val app get() = TidepoolApp.instance

    suspend fun playlists(): List<FamilyPlaylist> = app.api.get("/api/household/playlists")
    suspend fun playlist(id: String): FamilyPlaylistDetail = app.api.get("/api/household/playlists/$id")
    suspend fun people(): FamilyPeople = app.api.get("/api/household/people")
    suspend fun now(): List<NowPlayingEntry> = app.api.get("/api/household/now")
    suspend fun blend(with: List<String>): BlendMix = app.api.get("/api/household/blend", mapOf("with" to with.joinToString(","), "size" to "60"))

    private fun ids(songs: List<Song>) = buildJsonObject { putJsonArray("songIds") { songs.forEach { add(kotlinx.serialization.json.JsonPrimitive(it.id)) } } }

    fun add(songs: List<Song>, to: FamilyPlaylist) {
        app.scope.launch {
            runCatching { app.api.call("/api/household/playlists/${to.id}/songs", "POST", ids(songs).toString()) }
                .onSuccess { Toasts.show("Added to ${to.name}") }
                .onFailure { Toasts.show(it.message ?: "Couldn't add.") }
        }
    }

    suspend fun create(name: String, songs: List<Song>): FamilyPlaylist {
        val body = buildJsonObject {
            put("name", name)
            putJsonArray("songIds") { songs.forEach { add(kotlinx.serialization.json.JsonPrimitive(it.id)) } }
        }.toString()
        return app.api.send("/api/household/playlists", "POST", body)
    }

    suspend fun remove(songId: String, from: String) = app.api.call("/api/household/playlists/$from/songs/$songId", "DELETE")
    suspend fun delete(id: String) = app.api.call("/api/household/playlists/$id", "DELETE")
}

/** Internet radio stations saved in Navidrome, played through Tidepool. */
object Radio {
    private val app get() = TidepoolApp.instance
    suspend fun list(): List<RadioStation> = app.api.get("/api/radio")
    suspend fun search(q: String?, tag: String?): List<RadioSearchResult> =
        app.api.get("/api/radio/search", if (tag != null) mapOf("tag" to tag) else mapOf("q" to (q ?: "")))
    suspend fun add(r: RadioSearchResult): List<RadioStation> {
        val body = buildJsonObject {
            put("name", r.name)
            put("streamUrl", r.streamUrl)
            r.homePageUrl?.let { put("homePageUrl", it) }
            r.favicon?.let { put("favicon", it) }
            r.country?.let { put("country", it) }
            r.codec?.let { put("codec", it) }
            r.bitrate?.let { put("bitrate", it) }
            putJsonArray("tags") { r.tags.orEmpty().take(10).forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) } }
        }.toString()
        return app.api.send("/api/radio", "POST", body)
    }
    suspend fun remove(id: String) = app.api.call("/api/radio/$id", "DELETE")
    @Serializable data class Now(val title: String? = null)
    suspend fun now(id: String): String? = runCatching { app.api.get<Now>("/api/radio/$id/now").title }.getOrNull()
    fun iconUrl(id: String) = app.api.absolute("/api/radio/$id/icon")
}

/** Saves a playlist with these songs, in order, in one call. */
suspend fun Library.createPlaylist(name: String, songs: List<Song>) {
    val items = listOf("name" to name) + songs.filterNot { it.isPreview || it.isRadio }.map { "songId" to it.id }
    TidepoolApp.instance.api.subsonicItems<PlaylistBody>("createPlaylist", items)
}

/** Songs like a song, an album or an artist (getSimilarSongs takes any of the three ids). */
suspend fun Library.similar(id: String, count: Int = 50): List<Song> {
    val app = TidepoolApp.instance
    if (app.offline) return emptyList()
    val b = app.api.subsonic<SimilarSongsBody>("getSimilarSongs", mapOf("id" to id, "count" to "$count"))
    return b.similarSongs?.song ?: b.similarSongs2?.song.orEmpty()
}

/** Word-synced lyrics first (OpenSubsonic songLyrics v2), else line-synced, else plain. */
suspend fun Library.lyricsEnhanced(song: Song): Pair<StructuredLyrics?, String?> {
    val list = runCatching { fetch(serializer<LyricsListBody>(), "getLyricsBySongId", mapOf("id" to song.id, "enhanced" to "true")).lyricsList?.structuredLyrics }.getOrNull()
    if (!list.isNullOrEmpty()) {
        val main = list.filter { it.kind == null || it.kind == "main" }.ifEmpty { list }
        return (main.firstOrNull { !it.cueLine.isNullOrEmpty() } ?: main.firstOrNull { it.synced } ?: main.first()) to null
    }
    return lyrics(song)
}
