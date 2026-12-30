package app.tidepool.android.core

import android.net.Uri
import app.tidepool.android.TidepoolApp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.File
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
    /** When it last changed, for putting the ones in use first. */
    val changed: String? = null,
    /** Another copy of a song (from a best-of, a single) to the copy that's on the playlist. */
    val copies: Map<String, String> = emptyMap(),
) {
    /** The page to open for it, at one of its songs. */
    fun route(songId: String?): String {
        val song = songId?.takeIf { it in songIds }?.let { "?song=" + Uri.encode(copies[it] ?: it) }.orEmpty()
        return (if (kind == "family") "familyPlaylist/" else "playlist/") + Uri.encode(id) + song
    }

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

/** What a change to playlists did. [undo] puts removed songs back where they were. */
@Serializable data class PlaylistChange(
    val added: List<Item> = emptyList(),
    val removed: List<Item> = emptyList(),
    val failed: List<Item> = emptyList(),
    val undo: String? = null,
) {
    @Serializable data class Item(val id: String, val name: String = "", val count: Int = 0, val message: String = "")

    fun orThrow(): PlaylistChange = failed.firstOrNull()?.let { throw ApiException.Server(it.message.ifEmpty { "Something went wrong." }) } ?: this
}

/**
 * The checks in the Playlists sheet. A tap shows at once and the server follows, one tap after
 * another for each playlist; checking again what was just unchecked puts the songs back where they were.
 */
class PlaylistEditor(
    songIds: List<String>,
    private val scope: CoroutineScope,
    private val change: suspend (songs: List<String>, add: List<String>, remove: List<String>) -> PlaylistChange = SongPlaylists::change,
    private val undo: suspend (String) -> PlaylistChange = SongPlaylists::undo,
) {
    enum class Held { ALL, SOME, NONE }

    val songs = songIds.distinct()

    private val _wanted = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    /** What each tapped playlist should be. */
    val wanted: StateFlow<Map<String, Boolean>> = _wanted.asStateFlow()

    private val _problems = MutableStateFlow<Map<String, String>>(emptyMap())
    val problems: StateFlow<Map<String, String>> = _problems.asStateFlow()

    private class Job(var want: Boolean, var done: Boolean, var undo: String? = null, var running: Boolean = false)
    private val jobs = mutableMapOf<String, Job>()

    fun count(p: SongPlaylist) = songs.count { it in p.songIds }

    fun held(p: SongPlaylist, wanted: Map<String, Boolean> = this.wanted.value): Held = when (wanted[p.id]) {
        true -> Held.ALL
        false -> Held.NONE
        null -> when (count(p)) { 0 -> Held.NONE; songs.size -> Held.ALL; else -> Held.SOME }
    }

    fun toggle(p: SongPlaylist) = set(p.id, held(p) != Held.ALL)

    fun set(id: String, want: Boolean) {
        _wanted.update { it + (id to want) }
        _problems.update { it - id }
        val job = jobs.getOrPut(id) { Job(want, !want) }
        job.want = want
        if (job.running) return
        job.running = true
        scope.launch {
            try {
                while (job.want != job.done) {
                    val to = job.want
                    val back = job.undo
                    job.undo = null
                    when {
                        !to -> job.undo = change(songs, emptyList(), listOf(id)).undo
                        back != null -> try { undo(back) } catch (e: CancellationException) { throw e } catch (e: Exception) { change(songs, listOf(id), emptyList()) }
                        else -> change(songs, listOf(id), emptyList())
                    }
                    job.done = to
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                job.want = job.done
                // Back to what the playlist really has.
                _wanted.update { it - id }
                jobs.remove(id)
                _problems.update { it + (id to SongPlaylists.explain(e)) }
            } finally {
                job.running = false
            }
        }
    }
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
        keep(all)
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
        app.scope.launch(Dispatchers.IO) { file.delete() }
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

    private fun strings(ids: Collection<String>) = JsonArray(ids.map { JsonPrimitive(it) })

    /** Puts songs on some playlists and takes them off others. */
    suspend fun change(songIds: Collection<String>, add: List<String>, remove: List<String>): PlaylistChange =
        app.api.post<PlaylistChange>("/api/playlists/change", buildJsonObject {
            put("songIds", strings(songIds)); put("add", strings(add)); put("remove", strings(remove))
        }.toString()).orThrow()

    /** Puts removed songs back where they were (for half an hour after). */
    suspend fun undo(token: String): PlaylistChange =
        app.api.post<PlaylistChange>("/api/playlists/undo", buildJsonObject { put("undo", token) }.toString()).orThrow()

    /** Takes songs out of an open playlist by their place in it, so another copy of a song stays. Says so, with an Undo. False if it failed. */
    suspend fun removeAt(playlistId: String, name: String, items: List<Pair<Int, String>>): Boolean {
        try {
            val body = buildJsonObject {
                putJsonArray("items") { items.forEach { (index, songId) -> addJsonObject { put("index", index); put("songId", songId) } } }
            }.toString()
            val r = app.api.post<PlaylistChange>("/api/playlists/${Uri.encode(playlistId)}/remove", body).orThrow()
            val n = r.removed.firstOrNull()?.count ?: 0
            val text = if (n > 1) "Removed $n songs from $name" else "Removed from $name"
            Toasts.show(text, r.undo?.let { token ->
                ToastAction("Undo") {
                    app.scope.launch { runCatching { undo(token) }.onFailure { Toasts.show(explain(it)) } }
                }
            })
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Toasts.show(explain(e))
            return false
        }
    }

    /** What to tell the person. An app newer than the server is the one thing they can put right themselves. */
    fun explain(e: Throwable): String = when {
        (e as? ApiException.Server)?.code == 404 && e.message?.trimEnd('.') == "Not found" -> "Your Tidepool server needs an update for this."
        else -> e.message ?: "Something went wrong."
    }

    /** What the last run knew, so a song's menu has the answer at launch and with no signal. */
    private val file get() = File(app.filesDir, "song-playlists.json")

    private fun keep(all: List<SongPlaylist>) {
        app.scope.launch(Dispatchers.IO) { runCatching { file.writeText(json.encodeToString(ListSerializer(SongPlaylist.serializer()), all)) } }
    }

    suspend fun restore() {
        if (_lists.value != null || app.prefs.token.value == null) return
        val kept = withContext(Dispatchers.IO) { runCatching { json.decodeFromString(ListSerializer(SongPlaylist.serializer()), file.readText()) }.getOrNull() }
        _lists.compareAndSet(null, kept)
    }
}
