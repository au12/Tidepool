package app.tidepool.android.core

import kotlinx.coroutines.async

import app.tidepool.android.TidepoolApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.serializer
import java.io.File
import java.security.MessageDigest

/** Library reads with an on-disk copy of every answer, so browsing keeps working offline. */
class Library(private val app: TidepoolApp) {
    private val dir = File(app.cacheDir, "api").apply { mkdirs() }

    private fun key(method: String, params: Map<String, String>): File {
        val raw = method + "?" + params.toSortedMap().entries.joinToString("&") { "${it.key}=${it.value}" }
        val hash = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(dir, "$hash.json")
    }

    fun <T> cached(ser: KSerializer<T>, method: String, params: Map<String, String> = emptyMap()): T? =
        runCatching { decodeSubsonic(ser, key(method, params).readText()) }.getOrNull()

    suspend fun <T> fetch(ser: KSerializer<T>, method: String, params: Map<String, String> = emptyMap()): T {
        val file = key(method, params)
        if (app.offline) return withContext(Dispatchers.IO) { cached(ser, method, params) } ?: throw ApiException.Offline()
        return try {
            val text = app.api.subsonicRaw(method, params)
            val value = decodeSubsonic(ser, text)
            withContext(Dispatchers.IO) { runCatching { file.writeText(text) } }
            value
        } catch (e: ApiException.Offline) {
            withContext(Dispatchers.IO) { cached(ser, method, params) } ?: throw e
        } catch (e: ApiException.Unauthorized) {
            app.prefs.signOut()
            throw e
        }
    }

    suspend fun action(method: String, params: Map<String, String>): Boolean =
        runCatching { app.api.subsonic<EmptyBody>(method, params); true }.getOrDefault(false)

    fun clearCache() {
        dir.deleteRecursively()
        dir.mkdirs()
    }

    suspend fun albums(type: String, size: Int = 30, offset: Int = 0): List<Album> =
        fetch(serializer<AlbumListBody>(), "getAlbumList2", mapOf("type" to type, "size" to "$size", "offset" to "$offset")).albumList2?.album.orEmpty()

    suspend fun album(id: String): Album = fetch(serializer<AlbumBody>(), "getAlbum", mapOf("id" to id)).album ?: throw ApiException.Server("Album not found.")
    suspend fun artist(id: String): Artist = fetch(serializer<ArtistBody>(), "getArtist", mapOf("id" to id)).artist ?: throw ApiException.Server("Artist not found.")
    suspend fun playlist(id: String): Playlist = fetch(serializer<PlaylistBody>(), "getPlaylist", mapOf("id" to id)).playlist ?: throw ApiException.Server("Playlist not found.")
    suspend fun playlists(): List<Playlist> = fetch(serializer<PlaylistsBody>(), "getPlaylists").playlists?.playlist.orEmpty()
    suspend fun artists(): List<ArtistIndex> = fetch(serializer<ArtistsBody>(), "getArtists").artists?.index.orEmpty()
    suspend fun starred(): Starred = fetch(serializer<StarredBody>(), "getStarred2").starred2 ?: Starred()
    suspend fun topSongs(artist: String): List<Song> = fetch(serializer<TopSongsBody>(), "getTopSongs", mapOf("artist" to artist, "count" to "10")).topSongs?.song.orEmpty()
    suspend fun similarSongs(id: String): List<Song> = similar(id, 50)
    /** Every song, 100 at a time (Navidrome lists them all for an empty search). */
    suspend fun allSongs(offset: Int, size: Int = 100): List<Song> = fetch(serializer<SearchBody>(), "search3", mapOf("query" to "", "songCount" to "$size", "songOffset" to "$offset", "albumCount" to "0", "artistCount" to "0")).searchResult3?.song.orEmpty()
    suspend fun search(q: String): Starred = fetch(serializer<SearchBody>(), "search3", mapOf("query" to q, "songCount" to "25", "albumCount" to "12", "artistCount" to "8")).searchResult3 ?: Starred()

    suspend fun genres(): List<Genre> =
        fetch(serializer<GenresBody>(), "getGenres").genres?.genre.orEmpty().filter { it.value.isNotBlank() }.sortedBy { it.value.lowercase() }
    suspend fun albumsByGenre(genre: String, size: Int = 200): List<Album> =
        fetch(serializer<AlbumListBody>(), "getAlbumList2", mapOf("type" to "byGenre", "genre" to genre, "size" to "$size")).albumList2?.album.orEmpty()
    suspend fun songsByGenre(genre: String, count: Int = 200): List<Song> =
        fetch(serializer<SongsByGenreBody>(), "getSongsByGenre", mapOf("genre" to genre, "count" to "$count")).songsByGenre?.song.orEmpty()
    suspend fun setRating(id: String, rating: Int): Boolean = action("setRating", mapOf("id" to id, "rating" to "$rating"))

    /** Every song by an artist, album by album (for "Shuffle artist"). */
    suspend fun artistSongs(id: String, maxAlbums: Int = 40): List<Song> {
        val albums = artist(id).album.orEmpty().take(maxAlbums)
        return kotlinx.coroutines.coroutineScope {
            albums.map { a -> async { runCatching { album(a.id).song.orEmpty() }.getOrDefault(emptyList()) } }.flatMap { it.await() }
        }
    }

    suspend fun randomSongs(size: Int = 150): List<Song> {
        if (app.offline) return Shuffle.list(app.downloads.allSongs())
        return app.api.subsonic<RandomSongsBody>("getRandomSongs", mapOf("size" to "$size")).randomSongs?.song.orEmpty()
    }

    suspend fun lyrics(song: Song): Pair<StructuredLyrics?, String?> {
        val structured = runCatching { fetch(serializer<LyricsListBody>(), "getLyricsBySongId", mapOf("id" to song.id)).lyricsList?.structuredLyrics }.getOrNull()
        if (!structured.isNullOrEmpty()) return (structured.firstOrNull { it.synced } ?: structured.first()) to null
        val plain = runCatching { fetch(serializer<LyricsBody>(), "getLyrics", mapOf("artist" to (song.artist ?: ""), "title" to song.title)).lyrics?.value }.getOrNull()
        return null to plain?.takeIf { it.isNotBlank() }
    }
}

/** Hearts, synced with Navidrome stars. */
class Favorites(private val app: TidepoolApp) {
    private val _ids = MutableStateFlow<Set<String>>(emptySet())
    val ids: StateFlow<Set<String>> = _ids.asStateFlow()
    private val _songs = MutableStateFlow<List<Song>>(emptyList())
    val songs: StateFlow<List<Song>> = _songs.asStateFlow()

    suspend fun refresh() {
        val s = runCatching { app.library.starred() }.getOrNull() ?: return
        _songs.value = s.song.orEmpty()
        val all = (s.song.orEmpty().map { it.id } + s.album.orEmpty().map { it.id } + s.artist.orEmpty().map { it.id }).toMutableSet()
        // Keep hearts that haven't reached Navidrome yet.
        app.pendingStars.ops.forEach { if (it.on) all += it.id else all -= it.id }
        _ids.value = all
        if (app.prefs.autoDownloadFavorites.value) app.downloads.syncFavorites(_songs.value)
    }

    enum class Kind(val param: String) { SONG("id"), ALBUM("albumId"), ARTIST("artistId") }

    fun toggle(id: String, kind: Kind = Kind.SONG, song: Song? = null) {
        val on = id !in _ids.value
        _ids.value = if (on) _ids.value + id else _ids.value - id
        if (kind == Kind.SONG) _songs.value = if (on && song != null) listOf(song) + _songs.value else _songs.value.filterNot { it.id == id }
        if (app.offline) {
            app.pendingStars.add(PendingStars.Op(id, kind.param, on))
            return
        }
        app.scope.launch {
            val ok = app.library.action(if (on) "star" else "unstar", mapOf(kind.param to id))
            if (!ok) {
                _ids.value = if (on) _ids.value - id else _ids.value + id
                Toasts.show("Couldn't update favorites. Check your connection.")
            } else if (on && song != null && app.prefs.autoDownloadFavorites.value) {
                app.downloads.download(listOf(song))
            }
        }
    }
}

/** Tells Navidrome what was played; plays made offline are sent later. */
class Scrobbler(private val app: TidepoolApp) {
    @Serializable private data class Pending(val id: String, val time: Long)
    private val submitted = mutableSetOf<String>()
    private val ser = ListSerializer(Pending.serializer())

    private var pending: List<Pending>
        get() = app.prefs.getString("scrobbles")?.let { runCatching { json.decodeFromString(ser, it) }.getOrNull() } ?: emptyList()
        set(v) = app.prefs.putString("scrobbles", json.encodeToString(ser, v.takeLast(500)))

    fun started(song: Song) {
        if (!app.prefs.scrobble.value || song.isPreview || song.isRadio || app.offline) return
        app.scope.launch { app.library.action("scrobble", mapOf("id" to song.id, "submission" to "false")) }
    }

    /** [entryKey] identifies this play of the song in the queue. */
    fun progress(song: Song, entryKey: String, positionSec: Double, durationSec: Double) {
        if (!app.prefs.scrobble.value || song.isPreview || song.isRadio || entryKey in submitted || durationSec <= 30) return
        if (positionSec < minOf(240.0, durationSec / 2)) return
        submitted += entryKey
        val p = Pending(song.id, System.currentTimeMillis())
        if (app.offline) { pending = pending + p; return }
        app.scope.launch {
            val ok = app.library.action("scrobble", mapOf("id" to p.id, "time" to "${p.time}", "submission" to "true"))
            if (!ok) pending = pending + p
        }
    }

    fun flush() {
        val items = pending
        if (items.isEmpty() || !app.prefs.scrobble.value) return
        pending = emptyList()
        app.scope.launch {
            val failed = items.filterNot { app.library.action("scrobble", mapOf("id" to it.id, "time" to "${it.time}", "submission" to "true")) }
            if (failed.isNotEmpty()) pending = failed + pending
        }
    }
}

/** Simple app-wide snackbar messages. */
object Toasts {
    private val _message = MutableStateFlow<Toast?>(null)
    val message: StateFlow<Toast?> = _message.asStateFlow()
    fun show(text: String, action: ToastAction? = null) { _message.value = Toast(System.nanoTime(), text, action) }
}

/** A short message, sometimes with one thing to tap (Undo). */
class Toast(val at: Long, val text: String, val action: ToastAction? = null)
class ToastAction(val label: String, val run: () -> Unit)
