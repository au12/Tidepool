package app.tidepool.android.core

import kotlinx.serialization.Serializable

@Serializable
data class ReplayGain(
    val trackGain: Double? = null,
    val albumGain: Double? = null,
    val trackPeak: Double? = null,
    val albumPeak: Double? = null,
)

@Serializable
data class Song(
    val id: String,
    val title: String = "",
    val album: String? = null,
    val albumId: String? = null,
    val artist: String? = null,
    val artistId: String? = null,
    val track: Int? = null,
    val discNumber: Int? = null,
    val year: Int? = null,
    val duration: Int? = null,
    val coverArt: String? = null,
    val suffix: String? = null,
    val contentType: String? = null,
    val bitRate: Int? = null,
    val size: Long? = null,
    val starred: String? = null,
    val samplingRate: Int? = null,
    val bitDepth: Int? = null,
    val replayGain: ReplayGain? = null,
    /** Discover previews play from a signed Tidepool URL instead of Navidrome. */
    val externalUrl: String? = null,
    val imageRef: String? = null,
) {
    val isPreview get() = externalUrl != null
    val artistLine get() = artist ?: "Unknown artist"

    val qualityLabel: String?
        get() {
            val fmt = suffix?.uppercase() ?: return null
            val bd = bitDepth ?: 0
            val sr = samplingRate ?: 0
            if (bd > 0 && sr > 0) {
                val khz = sr / 1000.0
                val k = if (khz % 1.0 == 0.0) khz.toInt().toString() else String.format("%.1f", khz)
                return "$fmt $bd/$k"
            }
            val br = bitRate ?: 0
            if (br > 0 && fmt !in setOf("FLAC", "ALAC", "WAV", "AIFF")) return "$fmt $br"
            return fmt
        }

    val isHiRes get() = (bitDepth ?: 0) > 16 || (samplingRate ?: 0) > 48000
}

@Serializable
data class Album(
    val id: String,
    val name: String = "",
    val artist: String? = null,
    val artistId: String? = null,
    val coverArt: String? = null,
    val songCount: Int? = null,
    val duration: Int? = null,
    val year: Int? = null,
    val starred: String? = null,
    val genre: String? = null,
    val song: List<Song>? = null,
)

@Serializable
data class Artist(
    val id: String,
    val name: String = "",
    val coverArt: String? = null,
    val albumCount: Int? = null,
    val starred: String? = null,
    val album: List<Album>? = null,
)

@Serializable
data class Playlist(
    val id: String,
    val name: String = "",
    val songCount: Int? = null,
    val duration: Int? = null,
    val coverArt: String? = null,
    val owner: String? = null,
    val comment: String? = null,
    val entry: List<Song>? = null,
)

@Serializable data class ArtistIndex(val name: String = "", val artist: List<Artist>? = null)
@Serializable data class LyricLine(val start: Int? = null, val value: String = "")
@Serializable data class StructuredLyrics(val synced: Boolean = false, val line: List<LyricLine>? = null, val offset: Int? = null)

// Subsonic bodies (contents of "subsonic-response")
@Serializable data class AlbumList(val album: List<Album>? = null)
@Serializable data class AlbumListBody(val albumList2: AlbumList? = null)
@Serializable data class AlbumBody(val album: Album? = null)
@Serializable data class ArtistBody(val artist: Artist? = null)
@Serializable data class ArtistsWrapper(val index: List<ArtistIndex>? = null)
@Serializable data class ArtistsBody(val artists: ArtistsWrapper? = null)
@Serializable data class PlaylistsWrapper(val playlist: List<Playlist>? = null)
@Serializable data class PlaylistsBody(val playlists: PlaylistsWrapper? = null)
@Serializable data class PlaylistBody(val playlist: Playlist? = null)
@Serializable data class Starred(val song: List<Song>? = null, val album: List<Album>? = null, val artist: List<Artist>? = null)
@Serializable data class StarredBody(val starred2: Starred? = null)
@Serializable data class SearchBody(val searchResult3: Starred? = null)
@Serializable data class SongList(val song: List<Song>? = null)
@Serializable data class RandomSongsBody(val randomSongs: SongList? = null)
@Serializable data class TopSongsBody(val topSongs: SongList? = null)
@Serializable data class SimilarSongsBody(val similarSongs2: SongList? = null)
@Serializable data class SongBody(val song: Song? = null)
@Serializable data class LyricsList(val structuredLyrics: List<StructuredLyrics>? = null)
@Serializable data class LyricsListBody(val lyricsList: LyricsList? = null)
@Serializable data class PlainLyrics(val value: String? = null)
@Serializable data class LyricsBody(val lyrics: PlainLyrics? = null)
@Serializable class EmptyBody

// Tidepool API
@Serializable data class Me(val id: String, val username: String, val name: String, val isAdmin: Boolean = false)
@Serializable data class LoginResponse(val status: String, val me: Me? = null, val token: String? = null, val mfaToken: String? = null)
@Serializable data class TPArtistRef(val id: String, val name: String)
@Serializable data class TPLibraryStatus(val state: String, val have: Int? = null, val total: Int? = null, val navidromeId: String? = null)
@Serializable data class TPProgress(val current: Int, val total: Int)
@Serializable data class TPRequestRef(val id: String, val status: String, val progress: TPProgress? = null)
@Serializable data class TPAlbumRef(val id: String, val title: String, val cover: String? = null)

@Serializable
data class TPTrack(
    val id: String,
    val title: String,
    val version: String? = null,
    val duration: Int = 0,
    val explicit: Boolean = false,
    val artists: List<TPArtistRef> = emptyList(),
    val album: TPAlbumRef? = null,
    val quality: String? = null,
    val streamable: Boolean = true,
    val lib: TPLibraryStatus? = null,
    val req: TPRequestRef? = null,
) {
    val artistLine get() = artists.joinToString(", ") { it.name }
    val fullTitle get() = if (version != null) "$title ($version)" else title
}

@Serializable
data class TPAlbum(
    val id: String,
    val title: String,
    val cover: String? = null,
    val artists: List<TPArtistRef> = emptyList(),
    val releaseDate: String? = null,
    val type: String = "",
    val numberOfTracks: Int = 0,
    val quality: String? = null,
    val lib: TPLibraryStatus? = null,
    val req: TPRequestRef? = null,
) {
    val artistLine get() = artists.joinToString(", ") { it.name }
}

@Serializable data class TPArtist(val id: String, val name: String, val picture: String? = null)
@Serializable data class TPSearchResults(val tracks: List<TPTrack> = emptyList(), val albums: List<TPAlbum> = emptyList(), val artists: List<TPArtist> = emptyList())
@Serializable data class TPAlbumDetail(val album: TPAlbum, val tracks: List<TPTrack> = emptyList())

@Serializable
data class TPFindReason(val type: String, val seed: String? = null) {
    val text: String
        get() = when (type) {
            "similar-artist" -> "Because you like ${seed ?: "similar artists"}"
            "radio" -> "Sounds like ${seed ?: "your favorites"}"
            "listenbrainz" -> "From your listening"
            "lastfm" -> "Fans of ${seed ?: "your artists"} love this"
            "loved" -> "Because you loved ${seed ?: "a song"}"
            "new-release" -> "New from ${seed ?: "an artist you like"}"
            "trending" -> "Trending now"
            else -> ""
        }
}

@Serializable data class TPFindItem(val track: TPTrack, val reason: TPFindReason)
@Serializable data class TPForYou(val greetingName: String = "", val finds: List<TPFindItem> = emptyList(), val newReleases: List<TPAlbum> = emptyList(), val warming: Boolean = false)

@Serializable
data class TPDownloadRequest(
    val id: String,
    val kind: String,
    val title: String,
    val subtitle: String? = null,
    val image: String? = null,
    val status: String,
    val progress: TPProgress? = null,
    val error: String? = null,
)

@Serializable data class TPCreateRequestResult(val request: TPDownloadRequest, val deduped: Boolean = false)
@Serializable data class TPSignedUrl(val url: String)
@Serializable data class ErrorBody(val error: String? = null, val message: String? = null)
