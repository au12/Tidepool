package app.tidepool.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongBody
import app.tidepool.android.core.TPAlbum
import app.tidepool.android.core.TPAlbumDetail
import app.tidepool.android.core.TPCreateRequestResult
import app.tidepool.android.core.TPDownloadRequest
import app.tidepool.android.core.TPForYou
import app.tidepool.android.core.TPLibraryStatus
import app.tidepool.android.core.TPRequestRef
import app.tidepool.android.core.TPSearchResults
import app.tidepool.android.core.TPSignedUrl
import app.tidepool.android.core.TPTrack
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.PillStyle
import app.tidepool.android.ui.components.WebPill
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.Badge
import app.tidepool.android.ui.components.WebDetailHeader
import app.tidepool.android.ui.components.SectionTitle
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.TideDownloadButton
import app.tidepool.android.ui.components.rememberArtColor
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val ACTIVE = setOf("pending_approval", "queued", "downloading", "processing", "importing")

object DiscoverActions {
    /** The song to play for a Tidal track: the library copy when we have it, otherwise a full-length preview. */
    suspend fun song(track: TPTrack): Song? {
        val app = TidepoolApp.instance
        return try {
            val nd = track.lib?.navidromeId
            if (nd != null && track.lib?.state == "full") {
                val s = runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to nd)).song }.getOrNull()
                if (s != null) return s
            }
            if (!track.streamable) { Toasts.show("This song can't be previewed."); return null }
            val signed: TPSignedUrl = app.api.get("/api/preview/sign/${track.id}")
            Song(id = "tidal-${track.id}", title = track.fullTitle, album = track.album?.title, artist = track.artistLine,
                duration = track.duration, externalUrl = signed.url, imageRef = track.album?.cover)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Toasts.show(e.message ?: "Couldn't play that."); null
        }
    }

    /** The most songs put in one queue (the server signs at most 200 links in one go). */
    private const val LIMIT = 200

    private fun libraryId(t: TPTrack): String? = t.lib?.takeIf { it.state == "full" }?.navidromeId
    private fun canPlay(t: TPTrack) = t.streamable || libraryId(t) != null

    /** Whether [song] is the player's copy of this Tidal track. */
    fun matches(song: Song, t: TPTrack) = song.id == "tidal-${t.id}" || (libraryId(t) != null && song.id == libraryId(t))

    /**
     * Songs for a list of Tidal tracks (an album, search results, Discover picks), in order: the
     * library copy where we have it, a full-length preview for the rest. Songs that can't play are left out.
     */
    suspend fun songs(tracks: List<TPTrack>): List<Song> = coroutineScope {
        val app = TidepoolApp.instance
        val list = tracks.filter { canPlay(it) }.distinctBy { it.id }.take(LIMIT)
        // Library copies, fetched side by side.
        val library = list.mapNotNull { libraryId(it) }.distinct()
            .map { id -> async { id to runCatching { app.api.subsonic<SongBody>("getSong", mapOf("id" to id)).song }.getOrNull() } }
            .awaitAll().mapNotNull { (id, s) -> s?.let { id to it } }.toMap()
        // One request signs every preview link.
        val ids = list.filter { t -> t.streamable && libraryId(t)?.let { library[it] } == null }.map { it.id }
        val links = signed(ids)
        list.mapNotNull { t ->
            libraryId(t)?.let { library[it] } ?: links[t.id]?.let { url ->
                Song(id = "tidal-${t.id}", title = t.fullTitle, album = t.album?.title, artist = t.artistLine,
                    duration = t.duration, externalUrl = url, imageRef = t.album?.cover)
            }
        }
    }

    @Serializable private data class SignedUrls(val urls: Map<String, String> = emptyMap())

    private suspend fun signed(ids: List<String>): Map<String, String> = coroutineScope {
        if (ids.isEmpty()) return@coroutineScope emptyMap()
        val app = TidepoolApp.instance
        runCatching { app.api.get<SignedUrls>("/api/preview/sign", mapOf("ids" to ids.joinToString(","))).urls }.getOrNull()
            // A server from before 3.5.1: sign them one by one.
            ?: ids.map { id -> async { id to runCatching { app.api.get<TPSignedUrl>("/api/preview/sign/$id").url }.getOrNull() } }
                .awaitAll().mapNotNull { (id, u) -> u?.let { id to it } }.toMap()
    }

    /**
     * Plays [track] from the library when we have it, otherwise a full-length preview, with the rest
     * of [queue] (an album, search results) after it, so the next song starts when one ends (gapless)
     * and Back restarts the song. [catchy] starts at the good part when that setting is on.
     */
    fun play(track: TPTrack, queue: List<TPTrack> = emptyList(), catchy: Boolean = false) {
        val app = TidepoolApp.instance
        app.scope.launch {
            if (!canPlay(track)) { Toasts.show("This song can't be previewed."); return@launch }
            var list = if (queue.any { it.id == track.id }) queue else listOf(track) + queue
            // Keep the queue around the tapped song when the list is longer than one queue can hold.
            if (list.size > LIMIT) {
                val i = list.indexOfFirst { it.id == track.id }
                val from = (i - LIMIT / 4).coerceIn(0, list.size - LIMIT)
                list = list.subList(from, from + LIMIT)
            }
            val songs = songs(list)
            val start = songs.indexOfFirst { matches(it, track) }
            if (start < 0) { Toasts.show("This song can't be played right now."); return@launch }
            val skip = catchy && (app.prefs.me.value?.prefs?.skipIntro ?: true)
            val at = if (skip) goodPart(track.duration) else 0
            val context = if (songs[start].id.startsWith("tidal-")) "Discover preview" else "Discover"
            PlayerConnection.play(songs, startAt = start, context = context, force = at > 0, startMs = at * 1000L)
        }
    }

    /** Where "the catchy part" starts, the same rule as the web: about a third in, between 20 s and a minute. */
    fun goodPart(duration: Int): Int = if (duration < 90) 0 else (duration * 0.3).toInt().coerceIn(20, 60)

    suspend fun get(kind: String, id: String, source: String = "manual"): TPDownloadRequest? = try {
        val r: TPCreateRequestResult = TidepoolApp.instance.api.post("/api/requests", buildJsonObject { put("kind", kind); put("id", id); put("source", source) }.toString())
        Toasts.show(if (r.deduped) "Already on its way" else if (r.request.status == "pending_approval") "Sent for approval" else "Getting it for you")
        r.request
    } catch (e: Exception) {
        Toasts.show(e.message ?: "Couldn't request that."); null
    }
}

@Composable
fun GetButton(kind: String, id: String, lib: TPLibraryStatus?, req: TPRequestRef?) {
    var local by remember(id) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val status = local ?: req?.status
    when {
        lib?.state == "full" || status == "available" -> Box(Modifier.size(34.dp).clip(CircleShape).background(Pool.glass.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.Check, "In library", tint = Pool.glass, modifier = Modifier.size(18.dp))
        }
        status in ACTIVE -> TideDownloadButton(if (status == "pending_approval") 0.1f else 0.5f, 34.dp) {}
        else -> Box(
            Modifier.height(32.dp).clip(CircleShape).background(Pool.glass).clickable { scope.launch { DiscoverActions.get(kind, id)?.let { local = it.status } } }.padding(horizontal = 14.dp),
            contentAlignment = Alignment.Center,
        ) { Text("Get", color = Pool.glassInk, fontWeight = FontWeight.Bold, fontSize = 14.sp) }
    }
}

@Composable
fun TPTrackRow(track: TPTrack, reason: String? = null, queue: List<TPTrack> = emptyList()) {
    val current by PlayerConnection.current.collectAsState()
    val isCurrent = current?.id == "tidal-${track.id}" || (track.lib?.navidromeId != null && current?.id == track.lib?.navidromeId)
    Row(Modifier.fillMaxWidth().clickable { DiscoverActions.play(track, queue) }.padding(horizontal = 20.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
        Artwork(track.album?.cover?.let { ArtRef.Tidepool(it) }, 52.dp, shape = RoundedCornerShape(8.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(track.fullTitle, color = if (isCurrent) Pool.glass else Pool.ink, fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (track.explicit) Badge("E", Pool.ink3)
                Text(track.artistLine, color = Pool.ink2, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (!reason.isNullOrBlank()) Text(reason, color = Pool.coral.copy(alpha = 0.9f), fontSize = 12.sp, maxLines = 1)
        }
        Spacer(Modifier.width(8.dp))
        GetButton("track", track.id, track.lib, track.req)
    }
}

@Composable
fun TPAlbumCard(album: TPAlbum) {
    Column(Modifier.width(150.dp).clickable { Nav.go("discoverAlbum/${album.id}") }) {
        Box {
            Artwork(album.cover?.let { ArtRef.Tidepool(it) }, 150.dp, shape = RoundedCornerShape(12.dp))
            if (album.lib?.state == "full") Icon(Icons.Rounded.Check, null, tint = Pool.glass, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp))
        }
        Spacer(Modifier.height(6.dp))
        Text(album.title, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(album.artistLine, color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun DiscoverBrowseScreen() {
    val app = TidepoolApp.instance
    val connected by app.network.connected.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    val home = rememberLoad(Unit) {
        val fy: TPForYou = app.api.get("/api/foryou")
        val active: List<TPDownloadRequest> = runCatching { app.api.get<List<TPDownloadRequest>>("/api/requests", mapOf("status" to ACTIVE.joinToString(","))) }.getOrDefault(emptyList())
        fy to active
    }
    var results by remember { mutableStateOf<TPSearchResults?>(null) }
    var searching by remember { mutableStateOf(false) }
    var searchError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(query) {
        val q = query.trim()
        if (q.isEmpty()) { results = null; return@LaunchedEffect }
        delay(350)
        searching = true
        try { results = app.api.get("/api/search", mapOf("q" to q)); searchError = null }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { searchError = e.message }
        searching = false
    }

    PoolBackground(tint = Pool.coral, strength = 0.16f) {
      Column {
        TopBar("Fresh finds")
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            item {
                Column(Modifier.padding(horizontal = 20.dp, vertical = 4.dp)) {
                    OutlinedTextField(
                        query, { query = it }, placeholder = { Text("Search all of Tidal", color = Pool.ink3) },
                        leadingIcon = { Icon(Icons.Rounded.Search, null, tint = Pool.ink3) },
                        trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Rounded.Close, "Clear", tint = Pool.ink3) } },
                        singleLine = true, shape = RoundedCornerShape(14.dp),
                        colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pool.coral, unfocusedBorderColor = Pool.line, focusedContainerColor = Pool.surface, unfocusedContainerColor = Pool.surface, cursorColor = Pool.coral),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            if (!connected) {
                item { StateBox(empty = "Discover needs a connection.") }
            } else if (query.isNotBlank()) {
                val r = results
                when {
                    r == null && searching -> item { StateBox(loading = true) }
                    r == null && searchError != null -> item { StateBox(error = searchError) }
                    r != null -> {
                        if (r.tracks.isEmpty() && r.albums.isEmpty()) item { StateBox(empty = "Nothing found on Tidal for “$query”.") }
                        if (r.albums.isNotEmpty()) {
                            item { SectionTitle("Albums") }
                            item { LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) { items(r.albums, key = { it.id }) { TPAlbumCard(it) } } }
                        }
                        if (r.tracks.isNotEmpty()) {
                            item { SectionTitle("Songs") }
                            items(r.tracks, key = { "s-${it.id}" }) { TPTrackRow(it, queue = r.tracks) }
                        }
                    }
                }
            } else {
                val v = home.value
                if (v == null) item { StateBox(loading = home.loading, error = home.error, retry = home.reload) }
                else {
                    val (fy, active) = v
                    if (active.isNotEmpty()) item {
                        Row(
                            Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Pool.surface.copy(alpha = 0.75f)).clickable { Nav.go("requests") }.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            TideDownloadButton(0.5f, 36.dp) {}
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text("On its way", color = Pool.ink, fontWeight = FontWeight.SemiBold)
                                Text("${active.size} request${if (active.size == 1) "" else "s"} heading to your library", color = Pool.ink2, fontSize = 13.sp)
                            }
                            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = Pool.ink3)
                        }
                    }
                    item {
                        Column(Modifier.padding(horizontal = 20.dp)) {
                            Text("TODAY", color = Pool.coral, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, letterSpacing = 1.sp)
                            Text("Fresh finds for ${fy.greetingName}", style = MaterialTheme.typography.headlineMedium, color = Pool.ink)
                            Text("Tap to hear a song. Get it to add it to your library.", color = Pool.ink2, fontSize = 14.sp)
                        }
                    }
                    if (fy.warming && fy.finds.isEmpty()) item { StateBox(empty = "Tidepool is still learning your taste. Check back after a bit of listening.") }
                    items(fy.finds, key = { "f-${it.track.id}" }) { TPTrackRow(it.track, it.reason.text, queue = fy.finds.map { f -> f.track }) }
                    if (fy.newReleases.isNotEmpty()) {
                        item { SectionTitle("New from your artists") }
                        item { LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) { items(fy.newReleases, key = { it.id }) { TPAlbumCard(it) } } }
                    }
                }
            }
        }
      }
    }
}

@Composable
fun DiscoverAlbumScreen(albumId: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(albumId) { app.api.get<TPAlbumDetail>("/api/album/$albumId") }
    val d = data.value
    val art = d?.album?.cover?.let { ArtRef.Tidepool(it) }
    val tint = rememberArtColor(art)
    var status by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    PoolBackground(tint = tint, strength = 0.7f) {
        Column {
            TopBar {
                val lib = d?.album?.lib
                AlbumSourceSwitch(onLibrary = false, libraryId = lib?.takeIf { it.state != "none" }?.navidromeId, tidalId = albumId)
            }
            LazyColumn(contentPadding = PaddingValues(bottom = 30.dp)) {
                if (d == null) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
                else {
                    item {
                        WebDetailHeader(art, tidalKind(d.album.type), d.album.title, d.album.artistLine,
                            meta = listOfNotNull(d.album.releaseDate?.take(4), "${d.album.numberOfTracks} songs").joinToString(" · "),
                            chips = listOfNotNull(d.album.quality?.uppercase())) {
                            val nd = d.album.lib?.navidromeId
                            val s = status ?: d.album.req?.status
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            d.tracks.firstOrNull { it.streamable || it.lib?.state == "full" }?.let { first ->
                                WebPill("Play", Icons.Rounded.PlayArrow, PillStyle.Lume, height = 46.dp) { DiscoverActions.play(first, d.tracks) }
                            }
                            Box(
                                Modifier.height(46.dp).clip(CircleShape).background(Pool.glass).clickable(enabled = s == null) {
                                    if (nd != null && d.album.lib?.state == "full") Nav.go("album/$nd")
                                    else scope.launch { DiscoverActions.get("album", d.album.id)?.let { status = it.status } }
                                }.padding(horizontal = 22.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    when {
                                        nd != null && d.album.lib?.state == "full" -> "Open in library"
                                        s != null -> "On its way"
                                        d.album.lib?.state == "partial" -> "Get the rest"
                                        else -> "Get album"
                                    },
                                    color = Pool.glassInk, fontWeight = FontWeight.Bold,
                                )
                            }
                            }
                            Spacer(Modifier.height(10.dp))
                        }
                    }
                    items(d.tracks, key = { it.id }) { TPTrackRow(it, queue = d.tracks) }
                }
            }
        }
    }
}

@Composable
fun RequestsScreen() {
    val app = TidepoolApp.instance
    var items by remember { mutableStateOf<List<TPDownloadRequest>?>(null) }
    LaunchedEffect(Unit) {
        while (isActive) {
            items = runCatching { app.api.get<List<TPDownloadRequest>>("/api/requests", mapOf("limit" to "50")) }.getOrNull() ?: items
            delay(5000)
        }
    }
    PoolBackground(tint = Pool.glass, strength = 0.12f) {
        Column {
            TopBar("Requests")
            LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                items(items.orEmpty(), key = { it.id }) { r ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Artwork(r.image?.let { ArtRef.Tidepool(it) }, 48.dp, shape = RoundedCornerShape(8.dp))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(r.title, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(statusText(r), color = if (r.status == "failed") Pool.coral else Pool.ink2, fontSize = 12.sp, maxLines = 1)
                            val p = r.progress
                            if (p != null && p.total > 0 && r.status == "downloading") LinearProgressIndicator(progress = { p.current.toFloat() / p.total }, color = Pool.glass, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
                        }
                    }
                }
                if (items.isNullOrEmpty()) item { StateBox(loading = items == null, empty = "Nothing requested yet.") }
            }
        }
    }
}

private fun statusText(r: TPDownloadRequest) = when (r.status) {
    "pending_approval" -> "Waiting for approval"
    "queued" -> "In line"
    "downloading" -> "Downloading"
    "processing", "importing" -> "Adding to your library"
    "available" -> "In your library"
    "failed" -> r.error ?: "Didn't work"
    "denied" -> "Not approved"
    "canceled" -> "Canceled"
    else -> r.status
}

/** "Album", "EP" or "Single", from Tidal's album type. */
fun tidalKind(type: String): String = when (type.uppercase()) {
    "EP" -> "EP"
    "SINGLE" -> "Single"
    else -> "Album"
}
