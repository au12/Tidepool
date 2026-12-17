package app.tidepool.android.ui.screens

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Album
import app.tidepool.android.core.Playlist
import app.tidepool.android.core.Starred
import app.tidepool.android.core.TPCatalogItem
import app.tidepool.android.core.TPBrowsePage
import app.tidepool.android.core.TPFindItem
import app.tidepool.android.core.TPForYou
import app.tidepool.android.core.TPResolveResult
import app.tidepool.android.core.TPSearchResults
import app.tidepool.android.core.TPAlbumDetail
import app.tidepool.android.core.TPTrack
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.AlbumCard
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.ArtistCircle
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.GenreGrid
import app.tidepool.android.ui.components.OfflineBanner
import app.tidepool.android.ui.components.PageTitle
import app.tidepool.android.ui.components.PillStyle
import app.tidepool.android.ui.components.SelectionBar
import app.tidepool.android.ui.components.Shelf
import app.tidepool.android.ui.components.ShelfHeader
import app.tidepool.android.ui.components.SongRow
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.TidepoolBar
import app.tidepool.android.ui.components.WebPill
import app.tidepool.android.ui.components.dial
import app.tidepool.android.ui.components.navArt
import app.tidepool.android.ui.components.rememberSelection
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private class HomeData(
    val recent: List<Album>, val newest: List<Album>, val frequent: List<Album>, val starred: List<Album>,
    val random: List<Album>, val playlists: List<Playlist>, val finds: List<TPFindItem>,
)

/** Home, laid out like the web's: a greeting, "Jump back in", then shelves (reorder and hide them in Settings → Home). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen() {
    val app = TidepoolApp.instance
    val me by app.prefs.me.collectAsState()
    val connected by app.network.connected.collectAsState()
    val offlineOnly by app.prefs.offlineOnly.collectAsState()
    val offline = !connected || offlineOnly
    val records by app.downloads.records.collectAsState()
    val data = rememberLoad(offline) {
        coroutineScope {
            val r = async { app.library.albums("recent", 18) }
            val n = async { app.library.albums("newest", 18) }
            val f = async { runCatching { app.library.albums("frequent", 18) }.getOrDefault(emptyList()) }
            val st = async { runCatching { app.library.albums("starred", 18) }.getOrDefault(emptyList()) }
            val x = async { runCatching { app.library.albums("random", 18) }.getOrDefault(emptyList()) }
            val p = async { runCatching { app.library.playlists() }.getOrDefault(emptyList()) }
            val fy = async { if (offline) emptyList() else runCatching { app.api.get<TPForYou>("/api/foryou").finds }.getOrDefault(emptyList()) }
            HomeData(r.await(), n.await(), f.await(), st.await(), x.await(), p.await(), fy.await())
        }
    }
    val downloadedAlbums = remember(records) { app.downloads.albums() }
    val homeOrder by app.prefs.homeSections.collectAsState()
    val d = data.value
    val lead = d?.recent?.firstOrNull() ?: d?.newest?.firstOrNull()

    PoolBackground(tint = Pool.glass, strength = 0.14f) {
        PullToRefreshBox(isRefreshing = data.loading && d != null, onRefresh = data.reload, modifier = Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
                item { TidepoolBar() }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                        Text(webGreeting(me?.name), color = Pool.ink, fontSize = 34.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 38.sp, modifier = Modifier.padding(horizontal = 16.dp))
                        OfflineBanner()
                        when {
                            lead != null -> JumpBackIn(lead, fresh = d?.recent.isNullOrEmpty())
                            d == null && data.loading -> Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp).height(230.dp).clip(RoundedCornerShape(28.dp)).background(Pool.surface.copy(alpha = 0.6f)))
                            d == null && data.error != null && !offline -> StateBox(error = data.error, retry = data.reload)
                            !offline -> StateBox(empty = "Your library is empty. Once Navidrome has scanned some music, it shows up here.")
                        }
                    }
                }
                if (offline) {
                    if (downloadedAlbums.isNotEmpty()) item { DownloadedShelf(downloadedAlbums) }
                } else if (d != null) {
                    for (sec in HomeSections.visible(homeOrder)) when (sec) {
                        "newest", "recent", "frequent", "starred", "random" -> {
                            val list = when (sec) { "newest" -> d.newest; "recent" -> d.recent; "frequent" -> d.frequent; "starred" -> d.starred; else -> d.random }
                            if (list.isNotEmpty()) item(key = sec) {
                                Shelf(HomeSections.title(sec), onAction = { Nav.albumList(sec, HomeSections.title(sec)) }) { items(list, key = { it.id }) { AlbumCard(it) } }
                            }
                        }
                        "playlists" -> if (d.playlists.isNotEmpty()) item(key = sec) {
                            Shelf("Your playlists", onAction = { Nav.go("playlists") }) { items(d.playlists.take(18), key = { it.id }) { PlaylistCard(it) } }
                        }
                        "finds" -> if (d.finds.isNotEmpty()) item(key = sec) {
                            Shelf("Today’s finds", onAction = { Nav.go("discover") }) { items(d.finds.take(12), key = { it.track.id }) { TPSongTile(it.track, queue = d.finds.map { f -> f.track }) } }
                        }
                        "downloaded" -> if (downloadedAlbums.isNotEmpty()) item(key = sec) { DownloadedShelf(downloadedAlbums) }
                    }
                    if (lead != null) item {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 12.dp).dial().clickable { Nav.go("deck") }.padding(20.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Rounded.Layers, null, tint = Color.White, modifier = Modifier.size(32.dp))
                            Spacer(Modifier.width(16.dp))
                            Column {
                                Text("Find something new", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                                Text("Swipe through songs picked from what you play, and get the ones you like.", color = Color.White.copy(alpha = 0.8f), fontSize = 14.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** "Jump back in": the last album you played, on the hero gradient, with Play and Shuffle my library. */
@Composable
private fun JumpBackIn(album: Album, fresh: Boolean) {
    val app = TidepoolApp.instance
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).dial().padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Box(Modifier.clip(RoundedCornerShape(14.dp)).clickable { Nav.go("album/${album.id}") }) {
            Artwork(navArt(album.coverArt), 144.dp, shape = RoundedCornerShape(14.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(if (fresh) "NEW IN YOUR LIBRARY" else "JUMP BACK IN", color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
            Text(album.name, color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 33.sp, maxLines = 2, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable { Nav.go("album/${album.id}") })
            Text(listOfNotNull(album.artist, album.year?.toString()).joinToString(" · "), color = Color.White.copy(alpha = 0.85f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            WebPill("Play", Icons.Rounded.PlayArrow, PillStyle.Lume) {
                scope.launch {
                    runCatching { app.library.album(album.id).song.orEmpty() }
                        .onSuccess { PlayerConnection.play(it, context = album.name) }
                        .onFailure { Toasts.show(it.message ?: "Couldn't play that.") }
                }
            }
            WebPill("Shuffle my library", Icons.Rounded.Shuffle, PillStyle.OnHero) { PlayerConnection.shuffleAll() }
        }
    }
}

@Composable
fun PlaylistCard(p: Playlist) {
    Column(Modifier.width(150.dp).clickable { Nav.go("playlist/${p.id}") }) {
        Artwork(navArt(p.coverArt), 150.dp, shape = RoundedCornerShape(12.dp))
        Spacer(Modifier.height(6.dp))
        Text(p.name, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(listOfNotNull(p.songCount?.let { "$it songs" }, p.owner).joinToString(" · "), color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun DownloadedShelf(albums: List<app.tidepool.android.downloads.DownloadedCollection>) {
    Shelf("Downloaded", onAction = { Nav.go("downloads") }) {
        items(albums.take(20), key = { it.id }) { c -> AlbumCard(Album(id = c.id, name = c.name, artist = c.artist, coverArt = c.coverArt)) }
    }
}

private fun looksLikeLink(s: String): Boolean {
    val t = s.trim().lowercase()
    return t.startsWith("http://") || t.startsWith("https://") || t.startsWith("spotify:")
}

/** Search, like the web's: one box for your library and all of Tidal, "Paste link", and moods and genres while it's empty. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchScreen() {
    val app = TidepoolApp.instance
    val ctx = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var library by remember { mutableStateOf<Starred?>(null) }
    var tidal by remember { mutableStateOf<TPSearchResults?>(null) }
    var explore by remember { mutableStateOf<TPBrowsePage?>(null) }
    var loading by remember { mutableStateOf(false) }
    var resolving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var recents by remember { mutableStateOf(app.prefs.getString("recentSearches")?.split("\n")?.filter { it.isNotBlank() } ?: emptyList()) }
    val sel = rememberSelection()

    fun saveRecent(q: String) {
        val t = q.trim()
        if (t.isEmpty() || looksLikeLink(t)) return
        recents = (listOf(t) + recents.filterNot { it.equals(t, true) }).take(8)
        app.prefs.putString("recentSearches", recents.joinToString("\n"))
    }

    fun resolve(value: String) {
        scope.launch {
            resolving = true
            try {
                val r: TPResolveResult = app.api.post("/api/resolve", buildJsonObject { put("url", value.trim()) }.toString())
                when (r.kind) {
                    "search" -> text = r.query ?: ""
                    "album" -> r.id?.let { Nav.go("discoverAlbum/$it") }
                    "artist" -> r.id?.let { Nav.go("tidalArtist/$it") }
                    "playlist" -> r.id?.let { Nav.go("tidalPlaylist/$it") }
                    "mix" -> r.id?.let { Nav.go("tidalMix/$it") }
                    "track" -> r.id?.let { id ->
                        val t = runCatching { app.api.get<TPTrack>("/api/track/$id") }.getOrNull()
                        if (t != null) {
                            t.album?.let { Nav.go("discoverAlbum/${it.id}") }
                            // Play on through the rest of its album.
                            val album = t.album?.let { a -> runCatching { app.api.get<TPAlbumDetail>("/api/album/${a.id}") }.getOrNull() }
                            DiscoverActions.play(t, album?.tracks.orEmpty())
                        }
                    }
                    else -> Toasts.show("Bring whole Spotify and Apple Music playlists in from Downloads on the web.")
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Toasts.show(e.message ?: "Couldn't find that link.")
            }
            resolving = false
        }
    }

    LaunchedEffect(Unit) {
        if (explore == null && !app.offline) explore = runCatching { app.api.get<TPBrowsePage>("/api/browse", mapOf("path" to "explore")) }.getOrNull()
    }
    LaunchedEffect(text) {
        delay(280)
        val q = text.trim()
        query = q
        sel.end()
        if (q.isEmpty()) { library = null; tidal = null; return@LaunchedEffect }
        loading = true
        try {
            if (app.offline || looksLikeLink(q)) {
                val ql = q.lowercase()
                library = if (app.offline) Starred(song = app.downloads.allSongs().filter { s -> listOfNotNull(s.title, s.artist, s.album).any { it.lowercase().contains(ql) } }) else null
                tidal = null
            } else coroutineScope {
                val lib = async { runCatching { app.library.search(q) }.getOrNull() }
                val t = async { app.api.get<TPSearchResults>("/api/search", mapOf("q" to q)) }
                library = lib.await()
                tidal = t.await()
            }
            error = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message
        }
        loading = false
    }

    val libSongs = library?.song.orEmpty().take(8)
    PoolBackground(tint = Pool.glass, strength = 0.1f) {
      Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = if (sel.on) 150.dp else 24.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            item { TidepoolBar() }
            item { PageTitle("Search") }
            item {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp)
                        .clip(RoundedCornerShape(18.dp)).background(Pool.surface).border(1.dp, Pool.lineStrong, RoundedCornerShape(18.dp))
                        .height(56.dp).padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Rounded.Search, null, tint = Pool.ink3)
                    Spacer(Modifier.width(10.dp))
                    Box(Modifier.weight(1f)) {
                        if (text.isEmpty()) Text("Songs, artists, albums, or paste a link", color = Pool.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        BasicTextField(
                            text, { text = it }, singleLine = true,
                            textStyle = TextStyle(color = Pool.ink, fontSize = 17.sp), cursorBrush = SolidColor(Pool.glass),
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(onSearch = { if (looksLikeLink(text)) resolve(text) else saveRecent(text); focus.clearFocus() }),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    if (loading || resolving) CircularProgressIndicator(color = Pool.glass, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                    if (text.isNotEmpty()) {
                        Icon(Icons.Rounded.Close, "Clear", tint = Pool.ink3, modifier = Modifier.padding(start = 8.dp).clip(CircleShape).clickable { text = "" }.padding(4.dp))
                    } else {
                        Row(
                            Modifier.clip(CircleShape).background(Pool.surface2).clickable {
                                val clip = (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.getItemAt(0)?.text?.toString()?.trim().orEmpty()
                                if (clip.isEmpty()) Toasts.show("Your clipboard is empty.") else { text = clip; if (looksLikeLink(clip)) resolve(clip) }
                            }.padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Rounded.ContentPaste, null, tint = Pool.ink2, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Paste link", color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        }
                    }
                }
            }
            item { OfflineBanner() }
            if (looksLikeLink(text) && !resolving) item {
                Text("Find this link on Tidal", color = Pool.glass, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(16.dp)).background(Pool.glass.copy(alpha = 0.12f)).clickable { resolve(text) }.padding(16.dp))
            }
            if (query.isEmpty()) {
                if (recents.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("Recent searches", color = Pool.ink, fontSize = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            Text("Clear", color = Pool.ink3, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                                modifier = Modifier.clickable { recents = emptyList(); app.prefs.putString("recentSearches", "") })
                        }
                        FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            recents.forEach { r ->
                                Text(r, color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
                                    modifier = Modifier.clip(CircleShape).background(Pool.surface).clickable { text = r }.padding(horizontal = 16.dp, vertical = 9.dp))
                            }
                        }
                    }
                }
                val links = explore?.links.orEmpty()
                if (links.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        ShelfHeader("Browse by mood and genre")
                        GenreGrid(links)
                    }
                }
                item {
                    Text("Heard something on TikTok, Instagram or the radio? Paste a Spotify, Apple Music or YouTube link and Tidepool finds it.",
                        color = Pool.ink3, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 30.dp))
                }
            } else {
                val lib = library
                if (lib != null && (libSongs.isNotEmpty() || !lib.album.isNullOrEmpty() || !lib.artist.isNullOrEmpty())) {
                    item { Caption("IN YOUR LIBRARY") }
                    if (libSongs.isNotEmpty()) {
                        item { ShelfHeader("Songs") }
                        itemsIndexed(libSongs, key = { _, s -> "lib-${s.id}" }) { i, s ->
                            SongRow(s, selecting = sel.on, selected = i in sel.picked, onLongPress = { sel.hold(i) }) {
                                if (sel.on) sel.toggle(i) else { saveRecent(query); PlayerConnection.play(libSongs, i, context = "Search: $query") }
                            }
                        }
                    }
                    lib.artist?.takeIf { it.isNotEmpty() }?.let { a -> item { Shelf("Artists") { items(a, key = { it.id }) { ArtistCircle(it, 120.dp) } } } }
                    lib.album?.takeIf { it.isNotEmpty() }?.let { a -> item { Shelf("Albums") { items(a, key = { it.id }) { AlbumCard(it) } } } }
                }
                val r = tidal
                if (app.offline) {
                    if (libSongs.isEmpty()) item { StateBox(empty = "Nothing downloaded matches “$query”.") }
                } else if (r != null) {
                    item { Caption("ON TIDAL") }
                    r.top.firstOrNull()?.let { top -> item { TopResult(top, r.tracks) } }
                    if (r.tracks.isNotEmpty()) {
                        item { ShelfHeader("Songs") }
                        items(r.tracks.take(8), key = { "t-${it.id}" }) { TPTrackRow(it, queue = r.tracks) }
                    }
                    if (r.artists.isNotEmpty()) item { Shelf("Artists") { items(r.artists, key = { it.id }) { TPArtistTile(it) } } }
                    if (r.albums.isNotEmpty()) item { Shelf("Albums") { items(r.albums, key = { it.id }) { TPAlbumCard(it) } } }
                    if (r.playlists.isNotEmpty()) item { Shelf("Playlists") { items(r.playlists, key = { it.id }) { TPPlaylistTile(it) } } }
                    if (r.tracks.isEmpty() && r.albums.isEmpty() && r.artists.isEmpty() && r.playlists.isEmpty()) item {
                        StateBox(empty = "Nothing on Tidal matches “$query”. Try fewer words, or check the spelling.")
                    }
                } else if (error != null) item { StateBox(error = error) }
                else if (loading) item { StateBox(loading = true) }
            }
        }
        if (sel.on) Box(Modifier.align(Alignment.BottomCenter)) { SelectionBar(sel, libSongs) }
      }
    }
}

@Composable
private fun Caption(text: String) {
    Text(text, color = Pool.ink3, fontSize = 13.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp, modifier = Modifier.padding(horizontal = 16.dp))
}

/** The best match on Tidal, as a big card. */
@Composable
private fun TopResult(item: TPCatalogItem, tracks: List<TPTrack> = emptyList()) {
    val artist = item.artist
    val album = item.album
    val track = item.track
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ShelfHeader("Top result")
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(24.dp)).background(Pool.surface)
                .clickable {
                    when {
                        artist != null -> Nav.go("tidalArtist/${artist.id}")
                        album != null -> Nav.go("discoverAlbum/${album.id}")
                        track != null -> DiscoverActions.play(track, listOf(track) + tracks.filter { it.id != track.id })
                    }
                }
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            when {
                artist != null -> Artwork(artist.picture?.let { ArtRef.Tidepool(it) }, 96.dp, shape = CircleShape)
                album != null -> Artwork(album.cover?.let { ArtRef.Tidepool(it) }, 96.dp, shape = RoundedCornerShape(12.dp))
                track != null -> Artwork(track.album?.cover?.let { ArtRef.Tidepool(it) }, 96.dp, shape = RoundedCornerShape(12.dp))
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(artist?.name ?: album?.title ?: track?.fullTitle ?: "", color = Pool.ink, fontSize = 22.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    when {
                        artist != null -> if (artist.lib?.state == "full") "Artist in your library" else "Artist"
                        album != null -> listOfNotNull(album.artistLine, album.releaseDate?.take(4)).joinToString(", ")
                        track != null -> "Song by ${track.artistLine}"
                        else -> ""
                    },
                    color = Pool.ink2, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            if (track != null) GetButton("track", track.id, track.lib, track.req)
        }
    }
}

/** Home's shelves, which people reorder by dragging (Settings → Home sections) and can hide. Saved as ids, "!" in front when hidden. */
object HomeSections {
    val all = listOf(
        "newest" to "Recently added", "recent" to "Recently played", "playlists" to "Your playlists", "frequent" to "On repeat",
        "starred" to "Favorite albums", "finds" to "Today’s finds", "random" to "Rediscover", "downloaded" to "Downloaded",
    )
    fun title(id: String) = all.firstOrNull { it.first == id }?.second ?: id
    /** Every section in the saved order (new ones at the end), with whether it's shown. */
    fun entries(saved: List<String>?): List<Pair<String, Boolean>> {
        val known = saved.orEmpty().map { it.removePrefix("!") to !it.startsWith("!") }.filter { (id, _) -> all.any { it.first == id } }
        return known + all.map { it.first }.filter { id -> known.none { it.first == id } }.map { it to true }
    }
    fun visible(saved: List<String>?): List<String> = entries(saved).filter { it.second }.map { it.first }
    fun encode(entries: List<Pair<String, Boolean>>): List<String> = entries.map { (id, on) -> if (on) id else "!$id" }
}
