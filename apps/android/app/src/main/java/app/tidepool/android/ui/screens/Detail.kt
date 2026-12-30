package app.tidepool.android.ui.screens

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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items as lazyItems
import app.tidepool.android.core.TPArtist
import app.tidepool.android.ui.components.Shelf
import kotlinx.serialization.Serializable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Shuffle
import app.tidepool.android.ui.components.SelectionBar
import app.tidepool.android.ui.components.rememberSelection
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Favorites
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.core.Toasts
import app.tidepool.android.downloads.DownloadRecord
import app.tidepool.android.downloads.DownloadedCollection
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.AlbumCard
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.Badge
import app.tidepool.android.ui.components.CircleIcon
import app.tidepool.android.ui.components.SongRow
import app.tidepool.android.ui.components.BigPlayButton
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.TideDownloadButton
import app.tidepool.android.ui.components.formatLong
import app.tidepool.android.ui.components.navArt
import app.tidepool.android.ui.components.rememberArtColor
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import app.tidepool.android.core.Album
import app.tidepool.android.core.Playlists
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.tidepool.android.ui.components.Selection
import app.tidepool.android.ui.components.WebDetailHeader
import app.tidepool.android.ui.components.WebPill
import app.tidepool.android.ui.components.PillStyle
import app.tidepool.android.ui.components.RoundAction
import app.tidepool.android.ui.components.PlaylistSheet
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.automirrored.rounded.PlaylistPlay
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.QueueMusic

@Composable
fun DetailHeader(art: ArtRef?, title: String, subtitle: String? = null, onSubtitle: (() -> Unit)? = null, meta: String? = null, badge: String? = null, shape: Shape = RoundedCornerShape(18.dp), actions: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Artwork(art, 250.dp, shape = shape)
        Spacer(Modifier.height(6.dp))
        Text(title, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Pool.ink, textAlign = TextAlign.Center, maxLines = 3, modifier = Modifier.padding(horizontal = 24.dp))
        subtitle?.let {
            Text(it, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, color = if (onSubtitle != null) Pool.glass else Pool.ink2,
                modifier = if (onSubtitle != null) Modifier.clickable(onClick = onSubtitle) else Modifier)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            meta?.let { Text(it, color = Pool.ink3, fontSize = 13.sp) }
            badge?.let { Badge(it) }
        }
        actions()
        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun isOffline(): Boolean {
    val app = TidepoolApp.instance
    val c by app.network.connected.collectAsState()
    val o by app.prefs.offlineOnly.collectAsState()
    return !c || o
}

@Composable
fun AlbumScreen(albumId: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(albumId) { app.library.album(albumId) }
    val records by app.downloads.records.collectAsState()
    val progress by app.downloads.progress.collectAsState()
    val favs by app.favorites.ids.collectAsState()
    val current by PlayerConnection.current.collectAsState()
    val playing by PlayerConnection.isPlaying.collectAsState()
    val context by PlayerConnection.context.collectAsState()
    val offline = isOffline()
    val album = data.value
    val fallback = records.values.filter { it.state == DownloadRecord.State.DONE && it.song.albumId == albumId }.map { it.song }
        .sortedWith(compareBy({ it.discNumber ?: 1 }, { it.track ?: 0 }))
    val all = album?.song ?: fallback
    val songs = if (offline) all.filter { records[it.id]?.state == DownloadRecord.State.DONE } else all
    val art = navArt(album?.coverArt ?: songs.firstOrNull()?.coverArt)
    val tint = rememberArtColor(art)
    val name = album?.name ?: songs.firstOrNull()?.album ?: ""
    val isThis = playing && current?.albumId == albumId && context == name
    val group = app.downloads.groupProgress(album?.song.orEmpty(), records, progress)
    val discs = songs.mapNotNull { it.discNumber }.toSet()
    val sel = rememberSelection()
    val tidal = rememberLoad(albumId to offline) { if (offline) null else runCatching { Playlists.tidalAlbum(albumId) }.getOrNull() }

    PoolBackground(tint = tint, strength = 0.7f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar {
                AlbumSourceSwitch(onLibrary = true, libraryId = albumId, tidalId = tidal.value?.tidalId)
            }
            LazyColumn(contentPadding = PaddingValues(bottom = if (sel.on) 150.dp else 30.dp)) {
                item {
                    WebDetailHeader(
                        art, albumKind(album), name, album?.artist ?: songs.firstOrNull()?.artist,
                        onSubtitle = album?.artistId?.let { id -> { Nav.go("artist/$id") } },
                        meta = listOfNotNull(album?.year?.takeIf { it > 0 }?.toString(), "${album?.songCount ?: songs.size} songs", album?.duration?.let { formatLong(it) }).joinToString(" · "),
                        chips = listOfNotNull(songs.firstOrNull()?.qualityLabel, album?.genre?.takeIf { it.isNotBlank() }),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            WebPill(if (isThis) "Pause" else "Play", if (isThis) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, PillStyle.Lume) {
                                if (isThis) PlayerConnection.toggle() else PlayerConnection.play(songs, context = name)
                            }
                            WebPill("Shuffle", Icons.Rounded.Shuffle) { PlayerConnection.play(songs, shuffle = true, context = name) }
                            if (album != null && !offline) WebPill("Mix", Icons.Rounded.AutoAwesome) { PlayerConnection.playMix(albumId, name) }
                        }
                        Spacer(Modifier.height(14.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            val fav = albumId in favs
                            RoundAction(if (fav) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, if (fav) "Remove from Favorites" else "Favorite", if (fav) Pool.coral else Pool.ink) { app.favorites.toggle(albumId, Favorites.Kind.ALBUM) }
                            RoundAction(Icons.AutoMirrored.Rounded.PlaylistPlay, "Play next") { PlayerConnection.playNext(songs) }
                            RoundAction(Icons.AutoMirrored.Rounded.QueueMusic, "Add to queue") { PlayerConnection.append(songs, announce = true) }
                            RoundAction(Icons.AutoMirrored.Rounded.PlaylistAdd, "Add to a playlist") { PlaylistSheet.open(songs) }
                            TideDownloadButton(group, 44.dp) {
                                val s = album?.song ?: return@TideDownloadButton
                                if (group == 1f) { app.downloads.removeAlbum(albumId); Toasts.show("Removed download") }
                                else app.downloads.download(s, DownloadedCollection(albumId, "album", album.name, album.artist, album.coverArt, s.map { it.id }))
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                }
                val t = tidal.value
                val have = album?.songCount ?: songs.size
                if (t?.tidalId != null && album != null && t.total > have) item {
                    Text("You have $have of ${t.total} songs. Switch to Full album to get the rest.", color = Pool.ink2, fontSize = 13.sp, textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp))
                }
                itemsIndexed(songs, key = { _, s -> s.id }) { i, s ->
                    if (discs.size > 1 && (i == 0 || songs[i - 1].discNumber != s.discNumber)) {
                        Text("Disc ${s.discNumber ?: 1}", color = Pool.ink3, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp))
                    }
                    SongRow(s, showArt = false, number = s.track ?: (i + 1), selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }) {
                        if (sel.on) sel.toggle(i) else PlayerConnection.play(songs, i, context = name)
                    }
                }
                if (album == null && songs.isEmpty()) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, songs) }
      }
    }
}

/** "Album", "EP", "Single", "Live album" or "Compilation", from the release type. */
fun albumKind(album: Album?): String {
    val t = album?.releaseTypes.orEmpty().map { it.lowercase() }
    return when {
        "compilation" in t -> "Compilation"
        "live" in t -> "Live album"
        "soundtrack" in t -> "Soundtrack"
        "ep" in t -> "EP"
        "single" in t -> "Single"
        else -> "Album"
    }
}

@Composable
fun PlaylistScreen(playlistId: String, song: String? = null) {
    val app = TidepoolApp.instance
    val data = rememberLoad(playlistId) { app.library.playlist(playlistId) }
    val records by app.downloads.records.collectAsState()
    val progress by app.downloads.progress.collectAsState()
    val collections by app.downloads.collections.collectAsState()
    val playing by PlayerConnection.isPlaying.collectAsState()
    val context by PlayerConnection.context.collectAsState()
    val offline = isOffline()
    val p = data.value
    val all = p?.entry.orEmpty()
    // Rows taken out go at once; the server follows. By their place in the whole playlist.
    var gone by remember(p) { mutableStateOf(emptySet<Int>()) }
    val places = all.indices.filter { it !in gone && (!offline || records[all[it].id]?.state == DownloadRecord.State.DONE) }
    val songs = places.map { all[it] }
    val art = navArt(p?.coverArt)
    val tint = rememberArtColor(art)
    val isThis = playing && context == p?.name
    val group = app.downloads.groupProgress(all, records, progress)
    val sel = rememberSelection()
    val me by app.prefs.me.collectAsState()
    val editable = p?.editableBy(me?.username) == true
    val songLists by SongPlaylists.lists.collectAsState()
    val removable = editable || songLists?.any { it.id == playlistId && it.removable } == true
    val scope = rememberCoroutineScope()
    var removing by remember { mutableStateOf(0) }
    // A playlist changed (a song removed from here or anywhere else in the app): load again.
    ReloadOnPlaylistChange { if (removing == 0) data.reload() }
    fun remove(rows: List<Int>) {
        val from = p ?: return
        val out = rows.mapNotNull { places.getOrNull(it) }
        gone = gone + out
        removing++
        app.scope.launch {
            val done = SongPlaylists.removeAt(from.id, from.name, out.map { it to all[it].id })
            if (!done) gone = gone - out.toSet()
            if (--removing == 0) data.reload()
        }
    }
    val list = rememberLazyListState()
    val before = 2 + if (p?.comment.isNullOrBlank()) 0 else 1
    val lit = rememberFoundRow(list, song, songs, before)
    // Coming back from Edit playlist shows the changes.
    var firstResume by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) {
        if (firstResume) firstResume = false else data.reload()
        onPauseOrDispose {}
    }

    PoolBackground(tint = tint, strength = 0.7f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar {
                if (editable && p != null) PlaylistMenu(p) { data.reload() }
            }
            LazyColumn(state = list, contentPadding = PaddingValues(bottom = if (sel.on) 150.dp else 30.dp)) {
                item {
                    val meta = p?.let { pl -> listOfNotNull(pl.owner?.takeIf { !it.equals(me?.username, ignoreCase = true) }?.let { "By $it" }, "${(pl.songCount ?: all.size) - gone.size} songs", pl.duration?.let { formatLong(it) }).joinToString(" · ") }
                    WebDetailHeader(art, if (p?.isSmart == true) "Smart playlist" else "Playlist", p?.name ?: "", meta = meta,
                        lockChip = if (p?.public == false) "Private" else null) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            WebPill(if (isThis) "Pause" else "Play", if (isThis) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, PillStyle.Lume) {
                                if (isThis) PlayerConnection.toggle() else PlayerConnection.play(songs, context = p?.name)
                            }
                            WebPill("Shuffle", Icons.Rounded.Shuffle) { PlayerConnection.play(songs, shuffle = true, context = p?.name) }
                            TideDownloadButton(group, 44.dp) {
                                val pl = p ?: return@TideDownloadButton
                                if (group == 1f && collections.containsKey(pl.id)) { app.downloads.removeCollection(pl.id); Toasts.show("Removed download") }
                                else app.downloads.download(all, DownloadedCollection(pl.id, "playlist", pl.name, pl.owner, pl.coverArt, all.map { it.id }))
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                }
                p?.comment?.takeIf { it.isNotBlank() }?.let { c -> item { Text(c, color = Pool.ink2, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp)) } }
                if (p != null) item { PlaylistNotes(p, editable) { data.reload() } }
                itemsIndexed(songs) { i, s ->
                    SongRow(s, selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }, removeHere = if (removable) ({ remove(listOf(i)) }) else null, lit = lit == i) {
                        if (sel.on) sel.toggle(i) else PlayerConnection.play(songs, i, context = p?.name)
                    }
                }
                if (p == null) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, songs, if (removable) ::remove else null) }
      }
    }
}

@Composable
fun ArtistScreen(artistId: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(artistId) { app.library.artist(artistId) }
    val a = data.value
    val top = rememberLoad(a?.name) { a?.name?.let { runCatching { app.library.topSongs(it) }.getOrDefault(emptyList()) } ?: emptyList() }
    val fans = rememberLoad(a?.name) { a?.name?.takeIf { !app.offline }?.let { n -> runCatching { app.api.get<FansBody>("/api/library/fans-also-like", mapOf("name" to n)).similar }.getOrDefault(emptyList()) } ?: emptyList() }
    val favs by app.favorites.ids.collectAsState()
    val art = navArt(a?.coverArt)
    val tint = rememberArtColor(art)
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val sel = rememberSelection()
    val topSongs = top.value.orEmpty().take(10)

    fun playAll(shuffle: Boolean) {
        val albums = a?.album ?: return
        scope.launch {
            val songs = mutableListOf<Song>()
            for (al in albums.sortedBy { it.year ?: 0 }) songs += runCatching { app.library.album(al.id).song.orEmpty() }.getOrDefault(emptyList())
            PlayerConnection.play(songs, shuffle = shuffle, context = a.name)
        }
    }

    PoolBackground(tint = tint, strength = 0.7f) {
      Box(Modifier.fillMaxSize()) {
        Column {
            TopBar()
            LazyVerticalGrid(GridCells.Adaptive(150.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = if (sel.on) 150.dp else 30.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    WebDetailHeader(art, "Artist", a?.name ?: "", meta = a?.albumCount?.let { "$it album${if (it == 1) "" else "s"}" }, round = true) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            WebPill("Play", Icons.Rounded.PlayArrow, PillStyle.Lume) { playAll(false) }
                            WebPill("Shuffle", Icons.Rounded.Shuffle) { playAll(true) }
                            WebPill("Mix", Icons.Rounded.AutoAwesome) { PlayerConnection.playMix(artistId, a?.name ?: "Artist") }
                        }
                        Spacer(Modifier.height(14.dp))
                        val fav = artistId in favs
                        RoundAction(if (fav) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, if (fav) "Remove from Favorites" else "Favorite", if (fav) Pool.coral else Pool.ink) { app.favorites.toggle(artistId, Favorites.Kind.ARTIST) }
                        Spacer(Modifier.height(10.dp))
                    }
                }
                val t = top.value.orEmpty()
                if (t.isNotEmpty()) {
                    item(span = { GridItemSpan(maxLineSpan) }) { Text("Top songs", style = MaterialTheme.typography.titleLarge, color = Pool.ink, modifier = Modifier.padding(horizontal = 20.dp)) }
                    t.take(10).forEachIndexed { i, s ->
                        item(span = { GridItemSpan(maxLineSpan) }, key = "t-${s.id}") {
                            SongRow(s, selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }) {
                                if (sel.on) sel.toggle(i) else PlayerConnection.play(t, i, context = a?.name)
                            }
                        }
                    }
                }
                // Albums, EPs, singles, live and compilations under their own headings.
                releaseGroups(a?.album.orEmpty(), artistId).forEach { (title, albums) ->
                    item(span = { GridItemSpan(maxLineSpan) }, key = "h-$title") { Text(title, style = MaterialTheme.typography.titleLarge, color = Pool.ink, modifier = Modifier.padding(horizontal = 20.dp)) }
                    items(albums, key = { it.id }) { Box(Modifier.padding(horizontal = 10.dp)) { AlbumCard(it, width = null) } }
                }
                // Tidal's similar artists (Navidrome 0.65 no longer has Last.fm's by default).
                val similar = fans.value.orEmpty()
                if (similar.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }, key = "fans") {
                    Shelf("Fans also like") { lazyItems(similar, key = { it.id }) { TPArtistTile(it) } }
                }
                if (a == null) item(span = { GridItemSpan(maxLineSpan) }) { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, topSongs) }
      }
    }
}


@Serializable private data class FansBody(val similar: List<TPArtist> = emptyList())

/** Groups an artist's releases by OpenSubsonic release type; untagged counts as an album. */
fun releaseGroups(albums: List<Album>, artistId: String): List<Pair<String, List<Album>>> {
    val order = listOf("album" to "Albums", "ep" to "EPs", "single" to "Singles", "live" to "Live", "compilation" to "Compilations", "soundtrack" to "Soundtracks", "other" to "Other releases", "appears" to "Appears on")
    val buckets = albums.groupBy { a ->
        val t = a.releaseTypes.orEmpty().map { it.lowercase() }
        when {
            a.artistId != null && a.artistId != artistId && a.artists?.any { it.id == artistId } != true -> "appears"
            "compilation" in t -> "compilation"
            "live" in t -> "live"
            "soundtrack" in t -> "soundtrack"
            "ep" in t -> "ep"
            "single" in t -> "single"
            t.isEmpty() || "album" in t -> "album"
            else -> "other"
        }
    }
    val groups = order.mapNotNull { (k, title) -> buckets[k]?.let { title to it.sortedByDescending { a -> a.year ?: 0 } } }
    return if (groups.size == 1) listOf("Albums" to groups[0].second) else groups
}
