package app.tidepool.android.core

import app.tidepool.android.TidepoolApp
import kotlinx.serialization.Serializable

/** One of your playlists and which of the asked-about songs it already has. */
@Serializable data class PlaylistMembership(
    val id: String,
    val name: String = "",
    val songCount: Int = 0,
    val coverArt: String? = null,
    val changed: String? = null,
    val contains: List<String> = emptyList(),
)

/** The Tidal release matching a library album (for the In my library / Full album switch). */
@Serializable data class AlbumLink(val tidalId: String? = null, val total: Int = 0)
@Serializable data class ArtistLink(val tidalId: String? = null)
@Serializable data class DedupeResult(val removed: Int = 0)

/**
 * Adding songs to playlists. A playlist never holds the same song twice: the picker shows which
 * playlists already have it, and the server drops repeats from every add anyway.
 */
object Playlists {
    private val app get() = TidepoolApp.instance

    suspend fun membership(songIds: List<String>): List<PlaylistMembership> =
        app.api.get("/api/playlists/membership", mapOf("ids" to songIds.distinct().joinToString(",")))

    /** Adds the songs a playlist doesn't have yet. Returns a sentence for a toast. */
    suspend fun add(songs: List<Song>, id: String, name: String, have: Collection<String>? = null): String {
        val ids = songs.filterNot { it.isPreview || it.isRadio }.map { it.id }.distinct()
        val already = have?.toSet() ?: runCatching { membership(ids).firstOrNull { it.id == id }?.contains?.toSet() }.getOrNull() ?: emptySet()
        val fresh = ids.filterNot { it in already }
        if (fresh.isEmpty()) return if (ids.size == 1) "Already in $name" else "All of these are already in $name"
        val items = listOf("playlistId" to id) + fresh.map { "songIdToAdd" to it }
        runCatching { app.api.subsonicItems<EmptyBody>("updatePlaylist", items) }.getOrElse { return "Couldn't add to $name." }
        val skipped = ids.size - fresh.size
        return when {
            ids.size == 1 -> "Added to $name"
            skipped > 0 -> "Added ${fresh.size} songs to $name ($skipped already there)"
            else -> "Added ${fresh.size} songs to $name"
        }
    }

    /**
     * Android Auto's one-tap button: the song goes into the car playlist (made on first use as
     * "From the car"). Returns a sentence for a toast.
     */
    suspend fun addToCar(song: Song): String {
        val car = app.prefs.carPlaylistId
        if (car != null) {
            val name = runCatching { app.library.playlists().firstOrNull { it.id == car }?.name }.getOrNull()
            if (name != null) return add(listOf(song), car, name)
        }
        val made = runCatching {
            app.api.subsonicItems<PlaylistBody>("createPlaylist", listOf("name" to "From the car", "songId" to song.id)).playlist
        }.getOrNull() ?: return "Couldn't make the car playlist."
        app.addresses.setCarPlaylist(made.id)
        return "Added to From the car"
    }

    suspend fun removeDuplicates(id: String): Int = app.api.send<DedupeResult>("/api/playlists/$id/dedupe", "POST", "{}").removed

    suspend fun tidalAlbum(libraryAlbumId: String): AlbumLink = app.api.get("/api/library/album/$libraryAlbumId/tidal")
    suspend fun tidalArtist(libraryArtistId: String): ArtistLink = app.api.get("/api/library/artist/$libraryArtistId/tidal")
}
