package app.tidepool.android.ui.screens

import android.net.Uri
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.TPArtist
import app.tidepool.android.core.TPArtistDetail
import app.tidepool.android.core.TPBrowsePage
import app.tidepool.android.core.TPBrowseSection
import app.tidepool.android.core.TPDownloadRequest
import app.tidepool.android.core.TPForYou
import app.tidepool.android.core.TPMix
import app.tidepool.android.core.TPMixDetail
import app.tidepool.android.core.TPPlaylist
import app.tidepool.android.core.TPPlaylistDetail
import app.tidepool.android.core.TPTrack
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.ArtRef
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.GenreGrid
import app.tidepool.android.ui.components.OfflineBanner
import app.tidepool.android.ui.components.PageTitle
import app.tidepool.android.ui.components.PillStyle
import app.tidepool.android.ui.components.Shelf
import app.tidepool.android.ui.components.ShelfHeader
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.TidepoolBar
import app.tidepool.android.ui.components.WebDetailHeader
import app.tidepool.android.ui.components.WebPill
import app.tidepool.android.ui.components.rememberArtColor
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.util.Calendar

/** The greeting the web uses: "Up late, Sarah", "Good morning, Sarah"… */
fun webGreeting(name: String?): String {
    val h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    val part = when { h < 5 -> "Up late"; h < 12 -> "Good morning"; h < 17 -> "Good afternoon"; else -> "Good evening" }
    val first = name?.substringBefore(' ')?.takeIf { it.isNotBlank() }
    return if (first == null) part else "$part, $first"
}

private val ACTIVE_REQUESTS = "pending_approval,queued,downloading,processing,importing"

private class TodayData(val forYou: TPForYou, val explore: TPBrowsePage?, val active: List<TPDownloadRequest>)

/**
 * The Discover tab, the same as the web's: today's finds with a way into the swipe deck, new releases,
 * "Because you like…" rails, moods and genres, and editors' picks.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodayScreen() {
    val app = TidepoolApp.instance
    val me by app.prefs.me.collectAsState()
    val connected by app.network.connected.collectAsState()
    val data = rememberLoad(connected) {
        coroutineScope {
            val fy = async { app.api.get<TPForYou>("/api/foryou") }
            val ex = async { runCatching { app.api.get<TPBrowsePage>("/api/browse", mapOf("path" to "explore")) }.getOrNull() }
            val ac = async { runCatching { app.api.get<List<TPDownloadRequest>>("/api/requests", mapOf("status" to ACTIVE_REQUESTS)) }.getOrDefault(emptyList()) }
            TodayData(fy.await(), ex.await(), ac.await())
        }
    }
    val d = data.value
    val finds = d?.forYou?.finds.orEmpty()
    val lead = finds.firstOrNull()
    val tint = rememberArtColor(lead?.track?.album?.cover?.let { ArtRef.Tidepool(it) })

    PoolBackground(tint = tint, strength = 0.4f) {
        PullToRefreshBox(isRefreshing = data.loading && d != null, onRefresh = data.reload, modifier = Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
                item { TidepoolBar() }
                item { OfflineBanner() }
                if (!connected) { item { StateBox(empty = "Discover needs a connection.") }; return@LazyColumn }
                if (d == null && data.error != null) { item { StateBox(error = data.error, retry = data.reload) }; return@LazyColumn }
                val warming = d == null || d.forYou.warming
                item {
                    Column(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(28.dp))
                            .background(Brush.verticalGradient(listOf(tint.copy(alpha = if (Pool.isLight) 0.35f else 0.6f), Pool.bg.copy(alpha = 0.2f))))
                            .padding(horizontal = 20.dp, vertical = 24.dp),
                    ) {
                        Text(webGreeting(me?.name ?: d?.forYou?.greetingName), color = Pool.ink, fontSize = 34.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 38.sp)
                        Spacer(Modifier.height(6.dp))
                        Text(
                            when {
                                warming && finds.isEmpty() -> "Combing the shore for songs you’ll like…"
                                finds.isEmpty() -> "Play a few things and your finds will start washing up here."
                                else -> "${finds.size} song${if (finds.size == 1) "" else "s"} washed up for you today."
                            },
                            color = Pool.ink2, fontSize = 18.sp,
                        )
                        Spacer(Modifier.height(22.dp))
                        StackedArt(finds.take(3).map { it.track.album?.cover }, Modifier.align(Alignment.CenterHorizontally))
                        if (lead != null) {
                            Spacer(Modifier.height(18.dp))
                            Text(lead.reason.text, color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1)
                            Text(lead.track.fullTitle, color = Pool.ink, fontSize = 26.sp, fontWeight = FontWeight.Bold, lineHeight = 30.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(lead.track.artistLine, color = Pool.ink2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Spacer(Modifier.height(18.dp))
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                WebPill("Dive in", Icons.Rounded.Layers, PillStyle.Glass, height = 48.dp) { Nav.go("deck") }
                                Box(
                                    Modifier.size(48.dp).clip(CircleShape).background(Pool.surface2).clickable { DiscoverActions.play(lead.track, finds.map { it.track }, catchy = true) },
                                    contentAlignment = Alignment.Center,
                                ) { Icon(Icons.Rounded.PlayArrow, "Play ${lead.track.title}", tint = Pool.ink) }
                            }
                        } else if (!warming) {
                            Spacer(Modifier.height(18.dp))
                            WebPill("Find something to play", Icons.Rounded.Search, PillStyle.Glass, height = 48.dp) { Nav.go("search") }
                        }
                    }
                }
                if (d == null) { item { StateBox(loading = true) }; return@LazyColumn }
                if (finds.size > 3) item {
                    Shelf("Today’s finds", "Swipe through", { Nav.go("deck") }) {
                        items(finds, key = { it.track.id }) { f -> TPSongTile(f.track, note = f.reason.text, queue = finds.map { it.track }) }
                    }
                }
                if (d.active.isNotEmpty()) item { OnItsWay(d.active) }
                if (d.forYou.newReleases.isNotEmpty()) item {
                    Shelf("New from your artists") { items(d.forYou.newReleases, key = { it.id }) { TPAlbumCard(it) } }
                }
                d.forYou.rails.forEach { rail ->
                    item(key = "rail-${rail.title}") {
                        val seed = rail.seed
                        Shelf(rail.title, "More like this", seed?.let { s -> { Nav.go("deck?source=${Uri.encode("radio:artist:${s.id}")}") } }) {
                            items(rail.tracks, key = { it.id }) { TPSongTile(it, queue = rail.tracks) }
                        }
                    }
                }
                val links = d.explore?.links.orEmpty()
                if (links.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        ShelfHeader("Moods and genres")
                        GenreGrid(links.take(8))
                    }
                }
                d.explore?.picks?.let { picks ->
                    val pl = picks.playlists
                    if (pl.isNotEmpty()) item {
                        Shelf(picks.title.ifBlank { "Playlists to explore" }) { items(pl, key = { it.id }) { TPPlaylistTile(it) } }
                    }
                }
                if (finds.isEmpty() && !d.forYou.warming) item {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(24.dp)).background(Pool.surface).padding(20.dp)) {
                        Text("Help Tidepool learn your taste", color = Pool.ink, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(8.dp))
                        Text("Swipe through a few songs, or add your ListenBrainz or Last.fm name in Settings on the web. Your finds get better every day.", color = Pool.ink2)
                        Spacer(Modifier.height(12.dp))
                        WebPill("Start swiping", style = PillStyle.Glass) { Nav.go("deck") }
                    }
                }
            }
        }
    }
}

/** Three album covers fanned out, the newest find on top. */
@Composable
private fun StackedArt(covers: List<String?>, modifier: Modifier = Modifier) {
    val shown = covers.ifEmpty { listOf(null, null, null) }
    val rot = listOf(-9f, 7f, 0f)
    val x = listOf(0, 90, 46)
    Box(modifier.size(width = 240.dp, height = 190.dp)) {
        shown.forEachIndexed { i, c ->
            Artwork(
                c?.let { ArtRef.Tidepool(it) }, 150.dp,
                modifier = Modifier.offset(x = x[i % 3].dp, y = if (i == 2) 16.dp else 0.dp).zIndex(if (i == 2) 3f else i.toFloat())
                    .rotate(rot[i % 3]).shadow(16.dp, RoundedCornerShape(14.dp)),
                shape = RoundedCornerShape(14.dp),
            )
        }
    }
}

@Composable
private fun OnItsWay(items: List<TPDownloadRequest>) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ShelfHeader("On its way", onAction = { Nav.go("requests") })
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.take(4).forEach { r ->
                val p = r.progress
                val pct = if (p != null && p.total > 0) p.current.toFloat() / p.total else if (r.status == "importing" || r.status == "processing") 1f else 0.06f
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Pool.surface).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Artwork(r.image?.let { ArtRef.Tidepool(it) }, 48.dp, shape = RoundedCornerShape(8.dp))
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(r.title, color = Pool.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            when (r.status) {
                                "pending_approval" -> "Waiting for an OK"
                                "queued" -> "Waiting its turn"
                                "downloading" -> "Getting it, ${(pct * 100).toInt()}%"
                                else -> "Almost there"
                            },
                            color = Pool.ink2, fontSize = 14.sp, maxLines = 1,
                        )
                        Spacer(Modifier.height(6.dp))
                        LinearProgressIndicator(progress = { if (r.status == "pending_approval") 0f else pct }, color = Pool.glass, trackColor = Pool.ink.copy(alpha = 0.1f), modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        }
    }
}

// MARK: Tiles

/** A Tidal song as a square tile with a play button, like the web's song tiles. */
@Composable
fun TPSongTile(track: TPTrack, note: String? = null, queue: List<TPTrack> = emptyList()) {
    Column(Modifier.width(150.dp)) {
        Box(Modifier.clip(RoundedCornerShape(12.dp)).clickable { DiscoverActions.play(track, queue) }) {
            Artwork(track.album?.cover?.let { ArtRef.Tidepool(it) }, 150.dp, shape = RoundedCornerShape(12.dp))
            Box(
                Modifier.align(Alignment.BottomEnd).padding(8.dp).size(40.dp).shadow(6.dp, CircleShape).clip(CircleShape).background(Pool.glass),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Rounded.PlayArrow, "Play ${track.title}", tint = Pool.glassInk) }
        }
        Spacer(Modifier.height(6.dp))
        Text(track.fullTitle, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(track.artistLine, color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (!note.isNullOrBlank()) Text(note, color = Pool.ink3, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun TPPlaylistTile(playlist: TPPlaylist) {
    Column(Modifier.width(150.dp).clickable { Nav.go("tidalPlaylist/${playlist.id}") }) {
        Artwork(playlist.image?.let { ArtRef.Tidepool(it) }, 150.dp, shape = RoundedCornerShape(12.dp))
        Spacer(Modifier.height(6.dp))
        Text(playlist.title, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(playlist.byLine, color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun TPMixTile(mix: TPMix) {
    Column(Modifier.width(150.dp).clickable { Nav.go("tidalMix/${mix.id}") }) {
        Artwork(mix.image?.let { ArtRef.Tidepool(it) }, 150.dp, shape = RoundedCornerShape(12.dp))
        Spacer(Modifier.height(6.dp))
        Text(mix.title, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(mix.subtitle ?: "Mix", color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun TPArtistTile(artist: TPArtist) {
    Column(Modifier.width(120.dp).clickable { Nav.go("tidalArtist/${artist.id}") }, horizontalAlignment = Alignment.CenterHorizontally) {
        Artwork(artist.picture?.let { ArtRef.Tidepool(it) }, 120.dp, shape = CircleShape)
        Spacer(Modifier.height(8.dp))
        Text(artist.name, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// MARK: Tidal pages

/** A genre, mood or other Tidal browse page. */
@Composable
fun BrowseScreen(path: String, title: String) {
    val app = TidepoolApp.instance
    val page = rememberLoad(path) { app.api.get<TPBrowsePage>("/api/browse", mapOf("path" to path)) }
    PoolBackground(tint = Pool.glass, strength = 0.14f) {
        Column(Modifier.fillMaxSize()) {
            TopBar()
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
                item { PageTitle(page.value?.title?.ifBlank { null } ?: title) }
                val p = page.value
                if (p == null) item { StateBox(loading = page.loading, error = page.error, retry = page.reload) }
                else p.sections.forEach { s -> item(key = s.id.ifBlank { s.title }) { BrowseSectionView(s) } }
            }
        }
    }
}

@Composable
fun BrowseSectionView(s: TPBrowseSection) {
    val t = s.title
    when (s.kind) {
        "albums" -> Shelf(t.ifBlank { "Albums" }) { items(s.albums, key = { it.id }) { TPAlbumCard(it) } }
        "tracks" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ShelfHeader(t.ifBlank { "Songs" })
            s.tracks.take(10).forEach { TPTrackRow(it, queue = s.tracks) }
        }
        "playlists" -> Shelf(t.ifBlank { "Playlists" }) { items(s.playlists, key = { it.id }) { TPPlaylistTile(it) } }
        "artists" -> Shelf(t.ifBlank { "Artists" }) { items(s.artists, key = { it.id }) { TPArtistTile(it) } }
        "mixes" -> Shelf(t.ifBlank { "Mixes" }) { items(s.mixes, key = { it.id }) { TPMixTile(it) } }
        "links" -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ShelfHeader(t.ifBlank { "More to explore" })
            GenreGrid(s.links)
        }
    }
}

private class TidalList(val title: String, val byLine: String?, val image: String?, val text: String?, val tracks: List<TPTrack>)

/** A Tidal playlist or mix: play it, get songs from it. */
@Composable
fun TidalTracksScreen(kind: String, id: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad("$kind/$id") {
        if (kind == "mix") {
            val d: TPMixDetail = app.api.get("/api/mix/$id")
            TidalList(d.mix.title, d.mix.subtitle, d.mix.image, null, d.tracks)
        } else {
            val d: TPPlaylistDetail = app.api.get("/api/playlist/$id")
            TidalList(d.playlist.title, d.playlist.byLine, d.playlist.image, d.playlist.description, d.tracks)
        }
    }
    val l = data.value
    val art = l?.image?.let { ArtRef.Tidepool(it) }
    val tint = rememberArtColor(art)
    PoolBackground(tint = tint, strength = 0.7f) {
        Column(Modifier.fillMaxSize()) {
            TopBar()
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 30.dp)) {
                if (l == null) { item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }; return@LazyColumn }
                item {
                    WebDetailHeader(art, if (kind == "mix") "Mix" else "Playlist", l.title, subtitle = l.byLine, meta = "${l.tracks.size} songs") {
                        WebPill("Play", Icons.Rounded.PlayArrow, PillStyle.Lume) { l.tracks.firstOrNull()?.let { DiscoverActions.play(it, l.tracks) } }
                    }
                }
                if (!l.text.isNullOrBlank()) item { Text(l.text, color = Pool.ink2, fontSize = 15.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) }
                item { Spacer(Modifier.height(12.dp)) }
                items(l.tracks, key = { it.id }) { TPTrackRow(it, queue = l.tracks) }
            }
        }
    }
}

/** An artist on Tidal: top songs, albums, singles and similar artists. */
@Composable
fun TidalArtistScreen(id: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(id) { app.api.get<TPArtistDetail>("/api/artist/$id") }
    val d = data.value
    val art = d?.artist?.picture?.let { ArtRef.Tidepool(it) }
    val tint = rememberArtColor(art)
    PoolBackground(tint = tint, strength = 0.7f) {
        Column(Modifier.fillMaxSize()) {
            TopBar()
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 30.dp), verticalArrangement = Arrangement.spacedBy(26.dp)) {
                if (d == null) { item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }; return@LazyColumn }
                item {
                    WebDetailHeader(art, "Artist", d.artist.name, meta = if (d.artist.lib?.state == "full") "In your library" else null, round = true) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            WebPill("Play", Icons.Rounded.PlayArrow, PillStyle.Lume) { d.topTracks.firstOrNull()?.let { DiscoverActions.play(it, d.topTracks) } }
                            WebPill("More like this", Icons.Rounded.Layers) { Nav.go("deck?source=${Uri.encode("radio:artist:${d.artist.id}")}") }
                        }
                    }
                }
                if (!d.bio.isNullOrBlank()) item { Text(d.bio, color = Pool.ink2, fontSize = 15.sp, maxLines = 6, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 16.dp)) }
                if (d.topTracks.isNotEmpty()) item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ShelfHeader("Top songs")
                        d.topTracks.take(10).forEach { TPTrackRow(it, queue = d.topTracks) }
                    }
                }
                if (d.albums.isNotEmpty()) item { Shelf("Albums") { items(d.albums, key = { it.id }) { TPAlbumCard(it) } } }
                if (d.singles.isNotEmpty()) item { Shelf("Singles and EPs") { items(d.singles, key = { it.id }) { TPAlbumCard(it) } } }
                if (d.appearsOn.isNotEmpty()) item { Shelf("Appears on") { items(d.appearsOn, key = { it.id }) { TPAlbumCard(it) } } }
                if (d.similar.isNotEmpty()) item { Shelf("Fans also like") { items(d.similar, key = { it.id }) { TPArtistTile(it) } } }
            }
        }
    }
}
