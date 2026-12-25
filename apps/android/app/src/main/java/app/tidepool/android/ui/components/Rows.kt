package app.tidepool.android.ui.components

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.material.icons.rounded.Star
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Album
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.automirrored.rounded.PlaylistPlay
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import app.tidepool.android.core.createPlaylist
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Album
import app.tidepool.android.core.Artist
import app.tidepool.android.core.Favorites
import app.tidepool.android.core.Playlist
import app.tidepool.android.core.PlaylistMembership
import app.tidepool.android.core.Playlists
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.launch

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SongRow(
    song: Song,
    showArt: Boolean = true,
    number: Int? = null,
    subtitle: String? = null,
    selecting: Boolean = false,
    selected: Boolean = false,
    onLongPress: (() -> Unit)? = null,
    /** In a playlist you can change: takes this song out of it (Remove from this playlist). */
    removeHere: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val current by PlayerConnection.current.collectAsState()
    val favs by TidepoolApp.instance.favorites.ids.collectAsState()
    val isCurrent = current?.id == song.id
    var menu by remember { mutableStateOf(false) }
    // Swipe right: play next. Swipe left: add to queue. The row springs back either way.
    val swipe = remember { androidx.compose.animation.core.Animatable(0f) }
    val scope = rememberCoroutineScope()
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    val canSwipe = !selecting && !song.isRadio
    Box(Modifier.fillMaxWidth()) {
    if (swipe.value != 0f) {
        val right = swipe.value > 0
        Row(
            Modifier.matchParentSize().background(Pool.glass.copy(alpha = (kotlin.math.abs(swipe.value) / 600f).coerceAtMost(0.35f))).padding(horizontal = 24.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = if (right) Arrangement.Start else Arrangement.End,
        ) {
            Icon(if (right) Icons.AutoMirrored.Rounded.PlaylistPlay else Icons.AutoMirrored.Rounded.QueueMusic, null, tint = Pool.ink)
            Spacer(Modifier.width(8.dp))
            Text(if (right) "Play next" else "Add to queue", color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        }
    }
    Row(
        Modifier
            .fillMaxWidth()
            .offset { androidx.compose.ui.unit.IntOffset(swipe.value.toInt(), 0) }
            .background(if (swipe.value != 0f) Pool.bg else Color.Transparent)
            .pointerInput(canSwipe, song.id) {
                if (!canSwipe) return@pointerInput
                detectHorizontalDragGestures(
                    onDragEnd = {
                        when {
                            swipe.value > 200f -> { PlayerConnection.playNext(listOf(song)); haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress) }
                            swipe.value < -200f -> { PlayerConnection.append(listOf(song), announce = true); haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress) }
                        }
                        scope.launch { swipe.animateTo(0f) }
                    },
                    onDragCancel = { scope.launch { swipe.animateTo(0f) } },
                ) { change, dx ->
                    change.consume()
                    scope.launch { swipe.snapTo((swipe.value + dx).coerceIn(-320f, 320f)) }
                }
            }
            .combinedClickable(onClick = onClick, onLongClick = { if (onLongPress != null) { haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress); onLongPress() } else if (!selecting) menu = true })
            .padding(start = 20.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (selecting) {
            Icon(
                if (selected) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked, null,
                tint = if (selected) Pool.glass else Pool.ink3, modifier = Modifier.size(24.dp),
            )
            Spacer(Modifier.width(12.dp))
        }
        if (showArt) {
            Artwork(song.artRef(), 46.dp, shape = RoundedCornerShape(8.dp))
        } else {
            Text(
                "${number ?: ""}",
                color = if (isCurrent) Pool.glass else Pool.ink3,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.width(26.dp),
                textAlign = TextAlign.Start,
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(song.title, color = if (isCurrent) Pool.glass else Pool.ink, fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                DownloadDot(song.id)
                if (song.id in favs) Icon(Icons.Rounded.Favorite, null, tint = Pool.coral, modifier = Modifier.size(11.dp))
                Text(
                    subtitle ?: if (showArt) listOfNotNull(song.artist, song.album).joinToString(" · ") else song.artistLine,
                    color = Pool.ink2, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        song.duration?.let { Text(formatTime(it * 1000L), color = Pool.ink3, style = MaterialTheme.typography.bodySmall) }
        if (!selecting) {
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Rounded.MoreVert, "More", tint = Pool.ink2) }
                SongMenu(song, menu, removeHere) { menu = false }
            }
        } else Spacer(Modifier.width(12.dp))
    }
    }
}

@Composable
fun SongMenu(song: Song, expanded: Boolean, removeHere: (() -> Unit)? = null, onDismiss: () -> Unit) {
    val app = TidepoolApp.instance
    val favs by app.favorites.ids.collectAsState()
    val records by app.downloads.records.collectAsState()
    var playlistStep by remember { mutableStateOf<PlaylistStep?>(null) }
    var pickFamily by remember { mutableStateOf(false) }
    var rate by remember { mutableStateOf(false) }
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss, containerColor = Pool.surface2) {
        MenuItem("Play next", Icons.AutoMirrored.Rounded.PlaylistPlay) { PlayerConnection.playNext(listOf(song)); onDismiss() }
        MenuItem("Add to queue", Icons.AutoMirrored.Rounded.QueueMusic) { PlayerConnection.append(listOf(song), announce = true); onDismiss() }
        if (!song.isPreview && !song.isRadio) {
            MenuItem("Song mix", Icons.Rounded.AutoAwesome) { PlayerConnection.startRadio(song); onDismiss() }
            HorizontalDivider(color = Pool.line)
            val fav = song.id in favs
            MenuItem(if (fav) "Remove from favorites" else "Favorite", if (fav) Icons.Rounded.FavoriteBorder else Icons.Rounded.Favorite) {
                app.favorites.toggle(song.id, Favorites.Kind.SONG, song); onDismiss()
            }
            if (records[song.id] != null) MenuItem("Remove download", Icons.Rounded.Delete) { app.downloads.remove(listOf(song.id)); onDismiss() }
            else MenuItem("Download", Icons.Rounded.Download) { app.downloads.download(listOf(song)); onDismiss() }
            PlaylistMenuItems(song, removeHere) { playlistStep = it; onDismiss() }
            val stars = Ratings.rating(song)
            MenuItem(if (stars > 0) "Rating: " + "★".repeat(stars) else "Rate", Icons.Rounded.Star) { rate = true; onDismiss() }
            MenuItem("Add to family playlist", Icons.Rounded.Groups) { pickFamily = true; onDismiss() }
            HorizontalDivider(color = Pool.line)
            song.albumId?.let { id -> MenuItem("Go to album", Icons.Rounded.Album) { Nav.go("album/$id"); onDismiss() } }
            // Every credited artist gets its own entry.
            song.linkedArtists.filter { it.id != null }.let { artists ->
                artists.forEach { a ->
                    MenuItem(if (artists.size > 1) "Go to ${a.name}" else "Go to artist", Icons.Rounded.Person) { Nav.go("artist/${a.id}"); onDismiss() }
                }
            }
        }
    }
    playlistStep?.let { PlaylistDialogs(song, it, onStep = { s -> playlistStep = s }) }
    if (pickFamily) FamilyPicker(listOf(song)) { pickFamily = false }
    if (rate) RatingDialog(song) { rate = false }
}

/** Star ratings (Navidrome's own), remembered here so menus show the new value straight away. */
object Ratings {
    private val local = androidx.compose.runtime.mutableStateMapOf<String, Int>()
    fun rating(song: Song): Int = local[song.id] ?: song.userRating ?: 0
    fun set(song: Song, stars: Int) {
        local[song.id] = stars
        val app = TidepoolApp.instance
        app.scope.launch {
            if (app.library.setRating(song.id, stars)) Toasts.show(if (stars == 0) "Rating cleared" else "Rated " + "★".repeat(stars))
            else Toasts.show("Couldn't save the rating.")
        }
    }
}

@Composable
fun RatingDialog(song: Song, onDone: () -> Unit) {
    val current = Ratings.rating(song)
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDone,
        title = { Text("Rate “${song.title}”", maxLines = 2, overflow = TextOverflow.Ellipsis) },
        text = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                (1..5).forEach { n ->
                    IconButton(onClick = { Ratings.set(song, n); onDone() }) {
                        Icon(Icons.Rounded.Star, "$n star${if (n == 1) "" else "s"}", tint = if (n <= current) Pool.sand else Pool.ink3, modifier = Modifier.size(32.dp))
                    }
                }
            }
        },
        confirmButton = { if (current > 0) androidx.compose.material3.TextButton(onClick = { Ratings.set(song, 0); onDone() }) { Text("Clear", color = Pool.ink2) } },
        dismissButton = { androidx.compose.material3.TextButton(onClick = onDone) { Text("Cancel", color = Pool.ink2) } },
        containerColor = Pool.surface, titleContentColor = Pool.ink,
    )
}

@Composable
fun MenuItem(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    DropdownMenuItem(text = { Text(text, color = Pool.ink) }, leadingIcon = { Icon(icon, null, tint = Pool.ink2) }, onClick = onClick)
}

/**
 * "Add to playlist": your playlists, with the ones that already have these songs marked and
 * greyed out, so nothing goes in twice. Also makes a new playlist.
 */
@Composable
fun PlaylistPicker(songs: List<Song>, onDone: () -> Unit) {
    val app = TidepoolApp.instance
    val ids = remember(songs) { songs.filterNot { it.isPreview || it.isRadio }.map { it.id }.distinct() }
    var lists by remember { mutableStateOf<List<PlaylistMembership>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    androidx.compose.runtime.LaunchedEffect(ids) {
        runCatching { Playlists.membership(ids) }
            .onSuccess { lists = it }
            .onFailure {
                // Offline or an older server: fall back to the plain list.
                failed = true
                lists = runCatching { app.library.playlists() }.getOrDefault(emptyList())
                    .filter { it.editableBy(app.prefs.me.value?.username) }
                    .map { PlaylistMembership(it.id, it.name, it.songCount ?: 0, it.coverArt) }
            }
    }
    val inSome = lists.orEmpty().filter { it.contains.isNotEmpty() }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Add to playlist") },
        text = {
            Column {
                androidx.compose.material3.OutlinedTextField(newName, { newName = it }, label = { Text("New playlist") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (ids.size == 1 && inSome.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Text("Already in ${inSome.joinToString(", ") { it.name }}.", color = Pool.ink2, fontSize = 13.sp)
                }
                Spacer(Modifier.height(8.dp))
                if (lists == null) Box(Modifier.fillMaxWidth().height(120.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Pool.glass) }
                androidx.compose.foundation.lazy.LazyColumn(Modifier.height(300.dp)) {
                    val all = lists.orEmpty()
                    items(all.size) { i ->
                        val p = all[i]
                        val full = p.contains.size >= ids.size && ids.isNotEmpty()
                        val some = p.contains.isNotEmpty() && !full
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                                .clickable(enabled = !full) {
                                    scope.launch { Toasts.show(Playlists.add(songs, p.id, p.name, if (failed) null else p.contains)) }
                                    onDone()
                                }
                                .padding(vertical = 8.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Artwork(navArt(p.coverArt), 44.dp, shape = RoundedCornerShape(8.dp))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(p.name, color = if (full) Pool.ink3 else Pool.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    when {
                                        full -> if (ids.size == 1) "Already in this playlist" else "All already in this playlist"
                                        some -> "${p.contains.size} of ${ids.size} already here"
                                        else -> "${p.songCount} songs"
                                    },
                                    color = Pool.ink3, fontSize = 12.sp, maxLines = 1,
                                )
                            }
                            if (full) Icon(Icons.Rounded.CheckCircle, "Already added", tint = Pool.glass, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        },
        confirmButton = {
            androidx.compose.material3.TextButton(enabled = newName.isNotBlank(), onClick = {
                val name = newName.trim()
                scope.launch {
                    runCatching { app.library.createPlaylist(name, songs.distinctBy { it.id }) }
                        .onSuccess { Toasts.show("Created $name") }
                        .onFailure { Toasts.show("Couldn't create the playlist.") }
                }
                onDone()
            }) { Text("Create") }
        },
        dismissButton = { androidx.compose.material3.TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

suspend fun addToPlaylist(songs: List<Song>, id: String, name: String) {
    Toasts.show(Playlists.add(songs, id, name))
}

@Composable
fun AlbumCard(album: Album, width: Dp? = 150.dp, modifier: Modifier = Modifier) {
    Column(modifier.then(if (width != null) Modifier.width(width) else Modifier).clickable { Nav.go("album/${album.id}") }) {
        if (width != null) Artwork(navArt(album.coverArt), width, shape = RoundedCornerShape(12.dp))
        else androidx.compose.foundation.layout.BoxWithConstraints { Artwork(navArt(album.coverArt), maxWidth, shape = RoundedCornerShape(12.dp)) }
        Spacer(Modifier.height(6.dp))
        Text(album.name, color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(album.artist ?: "", color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun ArtistCircle(artist: Artist, size: Dp = 100.dp) {
    Column(Modifier.width(size).clickable { Nav.go("artist/${artist.id}") }, horizontalAlignment = Alignment.CenterHorizontally) {
        Artwork(navArt(artist.coverArt), size, shape = CircleShape)
        Spacer(Modifier.height(8.dp))
        Text(artist.name, color = Pool.ink, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun SectionTitle(title: String, onMore: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleLarge, color = Pool.ink, modifier = Modifier.weight(1f))
        if (onMore != null) Text("See all", color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.clickable(onClick = onMore))
    }
}

@Composable
fun StateBox(loading: Boolean = false, error: String? = null, empty: String? = null, retry: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        when {
            loading -> CircularProgressIndicator(color = Pool.glass)
            error != null -> {
                Icon(Icons.Rounded.WifiOff, null, tint = Pool.ink3, modifier = Modifier.size(36.dp))
                Text(error, color = Pool.ink2, textAlign = TextAlign.Center)
                if (retry != null) OutlinedButton(onClick = retry) { Text("Try again", color = Pool.glass) }
            }
            empty != null -> Text(empty, color = Pool.ink2, textAlign = TextAlign.Center)
        }
    }
}

@Composable
fun OfflineBanner() {
    val app = TidepoolApp.instance
    val connected by app.network.connected.collectAsState()
    val offlineOnly by app.prefs.offlineOnly.collectAsState()
    if (!connected || offlineOnly) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).clip(RoundedCornerShape(12.dp)).background(Pool.sand.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Rounded.WifiOff, null, tint = Pool.sand, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Text(if (offlineOnly) "Offline mode. Only downloads play." else "No connection. Downloads still play.", color = Pool.sand, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
fun PillButton(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, filled: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier.height(40.dp).clip(CircleShape).background(if (filled) Pool.glass else Pool.surface2).clickable(onClick = onClick).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = if (filled) Pool.glassInk else Pool.ink, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, color = if (filled) Pool.glassInk else Pool.ink, fontWeight = FontWeight.Bold, fontSize = 14.sp)
    }
}

@Composable
fun Badge(text: String, color: Color = Pool.glass) {
    Text(
        text, color = color, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.4.sp,
        modifier = Modifier.clip(CircleShape).background(color.copy(alpha = 0.14f)).padding(horizontal = 7.dp, vertical = 2.dp),
    )
}

@Composable
fun CircleIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, tint: Color = Pool.ink, description: String? = null, onClick: () -> Unit) {
    Box(Modifier.size(46.dp).clip(CircleShape).background(Pool.surface2.copy(alpha = 0.9f)).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, description, tint = tint, modifier = Modifier.size(22.dp))
    }
}
