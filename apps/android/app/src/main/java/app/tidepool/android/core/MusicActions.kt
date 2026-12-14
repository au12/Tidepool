package app.tidepool.android.core

import android.os.Bundle
import android.provider.MediaStore
import app.tidepool.android.TidepoolApp
import java.text.Normalizer

/**
 * "Play X" from Google Assistant, Android Auto voice search and the play-from-search intent:
 * a song (then similar songs), an artist, an album start to finish, a playlist or favorites,
 * optionally shuffled ("shuffle Taylor Swift", "shuffle my Road Trip playlist").
 */
object MusicActions {
    enum class Kind { ANYTHING, SONG, ARTIST, ALBUM, PLAYLIST, FAVORITES }

    data class Request(val query: String, val kind: Kind, val artist: String? = null, val album: String? = null, val shuffle: Boolean = false)
    data class Resolved(val songs: List<Song>, val title: String, val shuffle: Boolean, val mix: Boolean = false)

    private val app get() = TidepoolApp.instance

    fun norm(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
        .lowercase().replace("&", "and").split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }.joinToString(" ")

    private fun <T> best(items: List<T>, query: String, name: (T) -> String): T? {
        val q = norm(query)
        if (q.isEmpty()) return items.firstOrNull()
        return items.firstOrNull { norm(name(it)) == q }
            ?: items.firstOrNull { norm(name(it)).startsWith(q) }
            ?: items.firstOrNull { norm(name(it)).contains(q) || q.contains(norm(name(it))) }
    }

    /** Reads a play-from-search request: the spoken query plus the optional focus extras. */
    fun parse(rawQuery: String?, extras: Bundle?): Request {
        var q = rawQuery?.trim().orEmpty()
        var shuffle = false
        Regex("^(shuffle|shuffled)\\s+(.*)$", RegexOption.IGNORE_CASE).find(q)?.let { shuffle = true; q = it.groupValues[2] }
        Regex("^(.*?)\\s+(on shuffle|shuffled)$", RegexOption.IGNORE_CASE).find(q)?.let { shuffle = true; q = it.groupValues[1] }
        if (extras?.getBoolean("android.intent.extra.shuffle") == true) shuffle = true
        q = q.replace(Regex("\\s+on tidepool$", RegexOption.IGNORE_CASE), "")
        val focus = extras?.getString(MediaStore.EXTRA_MEDIA_FOCUS)
        val artist = extras?.getString(MediaStore.EXTRA_MEDIA_ARTIST)
        val album = extras?.getString(MediaStore.EXTRA_MEDIA_ALBUM)
        val title = extras?.getString(MediaStore.EXTRA_MEDIA_TITLE)
        val playlist = extras?.getString("android.intent.extra.playlist")
        // Spoken hints: "the album Rumours", "my Road Trip playlist", "songs by Adele".
        var kind = Kind.ANYTHING
        Regex("^(the )?album (.*)$", RegexOption.IGNORE_CASE).find(q)?.let { kind = Kind.ALBUM; q = it.groupValues[2] }
        Regex("^(my )?(.*?) playlist$", RegexOption.IGNORE_CASE).find(q)?.let { kind = Kind.PLAYLIST; q = it.groupValues[2] }
        Regex("^(the )?playlist (.*)$", RegexOption.IGNORE_CASE).find(q)?.let { kind = Kind.PLAYLIST; q = it.groupValues[2] }
        Regex("^(music|songs) (by|from) (.*)$", RegexOption.IGNORE_CASE).find(q)?.let { kind = Kind.ARTIST; q = it.groupValues[3] }
        if (norm(q) in setOf("my favorites", "favorites", "my favourites", "favourites", "my likes", "liked songs")) kind = Kind.FAVORITES
        return when (focus) {
            MediaStore.Audio.Artists.ENTRY_CONTENT_TYPE -> Request(artist ?: q, Kind.ARTIST, shuffle = shuffle)
            MediaStore.Audio.Albums.ENTRY_CONTENT_TYPE -> Request(album ?: q, Kind.ALBUM, artist = artist, shuffle = shuffle)
            "vnd.android.cursor.item/playlist" -> Request(playlist ?: q, Kind.PLAYLIST, shuffle = shuffle)
            MediaStore.Audio.Media.ENTRY_CONTENT_TYPE -> Request(title ?: q, Kind.SONG, artist = artist, album = album, shuffle = shuffle)
            else -> Request(q, kind, shuffle = shuffle)
        }
    }

    suspend fun resolve(r: Request): Resolved? {
        if (app.prefs.token.value == null) return null
        val q = r.query.trim()
        if (q.isEmpty() && r.kind == Kind.ANYTHING) {
            return Resolved(app.library.randomSongs(150), "Shuffle all", shuffle = false)
        }
        return when (r.kind) {
            Kind.FAVORITES -> { app.favorites.refresh(); app.favorites.songs.value.takeIf { it.isNotEmpty() }?.let { Resolved(it, "Favorites", shuffle = true) } }
            Kind.PLAYLIST -> playlist(q, r.shuffle)
            Kind.ALBUM -> album(q, r.artist, null, r.shuffle)
            Kind.ARTIST -> artist(q, null, r.shuffle)
            Kind.SONG -> song(q, r.artist, r.shuffle)
            Kind.ANYTHING -> {
                playlist(q, r.shuffle, exactOnly = true)?.let { return it }
                val found = runCatching { app.library.search(q) }.getOrNull() ?: Starred()
                found.artist.orEmpty().firstOrNull { norm(it.name) == norm(q) }?.let { a -> artist(a.name, a.id, r.shuffle)?.let { return it } }
                found.album.orEmpty().firstOrNull { norm(it.name) == norm(q) }?.let { a -> album(a.name, null, a.id, r.shuffle)?.let { return it } }
                song(q, null, r.shuffle)
                    ?: found.artist.orEmpty().firstOrNull()?.let { artist(it.name, it.id, r.shuffle) }
                    ?: found.album.orEmpty().firstOrNull()?.let { album(it.name, null, it.id, r.shuffle) }
                    ?: playlist(q, r.shuffle)
            }
        }
    }

    private suspend fun playlist(q: String, shuffle: Boolean, exactOnly: Boolean = false): Resolved? {
        val lists = runCatching { app.library.playlists() }.getOrDefault(emptyList()).filterNot { it.name.startsWith("⏳") }
        val p = (if (exactOnly) lists.firstOrNull { norm(it.name) == norm(q) } else best(lists, q) { it.name }) ?: return null
        val songs = runCatching { app.library.playlist(p.id).entry.orEmpty() }.getOrDefault(emptyList())
        return songs.takeIf { it.isNotEmpty() }?.let { Resolved(it, p.name, shuffle) }
    }

    private suspend fun album(q: String, artist: String?, id: String?, shuffle: Boolean): Resolved? {
        val albumId = id ?: run {
            val albums = runCatching { app.library.search(listOfNotNull(q, artist).joinToString(" ")).album.orEmpty() }.getOrDefault(emptyList())
            val pool = artist?.let { a -> albums.filter { norm(it.artist ?: "").contains(norm(a)) } }?.ifEmpty { null } ?: albums
            (best(pool, q) { it.name } ?: albums.firstOrNull())?.id
        } ?: return null
        val a = runCatching { app.library.album(albumId) }.getOrNull() ?: return null
        val songs = a.song.orEmpty().sortedWith(compareBy({ it.discNumber ?: 1 }, { it.track ?: 0 }))
        return songs.takeIf { it.isNotEmpty() }?.let { Resolved(it, a.name, shuffle) }
    }

    private suspend fun artist(q: String, id: String?, shuffle: Boolean): Resolved? {
        val artistId = id ?: run {
            val artists = runCatching { app.library.search(q).artist.orEmpty() }.getOrDefault(emptyList())
            (best(artists, q) { it.name } ?: artists.firstOrNull())?.id
        } ?: return null
        val a = runCatching { app.library.artist(artistId) }.getOrNull() ?: return null
        val seen = mutableSetOf<String>()
        val songs = mutableListOf<Song>()
        runCatching { app.library.topSongs(a.name) }.getOrDefault(emptyList()).forEach { if (seen.add(it.id)) songs += it }
        a.album.orEmpty().sortedByDescending { it.year ?: 0 }.take(25).forEach { al ->
            runCatching { app.library.album(al.id).song.orEmpty() }.getOrDefault(emptyList()).forEach { if (seen.add(it.id)) songs += it }
        }
        // An artist plays mixed up, like a radio of their songs, unless asked otherwise.
        return songs.takeIf { it.isNotEmpty() }?.let { Resolved(it, a.name, shuffle = true) }
    }

    private suspend fun song(q: String, artist: String?, shuffle: Boolean): Resolved? {
        val found = runCatching { app.library.search(listOfNotNull(q, artist).joinToString(" ")).song.orEmpty() }.getOrDefault(emptyList())
        val pool = artist?.let { a -> found.filter { norm(it.artist ?: "").contains(norm(a)) } }?.ifEmpty { null } ?: found
        val s = best(pool, q) { it.title } ?: found.firstOrNull() ?: return null
        if (shuffle) return Resolved(listOf(s), s.title, shuffle = false, mix = true)
        val more = runCatching { app.library.similar(s.id, 40) }.getOrDefault(emptyList()).filterNot { it.id == s.id }
        return Resolved(listOf(s) + more, s.title, shuffle = false, mix = true)
    }
}
