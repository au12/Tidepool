package app.tidepool.android.core

import app.tidepool.android.TidepoolApp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.putJsonArray
import java.util.concurrent.atomic.AtomicInteger

/** A playlist you can see and the songs in it. */
@Serializable data class SongPlaylist(
    val id: String,
    val name: String = "",
    /** own, family, smart or shared. */
    val kind: String = "own",
    /** Whose it is, for ones other people share. */
    val owner: String? = null,
    val coverArt: String? = null,
    val songCount: Int = 0,
    /** Whether you can take songs out of it. */
    val removable: Boolean = false,
    val songIds: Set<String> = emptySet(),
) {
    /** "Family playlist · 12 songs". */
    val about: String
        get() {
            val count = if (songCount == 1) "1 song" else "$songCount songs"
            return when (kind) {
                "family" -> "Family playlist · $count"
                "smart" -> "Smart playlist · $count"
                "shared" -> "By ${owner ?: "someone else"} · $count"
                else -> count
            }
        }
}

@Serializable data class PlaylistRemoval(val removed: List<Item> = emptyList(), val failed: List<Item> = emptyList()) {
    @Serializable data class Item(val id: String, val name: String = "")
}

/**
 * Which playlists each song is on, kept in memory so a song's menu knows straight away whether to
 * offer Remove from playlist. Loaded again after every playlist change this app makes, when a menu
 * or list opens on old answers, and when the app comes to the front.
 */
object SongPlaylists {
    private val app get() = TidepoolApp.instance

    private val _lists = MutableStateFlow<List<SongPlaylist>?>(null)
    /** null until they first load. */
    val lists: StateFlow<List<SongPlaylist>?> = _lists.asStateFlow()

    private val _changes = MutableStateFlow(0)
    /** Goes up after each playlist change, so an open playlist page loads again. */
    val changes: StateFlow<Int> = _changes.asStateFlow()

    @Volatile private var loadedAt = 0L
    private val latest = AtomicInteger()

    /** The playlists in [lists] with any of these songs on them. */
    fun containing(songIds: Collection<String>, lists: List<SongPlaylist>, removable: Boolean = false): List<SongPlaylist> =
        lists.filter { p -> (p.removable || !removable) && songIds.any { it in p.songIds } }

    suspend fun refresh() {
        if (app.prefs.token.value == null) return
        val mine = latest.incrementAndGet()
        val all: List<SongPlaylist> = app.api.get("/api/playlists/songs")
        // A newer load is on its way (a change was made meanwhile): this answer may be from before it.
        if (mine != latest.get()) return
        _lists.value = all
        loadedAt = System.currentTimeMillis()
    }

    fun refreshIfStale(afterMs: Long = 300_000) {
        if (System.currentTimeMillis() - loadedAt < afterMs || app.offline) return
        loadedAt = System.currentTimeMillis()
        app.scope.launch { quietRefresh() }
    }

    private suspend fun quietRefresh() {
        try { refresh() } catch (e: CancellationException) { throw e } catch (e: Exception) { loadedAt = 0 }
    }

    /** Signed out: the next person has other playlists. */
    fun clear() {
        latest.incrementAndGet()
        _lists.value = null
        loadedAt = 0
    }

    /** A playlist was made, changed or deleted (called by [Api] after such a request). */
    fun changed() {
        _changes.update { it + 1 }
        app.scope.launch { quietRefresh() }
    }

    /** Whether a request changes a playlist. */
    fun isChange(method: String, path: String): Boolean =
        listOf("createPlaylist", "updatePlaylist", "deletePlaylist").any { path.endsWith("/api/subsonic/$it") } ||
            (method != "GET" && ("/api/household/playlists" in path || "/api/playlists/" in path))

    /** Takes songs out of playlists (yours or the family's). Returns a sentence for a toast. */
    suspend fun remove(songIds: Collection<String>, from: List<Pair<String, String>>): String {
        val body = buildJsonObject {
            putJsonArray("songIds") { songIds.forEach { add(JsonPrimitive(it)) } }
            putJsonArray("playlistIds") { from.forEach { add(JsonPrimitive(it.first)) } }
        }.toString()
        val r = try {
            app.api.post<PlaylistRemoval>("/api/playlists/remove-songs", body)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return e.message ?: "Couldn't remove it."
        }
        val failed = r.failed.map { it.id }.toSet()
        return when {
            failed.isNotEmpty() -> "Couldn't remove from ${from.filter { it.first in failed }.joinToString(", ") { it.second }}."
            from.size == 1 -> "Removed from ${from[0].second}"
            else -> "Removed from ${from.size} playlists"
        }
    }

    /**
     * Takes the song at [row] of an open playlist out of it. [shown] is what the page lists (offline
     * it can be fewer than the playlist has). Returns a sentence for a toast.
     */
    suspend fun remove(row: Int, shown: List<Song>, from: Playlist): String {
        val all = from.entry.orEmpty().map { it.id }
        val place = placeOf(row, shown.map { it.id }, all) ?: return "Couldn't remove from ${from.name}."
        val id = all[place]
        // Another copy of the song stays: say exactly which one goes.
        if (from.editableBy(app.prefs.me.value?.username) && all.count { it == id } > 1) {
            return try {
                app.api.subsonicItems<EmptyBody>("updatePlaylist", listOf("playlistId" to from.id, "songIndexToRemove" to "$place"))
                "Removed from ${from.name}"
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                e.message ?: "Couldn't remove from ${from.name}."
            }
        }
        return remove(listOf(id), listOf(from.id to from.name))
    }

    /** Position in the whole playlist of a row in a (perhaps shorter) list of its songs: the second copy shown is the second copy there. */
    fun placeOf(row: Int, shown: List<String>, all: List<String>): Int? {
        val id = shown.getOrNull(row) ?: return null
        val nth = shown.take(row).count { it == id }
        return all.indices.filter { all[it] == id }.getOrNull(nth)
    }
}
