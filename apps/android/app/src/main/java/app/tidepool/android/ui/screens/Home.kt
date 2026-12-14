package app.tidepool.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DownloadForOffline
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Album
import app.tidepool.android.core.Playlist
import app.tidepool.android.core.Starred
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.AlbumCard
import app.tidepool.android.ui.components.ArtistCircle
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.OfflineBanner
import app.tidepool.android.ui.components.SectionTitle
import app.tidepool.android.ui.components.SongRow
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.navArt
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import java.util.Calendar

private class HomeData(val recent: List<Album>, val newest: List<Album>, val frequent: List<Album>, val random: List<Album>, val playlists: List<Playlist>)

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
            val r = async { app.library.albums("recent", 20) }
            val n = async { app.library.albums("newest", 20) }
            val f = async { runCatching { app.library.albums("frequent", 20) }.getOrDefault(emptyList()) }
            val x = async { runCatching { app.library.albums("random", 20) }.getOrDefault(emptyList()) }
            val p = async { runCatching { app.library.playlists() }.getOrDefault(emptyList()) }
            HomeData(r.await(), n.await(), f.await(), x.await(), p.await())
        }
    }
    val downloadedAlbums = remember(records) { app.downloads.albums() }
    val homeOrder by app.prefs.homeSections.collectAsState()

    PoolBackground(tint = Pool.glass, strength = 0.16f) {
        PullToRefreshBox(isRefreshing = data.loading && data.value != null, onRefresh = data.reload, modifier = Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(26.dp)) {
                item {
                    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 20.dp, end = 8.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(greeting().uppercase(), color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, letterSpacing = 1.sp)
                            Text(me?.name?.substringBefore(' ')?.let { "Hi, $it" } ?: "Welcome back", style = MaterialTheme.typography.displaySmall, color = Pool.ink)
                        }
                        IconButton(onClick = { Nav.go("settings") }) { Icon(Icons.Rounded.Settings, "Settings", tint = Pool.ink2) }
                    }
                }
                item { OfflineBanner() }
                item {
                    Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        QuickTile("Shuffle all", Icons.Rounded.Shuffle, Pool.coral, Modifier.weight(1f)) { PlayerConnection.shuffleAll() }
                        QuickTile("Favorites", Icons.Rounded.Favorite, Pool.coral, Modifier.weight(1f)) { Nav.go("favorites") }
                        QuickTile("Downloads", Icons.Rounded.DownloadForOffline, Pool.glass, Modifier.weight(1f)) { Nav.go("downloads") }
                    }
                }
                val d = data.value
                if (d == null && data.loading) item { StateBox(loading = true) }
                else if (d == null && data.error != null && !offline) item { StateBox(error = data.error, retry = data.reload) }
                val sections = HomeSections.visible(homeOrder)
                for (sec in sections) when (sec) {
                    "recent" -> if (d != null && !offline) item(key = sec) { AlbumRail(HomeSections.title(sec), d.recent) { Nav.albumList("recent", HomeSections.title(sec)) } }
                    "newest" -> if (d != null && !offline) item(key = sec) { AlbumRail(HomeSections.title(sec), d.newest) { Nav.albumList("newest", HomeSections.title(sec)) } }
                    "frequent" -> if (d != null && !offline) item(key = sec) { AlbumRail(HomeSections.title(sec), d.frequent) { Nav.albumList("frequent", HomeSections.title(sec)) } }
                    "random" -> if (d != null && !offline) item(key = sec) { AlbumRail(HomeSections.title(sec), d.random) { Nav.albumList("random", HomeSections.title(sec)) } }
                    "playlists" -> if (d != null && !offline && d.playlists.isNotEmpty()) item(key = sec) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            SectionTitle("Your playlists") { Nav.go("playlists") }
                            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                items(d.playlists, key = { it.id }) { p ->
                                    Column(Modifier.clickable { Nav.go("playlist/${p.id}") }) {
                                        Artwork(navArt(p.coverArt), 150.dp, shape = RoundedCornerShape(12.dp))
                                        Spacer(Modifier.height(6.dp))
                                        Text(p.name, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, modifier = Modifier.padding(end = 4.dp))
                                        Text("${p.songCount ?: 0} songs", color = Pool.ink2, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                    "downloaded" -> if (downloadedAlbums.isNotEmpty()) item(key = sec) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            SectionTitle("Downloaded") { Nav.go("downloads") }
                            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                items(downloadedAlbums.take(20), key = { it.id }) { c ->
                                    AlbumCard(Album(id = c.id, name = c.name, artist = c.artist, coverArt = c.coverArt))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AlbumRail(title: String, albums: List<Album>, onMore: () -> Unit) {
    if (albums.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionTitle(title, onMore)
        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            items(albums, key = { it.id }) { AlbumCard(it) }
        }
    }
}

@Composable
private fun QuickTile(title: String, icon: ImageVector, tint: Color, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.clip(RoundedCornerShape(16.dp)).background(Pool.surface.copy(alpha = 0.75f)).clickable(onClick = onClick).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(22.dp))
        Text(title, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1)
    }
}

private fun greeting(): String = when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
    in 5..11 -> "Good morning"
    in 12..16 -> "Good afternoon"
    in 17..21 -> "Good evening"
    else -> "Late night listening"
}

@Composable
fun SearchScreen() {
    val app = TidepoolApp.instance
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<Starred?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var recents by remember { mutableStateOf(app.prefs.getString("recentSearches")?.split("\n")?.filter { it.isNotBlank() } ?: emptyList()) }

    fun saveRecent(q: String) {
        val t = q.trim()
        if (t.isEmpty()) return
        recents = (listOf(t) + recents.filterNot { it.equals(t, true) }).take(8)
        app.prefs.putString("recentSearches", recents.joinToString("\n"))
    }

    LaunchedEffect(query) {
        val q = query.trim()
        if (q.isEmpty()) { results = null; return@LaunchedEffect }
        delay(280)
        loading = true
        try {
            results = if (app.offline) {
                val ql = q.lowercase()
                Starred(song = app.downloads.allSongs().filter { s -> listOfNotNull(s.title, s.artist, s.album).any { it.lowercase().contains(ql) } })
            } else app.library.search(q)
            error = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message
        }
        loading = false
    }

    PoolBackground(tint = Pool.glass, strength = 0.1f) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            item {
                Column(Modifier.statusBarsPadding().padding(horizontal = 20.dp, vertical = 12.dp)) {
                    Text("Search", style = MaterialTheme.typography.displaySmall, color = Pool.ink)
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        query, { query = it },
                        placeholder = { Text("Artists, albums, songs", color = Pool.ink3) },
                        leadingIcon = { Icon(Icons.Rounded.Search, null, tint = Pool.ink3) },
                        trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Rounded.Close, "Clear", tint = Pool.ink3) } },
                        singleLine = true, shape = RoundedCornerShape(14.dp),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { saveRecent(query) }),
                        colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pool.glass, unfocusedBorderColor = Pool.line,
                            focusedContainerColor = Pool.surface, unfocusedContainerColor = Pool.surface, cursorColor = Pool.glass),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            item { OfflineBanner() }
            val r = results
            if (query.isBlank()) {
                if (recents.isEmpty()) item { StateBox(empty = "Search your whole library.") }
                else {
                    item { SectionTitle("Recent searches") }
                    items(recents) { q ->
                        Row(Modifier.fillMaxWidth().clickable { query = q }.padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.History, null, tint = Pool.ink3)
                            Spacer(Modifier.size(12.dp))
                            Text(q, color = Pool.ink)
                        }
                    }
                }
            } else if (r == null && loading) {
                item { StateBox(loading = true) }
            } else if (r == null && error != null) {
                item { StateBox(error = error) }
            } else if (r != null) {
                val songs = r.song.orEmpty()
                if (songs.isEmpty() && r.album.isNullOrEmpty() && r.artist.isNullOrEmpty()) {
                    item { StateBox(empty = "No matches for “$query” in your library.\nTry Discover to find it on Tidal.") }
                }
                r.artist?.takeIf { it.isNotEmpty() }?.let { artists ->
                    item { SectionTitle("Artists") }
                    item {
                        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            items(artists, key = { it.id }) { ArtistCircle(it, 96.dp) }
                        }
                    }
                }
                r.album?.takeIf { it.isNotEmpty() }?.let { albums ->
                    item { SectionTitle("Albums") }
                    item {
                        LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            items(albums, key = { it.id }) { AlbumCard(it, 140.dp) }
                        }
                    }
                }
                if (songs.isNotEmpty()) {
                    item { SectionTitle("Songs") }
                    itemsIndexed(songs, key = { _, s -> s.id }) { i, s ->
                        SongRow(s) { saveRecent(query); PlayerConnection.play(songs, i, context = "Search") }
                    }
                }
            }
        }
    }
}

/** Home's rails, which people reorder by dragging (Settings → Home sections) and can hide. Saved as ids, "!" in front when hidden. */
object HomeSections {
    val all = listOf("recent" to "Jump back in", "newest" to "Recently added", "playlists" to "Your playlists", "frequent" to "Most played", "random" to "Rediscover", "downloaded" to "Downloaded")
    fun title(id: String) = all.firstOrNull { it.first == id }?.second ?: id
    /** Every section in the saved order (new ones at the end), with whether it's shown. */
    fun entries(saved: List<String>?): List<Pair<String, Boolean>> {
        val known = saved.orEmpty().map { it.removePrefix("!") to !it.startsWith("!") }.filter { (id, _) -> all.any { it.first == id } }
        return known + all.map { it.first }.filter { id -> known.none { it.first == id } }.map { it to true }
    }
    fun visible(saved: List<String>?): List<String> = entries(saved).filter { it.second }.map { it.first }
    fun encode(entries: List<Pair<String, Boolean>>): List<String> = entries.map { (id, on) -> if (on) id else "!$id" }
}
