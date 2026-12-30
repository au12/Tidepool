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
    /** Every credited artist (OpenSubsonic), for songs with more than one. */
    val artists: List<ArtistRef>? = null,
    /** 1-5 stars, 0 or null for none. */
    val userRating: Int? = null,
    val genre: String? = null,
    val playCount: Int? = null,
) {
    val isPreview: Boolean get() = externalUrl != null && !isRadio
    /** An internet radio station, played through Tidepool's relay. */
    val isRadio: Boolean get() = id.startsWith("radio:")
    val radioId: String get() = id.removePrefix("radio:")
    val artistLine get() = artist ?: "Unknown artist"
    val linkedArtists: List<ArtistRef>
        get() = artists?.takeIf { it.size > 1 } ?: listOf(ArtistRef(artistId, artist ?: "Unknown artist"))

    companion object {
        fun radio(st: RadioStation) = Song(
            id = "radio:${st.id}",
            title = st.name,
            artist = listOfNotNull(st.country, st.codec?.uppercase()).joinToString(" · ").ifEmpty { "Internet radio" },
            duration = 0,
            externalUrl = "/api/radio/${st.id}/stream",
        )
    }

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
    /** OpenSubsonic: album, ep, single, compilation, live... */
    val releaseTypes: List<String>? = null,
    val artists: List<ArtistRef>? = null,
    val userRating: Int? = null,
    val playCount: Int? = null,
    val created: String? = null,
)

@Serializable data class ArtistRef(val id: String? = null, val name: String = "")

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
    val public: Boolean? = null,
    val readonly: Boolean? = null,
    /** Set on smart playlists (Navidrome refills them). */
    val validUntil: String? = null,
) {
    val isSmart: Boolean get() = validUntil != null
    fun editableBy(username: String?): Boolean = (owner == null || owner.equals(username, ignoreCase = true)) && readonly != true && !isSmart
}

@Serializable data class Genre(val value: String = "", val songCount: Int? = null, val albumCount: Int? = null)
@Serializable data class GenreList(val genre: List<Genre>? = null)
@Serializable data class GenresBody(val genres: GenreList? = null)
@Serializable data class SongsByGenreBody(val songsByGenre: SongList? = null)
@Serializable data class ArtistIndex(val name: String = "", val artist: List<Artist>? = null)
@Serializable data class LyricLine(val start: Int? = null, val value: String = "")
/** A word of a word-synced line (OpenSubsonic songLyrics v2), times in ms. */
@Serializable data class LyricCue(val start: Int? = null, val end: Int? = null, val value: String = "")
@Serializable data class LyricCueLine(val index: Int? = null, val start: Int? = null, val end: Int? = null, val value: String = "", val cue: List<LyricCue>? = null)
@Serializable data class StructuredLyrics(
    val synced: Boolean = false,
    val line: List<LyricLine>? = null,
    val offset: Int? = null,
    val cueLine: List<LyricCueLine>? = null,
    val kind: String? = null,
)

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
@Serializable data class SimilarSongsBody(val similarSongs: SongList? = null, val similarSongs2: SongList? = null)
@Serializable data class Bookmark(val position: Long = 0, val entry: Song)
@Serializable data class BookmarkList(val bookmark: List<Bookmark>? = null)
@Serializable data class BookmarksBody(val bookmarks: BookmarkList? = null)
@Serializable data class SongBody(val song: Song? = null)
@Serializable data class LyricsList(val structuredLyrics: List<StructuredLyrics>? = null)
@Serializable data class LyricsListBody(val lyricsList: LyricsList? = null)
@Serializable data class PlainLyrics(val value: String? = null)
@Serializable data class LyricsBody(val lyrics: PlainLyrics? = null)
@Serializable class EmptyBody

// Tidepool API
@Serializable data class Me(
    val id: String,
    val username: String,
    val name: String,
    val isAdmin: Boolean = false,
    /** The server's home (LAN) and away addresses; the app uses home when it answers. */
    val addresses: Addresses? = null,
    val prefs: MePrefs? = null,
)
@Serializable data class Addresses(val home: String? = null, val away: String? = null)
@Serializable data class MePrefs(
    val autoplay: Boolean? = null,
    /** How shuffle mixes songs: classic (the original iPod's) or modern. */
    val shuffleStyle: String? = null,
    val shareListening: Boolean? = null,
    /** samurai, midnight, steel, classic or system (the web's theme setting). */
    val theme: String? = null,
    /** Start Discover songs at their catchy part. */
    val skipIntro: Boolean? = null,
    val downloadOnLove: Boolean? = null,
    /** Android Auto's Add to playlist puts songs here; adding one elsewhere takes it out. */
    val carPlaylistId: String? = null,
)

// Tidepool 3.0: radio, family, Connect, EQ
@Serializable data class RadioStation(
    val id: String,
    val name: String = "",
    val homePageUrl: String? = null,
    val favicon: String? = null,
    val tags: List<String>? = null,
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
)
@Serializable data class RadioSearchResult(
    val uuid: String,
    val name: String = "",
    val streamUrl: String = "",
    val homePageUrl: String? = null,
    val favicon: String? = null,
    val tags: List<String>? = null,
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
)
@Serializable data class FamilyMember(val id: String, val name: String = "")
@Serializable data class FamilyPlaylist(
    val id: String,
    val name: String = "",
    val songCount: Int = 0,
    val createdBy: FamilyMember? = null,
    val contributors: List<FamilyMember>? = null,
)
/** Family playlist and Blend songs are Songs with who brought them alongside. */
@Serializable data class FamilyPlaylistDetail(val id: String, val name: String = "", val songs: List<kotlinx.serialization.json.JsonObject> = emptyList())
@Serializable data class BlendMix(val members: List<FamilyMember> = emptyList(), val songs: List<kotlinx.serialization.json.JsonObject> = emptyList())
@Serializable data class FamilyPeople(val sharing: Boolean = false, val others: List<FamilyMember> = emptyList())
@Serializable data class NowPlayingEntry(val member: FamilyMember, val song: Song, val minutesAgo: Int = 0, val player: String? = null)
data class FamilySong(val song: Song, val by: FamilyMember?)

fun familySongs(items: List<kotlinx.serialization.json.JsonObject>, key: String): List<FamilySong> = items.mapNotNull { o ->
    val song = runCatching { json.decodeFromJsonElement(Song.serializer(), o) }.getOrNull() ?: return@mapNotNull null
    val by = (o[key] as? kotlinx.serialization.json.JsonObject)?.let { runCatching { json.decodeFromJsonElement(FamilyMember.serializer(), it) }.getOrNull() }
    FamilySong(song, by)
}

@Serializable data class ConnectState(
    val playing: Boolean = false,
    val song: Song? = null,
    val positionMs: Double = 0.0,
    val durationMs: Double = 0.0,
    val volume: Double = 1.0,
    val index: Int = 0,
    val shuffle: Boolean = false,
    val repeat: String = "off",
    val queueVersion: Int = 0,
    val at: Double? = null,
)
@Serializable data class ConnectDevice(
    val id: String,
    val name: String = "",
    val kind: String = "web",
    val online: Boolean = false,
    val state: ConnectState? = null,
    val queueLength: Int = 0,
)
@Serializable data class ConnectCommand(
    val id: String? = null,
    val from: String? = null,
    val action: String = "",
    val positionMs: Double? = null,
    val volume: Double? = null,
    val index: Int? = null,
    val queue: List<Song>? = null,
    val autoplay: Boolean? = null,
    val shuffle: Boolean? = null,
    val repeat: String? = null,
)
@Serializable data class ConnectCommands(val commands: List<ConnectCommand> = emptyList())

@Serializable data class EqFilter(val type: String = "peak", val freq: Double = 1000.0, val gain: Double = 0.0, val q: Double = 1.0)
@Serializable data class EqProfile(val name: String = "", val source: String? = null, val preamp: Double = 0.0, val filters: List<EqFilter> = emptyList())
@Serializable data class EqSearchResult(val name: String = "", val source: String = "", val path: String = "")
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

@Serializable data class TPArtist(val id: String, val name: String, val picture: String? = null, val lib: TPLibraryStatus? = null)
@Serializable data class TPSearchResults(
    val tracks: List<TPTrack> = emptyList(),
    val albums: List<TPAlbum> = emptyList(),
    val artists: List<TPArtist> = emptyList(),
    val playlists: List<TPPlaylist> = emptyList(),
    val top: List<TPCatalogItem> = emptyList(),
)

/** The best match at the top of search results. [item] is a track, album or artist depending on [kind]. */
@Serializable data class TPCatalogItem(val kind: String, val item: kotlinx.serialization.json.JsonObject) {
    val track get() = if (kind == "track") runCatching { json.decodeFromJsonElement(TPTrack.serializer(), item) }.getOrNull() else null
    val album get() = if (kind == "album") runCatching { json.decodeFromJsonElement(TPAlbum.serializer(), item) }.getOrNull() else null
    val artist get() = if (kind == "artist") runCatching { json.decodeFromJsonElement(TPArtist.serializer(), item) }.getOrNull() else null
}

/** A Tidal playlist (editors' picks and the like). */
@Serializable data class TPPlaylist(
    val id: String,
    val title: String,
    val description: String? = null,
    val image: String? = null,
    val numberOfTracks: Int = 0,
    val creator: String? = null,
    val editorial: Boolean = false,
) {
    val byLine get() = creator?.let { "By $it" } ?: if (editorial) "By TIDAL" else "$numberOfTracks songs"
}

@Serializable data class TPMix(val id: String, val title: String, val subtitle: String? = null, val image: String? = null)
@Serializable data class TPBrowseLink(val title: String, val path: String, val image: String? = null)

/** One shelf of a Tidal browse page; [items] are decoded by [kind]. */
@Serializable data class TPBrowseSection(val id: String = "", val title: String = "", val kind: String = "", val items: List<kotlinx.serialization.json.JsonObject> = emptyList()) {
    private fun <T> decode(s: kotlinx.serialization.KSerializer<T>) = items.mapNotNull { runCatching { json.decodeFromJsonElement(s, it) }.getOrNull() }
    val albums get() = if (kind == "albums") decode(TPAlbum.serializer()) else emptyList()
    val tracks get() = if (kind == "tracks") decode(TPTrack.serializer()) else emptyList()
    val playlists get() = if (kind == "playlists") decode(TPPlaylist.serializer()) else emptyList()
    val artists get() = if (kind == "artists") decode(TPArtist.serializer()) else emptyList()
    val mixes get() = if (kind == "mixes") decode(TPMix.serializer()) else emptyList()
    val links get() = if (kind == "links") decode(TPBrowseLink.serializer()) else emptyList()
}

@Serializable data class TPBrowsePage(val path: String = "", val title: String = "", val sections: List<TPBrowseSection> = emptyList()) {
    val links get() = sections.firstOrNull { it.kind == "links" }?.links.orEmpty()
    val picks get() = sections.firstOrNull { it.kind == "playlists" }
}

@Serializable data class TPArtistDetail(
    val artist: TPArtist,
    val bio: String? = null,
    val topTracks: List<TPTrack> = emptyList(),
    val albums: List<TPAlbum> = emptyList(),
    val singles: List<TPAlbum> = emptyList(),
    val appearsOn: List<TPAlbum> = emptyList(),
    val similar: List<TPArtist> = emptyList(),
)
@Serializable data class TPPlaylistDetail(val playlist: TPPlaylist, val tracks: List<TPTrack> = emptyList())
@Serializable data class TPMixDetail(val mix: TPMix, val tracks: List<TPTrack> = emptyList())
/** What a pasted link turned out to be. */
@Serializable data class TPResolveResult(val kind: String, val id: String? = null, val query: String? = null, val url: String? = null)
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
@Serializable data class TPRail(val title: String, val seed: TPArtist? = null, val tracks: List<TPTrack> = emptyList())
@Serializable data class TPForYou(val greetingName: String = "", val finds: List<TPFindItem> = emptyList(), val newReleases: List<TPAlbum> = emptyList(), val rails: List<TPRail> = emptyList(), val warming: Boolean = false)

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
