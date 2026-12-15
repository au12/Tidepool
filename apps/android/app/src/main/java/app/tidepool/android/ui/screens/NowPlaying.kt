package app.tidepool.android.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.rounded.AllInclusive
import androidx.compose.material.icons.rounded.Bedtime
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.DragHandle
import androidx.compose.material.icons.rounded.Lyrics
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.RepeatOne
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.Player
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Favorites
import app.tidepool.android.core.LyricCueLine
import app.tidepool.android.core.Radio
import app.tidepool.android.core.Toasts
import app.tidepool.android.core.createPlaylist
import app.tidepool.android.core.lyricsEnhanced
import app.tidepool.android.ui.components.QualityDialog
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import app.tidepool.android.core.Song
import app.tidepool.android.core.StructuredLyrics
import app.tidepool.android.downloads.DownloadRecord
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.playback.QueueRow
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.Badge
import app.tidepool.android.ui.components.DownloadDot
import app.tidepool.android.ui.components.SongMenu
import app.tidepool.android.ui.components.BigPlayButton
import app.tidepool.android.ui.components.TideDownloadButton
import app.tidepool.android.ui.components.TideScrubber
import app.tidepool.android.ui.components.artRef
import app.tidepool.android.ui.components.rememberArtColor
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.delay
import app.tidepool.android.cast.Casting

@Composable
fun MiniPlayer(onOpen: () -> Unit) {
    val song by PlayerConnection.current.collectAsState()
    val playing by PlayerConnection.isPlaying.collectAsState()
    val pos by PlayerConnection.position.collectAsState()
    val dur by PlayerConnection.duration.collectAsState()
    Box(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(Pool.surface)
                .clickable(onClick = onOpen)
                .pointerInput(Unit) {
                    var dx = 0f; var dy = 0f
                    detectHorizontalDragGestures(onDragStart = { dx = 0f }, onDragEnd = {
                        if (dx < -80) PlayerConnection.next() else if (dx > 80) PlayerConnection.previous()
                    }) { _, d -> dx += d }
                }
                .pointerInput(Unit) {
                    var dy = 0f
                    detectVerticalDragGestures(onDragStart = { dy = 0f }, onDragEnd = { if (dy < -40) onOpen() }) { _, d -> dy += d }
                },
        ) {
            Row(Modifier.padding(start = 8.dp, end = 4.dp, top = 7.dp, bottom = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                Artwork(song?.artRef(), 42.dp, shape = RoundedCornerShape(9.dp))
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(song?.title ?: "", color = Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val remote by Casting.remoteName.collectAsState()
                    if (remote != null) CastLine() else Text(song?.artistLine ?: "", color = Pool.ink2, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(onClick = { PlayerConnection.toggle() }) {
                    Icon(if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (playing) "Pause" else "Play", tint = Pool.ink, modifier = Modifier.size(30.dp))
                }
                IconButton(onClick = { PlayerConnection.next() }) { Icon(Icons.Rounded.SkipNext, "Next", tint = Pool.ink) }
            }
            Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp).height(2.dp).clip(CircleShape).background(Pool.ink.copy(alpha = 0.1f))) {
                Box(Modifier.fillMaxWidth(if (dur > 0) (pos.toFloat() / dur).coerceIn(0f, 1f) else 0f).height(2.dp).background(Pool.glass))
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}

private enum class Panel { NONE, QUEUE, LYRICS }

@Composable
fun NowPlayingScreen(onClose: () -> Unit) {
    val app = TidepoolApp.instance
    val song by PlayerConnection.current.collectAsState()
    val playing by PlayerConnection.isPlaying.collectAsState()
    val buffering by PlayerConnection.isBuffering.collectAsState()
    val pos by PlayerConnection.position.collectAsState()
    val dur by PlayerConnection.duration.collectAsState()
    val shuffle by PlayerConnection.shuffle.collectAsState()
    val repeat by PlayerConnection.repeat.collectAsState()
    val context by PlayerConnection.context.collectAsState()
    val favs by app.favorites.ids.collectAsState()
    val records by app.downloads.records.collectAsState()
    val progress by app.downloads.progress.collectAsState()
    var panel by remember { mutableStateOf(Panel.NONE) }
    var menu by remember { mutableStateOf(false) }
    val tintTarget = rememberArtColor(song?.artRef())
    val tint by animateColorAsState(tintTarget, tween(600), label = "tint")
    val artScale by animateFloatAsState(if (playing) 1f else 0.86f, spring(dampingRatio = 0.7f), label = "scale")

    Box(
        Modifier
            .fillMaxSize()
            .background(Pool.bgDeep)
            .background(Brush.verticalGradient(0f to tint.copy(alpha = 0.9f), 0.5f to tint.copy(alpha = 0.35f), 1f to Pool.bgDeep))
            .pointerInput(Unit) {
                var dy = 0f
                detectVerticalDragGestures(onDragStart = { dy = 0f }, onDragEnd = { if (dy > 120) onClose() }) { _, d -> dy += d }
            },
    ) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 24.dp)) {
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(Icons.Rounded.KeyboardArrowDown, "Close", tint = Pool.ink, modifier = Modifier.size(30.dp)) }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("PLAYING FROM", color = Pool.ink.copy(alpha = 0.6f), fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp)
                    Text(context ?: song?.album ?: "Tidepool", color = Pool.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Rounded.MoreVert, "More", tint = Pool.ink) }
                    song?.let { SongMenu(it, menu) { menu = false } }
                }
            }

            AnimatedContent(panel, label = "panel", modifier = Modifier.weight(1f)) { p ->
                when (p) {
                    Panel.NONE -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
                        BoxWithConstraints(Modifier.fillMaxWidth().weight(1f, fill = false).aspectRatio(1f, matchHeightConstraintsFirst = true).align(Alignment.CenterHorizontally)) {
                            Artwork(song?.artRef(), minOf(maxWidth, maxHeight), Modifier.scale(artScale).pointerInput(Unit) {
                                var dx = 0f
                                detectHorizontalDragGestures(onDragStart = { dx = 0f }, onDragEnd = { if (dx < -60) PlayerConnection.next() else if (dx > 60) PlayerConnection.previous() }) { _, d -> dx += d }
                            }, shape = RoundedCornerShape(20.dp))
                        }
                        Spacer(Modifier.height(24.dp))
                        SongInfo(song, song?.id in favs, records, onFav = { s -> app.favorites.toggle(s.id, Favorites.Kind.SONG, s) })
                    }
                    Panel.QUEUE -> QueuePanel()
                    Panel.LYRICS -> LyricsPanel(song, pos)
                }
            }

            if (song?.isRadio == true) {
                Row(Modifier.fillMaxWidth().height(48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                    Badge("LIVE", Pool.coral)
                    Spacer(Modifier.width(8.dp))
                    Text("Live radio", color = Pool.ink.copy(alpha = 0.7f), fontSize = 14.sp)
                }
            } else TideScrubber(pos, dur) { PlayerConnection.seek(it) }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                IconButton(onClick = { PlayerConnection.toggleShuffle() }) { Icon(Icons.Rounded.Shuffle, "Shuffle", tint = if (shuffle) Pool.glass else Pool.ink.copy(alpha = 0.6f)) }
                IconButton(onClick = { PlayerConnection.previous() }, modifier = Modifier.size(60.dp)) { Icon(Icons.Rounded.SkipPrevious, "Previous", tint = Pool.ink, modifier = Modifier.size(42.dp)) }
                BigPlayButton(playing, 88.dp, buffering) { PlayerConnection.toggle() }
                IconButton(onClick = { PlayerConnection.next() }, modifier = Modifier.size(60.dp)) { Icon(Icons.Rounded.SkipNext, "Next", tint = Pool.ink, modifier = Modifier.size(42.dp)) }
                IconButton(onClick = { PlayerConnection.cycleRepeat() }) {
                    Icon(if (repeat == Player.REPEAT_MODE_ONE) Icons.Rounded.RepeatOne else Icons.Rounded.Repeat, "Repeat", tint = if (repeat == Player.REPEAT_MODE_OFF) Pool.ink.copy(alpha = 0.6f) else Pool.glass)
                }
            }
            val casting by Casting.remoteName.collectAsState()
            AnimatedVisibility(casting != null) {
                Box(Modifier.padding(top = 10.dp)) { CastCard(onDark = true) }
            }
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                PanelButton(Icons.Rounded.Lyrics, "Lyrics", panel == Panel.LYRICS) { panel = if (panel == Panel.LYRICS) Panel.NONE else Panel.LYRICS }
                SleepButton()
                PlayOnButton()
                val s = song
                if (s != null && !s.isPreview && !s.isRadio) {
                    val r = records[s.id]
                    val p: Float? = when (r?.state) { DownloadRecord.State.DONE -> 1f; null, DownloadRecord.State.FAILED -> null; else -> progress[s.id] ?: 0.05f }
                    TideDownloadButton(p, 36.dp) { if (p == null) app.downloads.download(listOf(s)) else if (p >= 1f) app.downloads.remove(listOf(s.id)) }
                } else Spacer(Modifier.size(36.dp))
                PanelButton(Icons.AutoMirrored.Rounded.QueueMusic, "Queue", panel == Panel.QUEUE) { panel = if (panel == Panel.QUEUE) Panel.NONE else Panel.QUEUE }
            }
        }
    }
}

@Composable
private fun SongInfo(song: Song?, fav: Boolean, records: Map<String, DownloadRecord>, onFav: (Song) -> Unit) {
    val app = TidepoolApp.instance
    val quality = app.streamingQuality
    var artistMenu by remember { mutableStateOf(false) }
    var showQuality by remember { mutableStateOf(false) }
    var radioNow by remember(song?.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(song?.id) {
        val s = song
        if (s != null && s.isRadio) while (true) { radioNow = Radio.now(s.radioId); delay(20_000) }
    }
    val artists = song?.linkedArtists.orEmpty().filter { it.id != null }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(song?.title ?: "Not playing", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box {
                Text(
                    if (song?.isRadio == true) radioNow ?: "Live radio" else song?.artistLine ?: "",
                    fontSize = 18.sp, color = Pool.ink.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clickable(enabled = song?.isRadio != true && (artists.isNotEmpty() || song?.artistId != null)) {
                        when {
                            artists.size > 1 -> artistMenu = true
                            artists.size == 1 -> Nav.go("artist/${artists[0].id}")
                            else -> song?.artistId?.let { Nav.go("artist/$it") }
                        }
                    },
                )
                DropdownMenu(artistMenu, { artistMenu = false }, containerColor = Pool.surface2) {
                    artists.forEach { a -> DropdownMenuItem(text = { Text(a.name) }, onClick = { artistMenu = false; Nav.go("artist/${a.id}") }) }
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (song?.isRadio == true) Badge("LIVE", Pool.coral)
                if (song?.isPreview == true) Badge("PREVIEW", Pool.sand)
                if (song != null && !song.isPreview && !song.isRadio) {
                    Box(Modifier.clip(CircleShape).clickable { showQuality = true }) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            song.qualityLabel?.let { Badge(it, if (song.isHiRes) Pool.sand else Pool.glass) }
                            if (records[song.id]?.state == DownloadRecord.State.DONE) Badge("DOWNLOADED")
                            else if (quality.transcodes(song)) Badge("STREAMING ${quality.label.uppercase()}", Pool.ink2)
                            else if (song.qualityLabel == null) Badge("QUALITY", Pool.ink2)
                        }
                    }
                }
            }
        }
        if (song != null && !song.isPreview && !song.isRadio) {
            IconButton(onClick = { onFav(song) }) {
                Icon(if (fav) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, "Favorite", tint = if (fav) Pool.coral else Pool.ink.copy(alpha = 0.85f), modifier = Modifier.size(28.dp))
            }
        }
    }
    if (showQuality && song != null) QualityDialog(song) { showQuality = false }
}

@Composable
private fun PanelButton(icon: ImageVector, label: String, active: Boolean, onClick: () -> Unit) {
    Box(Modifier.size(44.dp).clip(CircleShape).background(if (active) Pool.glass else Color.Transparent).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = if (active) Pool.glassInk else Pool.ink.copy(alpha = 0.8f))
    }
}

@Composable
private fun SleepButton() {
    val sleepAt by PlayerConnection.sleepAt.collectAsState()
    val endOfSong by PlayerConnection.sleepEndOfSong.collectAsState()
    var menu by remember { mutableStateOf(false) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(sleepAt) { while (sleepAt != null) { now = System.currentTimeMillis(); delay(1000) } }
    Box {
        Box(Modifier.size(44.dp).clip(CircleShape).clickable { menu = true }, contentAlignment = Alignment.Center) {
            val at = sleepAt
            if (at != null) {
                val left = ((at - now) / 1000).coerceAtLeast(0)
                Text("%d:%02d".format(left / 60, left % 60), color = Pool.glass, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            } else Icon(Icons.Rounded.Bedtime, "Sleep timer", tint = if (endOfSong) Pool.glass else Pool.ink.copy(alpha = 0.8f))
        }
        DropdownMenu(menu, { menu = false }, containerColor = Pool.surface2) {
            if (sleepAt != null || endOfSong) DropdownMenuItem(text = { Text("Turn off sleep timer", color = Pool.coral) }, onClick = { PlayerConnection.sleep(null); menu = false })
            DropdownMenuItem(text = { Text("End of this song") }, onClick = { PlayerConnection.sleepAfterThisSong(); menu = false })
            listOf(5, 15, 30, 45, 60, 90).forEach { m -> DropdownMenuItem(text = { Text("$m minutes") }, onClick = { PlayerConnection.sleep(m); menu = false }) }
        }
    }
}

@Composable
private fun QueuePanel() {
    val current by PlayerConnection.current.collectAsState()
    val upNext by PlayerConnection.upNext.collectAsState()
    val all by PlayerConnection.all.collectAsState()
    var saving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val app = TidepoolApp.instance
    if (saving) NamePrompt("Save queue as playlist", onDone = { saving = false }) { name ->
        saving = false
        val songs = all
        scope.launch {
            runCatching { app.library.createPlaylist(name, songs) }
                .onSuccess { Toasts.show("Saved “$name”") }
                .onFailure { Toasts.show("Couldn't save the playlist") }
        }
    }
    val haptics = LocalHapticFeedback.current
    // While a row is being dragged the list is reordered locally; letting go makes one move in the player.
    var rows by remember(upNext) { mutableStateOf(upNext) }
    var dragFrom by remember { mutableStateOf<Int?>(null) }
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = rows.indexOfFirst { rowKey(it) == from.key }
        val b = rows.indexOfFirst { rowKey(it) == to.key }
        if (a >= 0 && b >= 0) {
            rows = rows.toMutableList().apply { add(b, removeAt(a)) }
            haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
        }
    }
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(vertical = 12.dp)) {
        current?.let { c ->
            item(key = "now-label") { Text("Now playing", color = Pool.ink2, fontWeight = FontWeight.Bold, fontSize = 13.sp) }
            item(key = "now") {
                Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Artwork(c.artRef(), 44.dp, shape = RoundedCornerShape(7.dp))
                    Spacer(Modifier.width(12.dp))
                    Column { Text(c.title, color = Pool.glass, fontWeight = FontWeight.SemiBold, maxLines = 1); Text(c.artistLine, color = Pool.ink2, fontSize = 13.sp, maxLines = 1) }
                }
            }
        }
        item(key = "up-next-label") {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 10.dp)) {
                Text("Up next", color = Pool.ink2, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.weight(1f))
                if (all.any { !it.isPreview && !it.isRadio }) IconButton(onClick = { saving = true }) { Icon(Icons.AutoMirrored.Rounded.PlaylistAdd, "Save as playlist", tint = Pool.glass) }
                if (upNext.isNotEmpty()) TextButton(onClick = { PlayerConnection.clearUpNext() }) { Text("Clear", color = Pool.glass) }
            }
        }
        items(rows, key = { rowKey(it) }) { row ->
            ReorderableItem(reorder, key = rowKey(row)) { dragging ->
                val lift by animateFloatAsState(if (dragging) 1f else 0f, label = "lift")
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(Pool.ink.copy(alpha = 0.08f * lift), RoundedCornerShape(10.dp))
                        .clickable { PlayerConnection.jumpTo(row.index) }
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        Icons.Rounded.DragHandle, "Drag to reorder", tint = Pool.ink3,
                        modifier = Modifier
                            .draggableHandle(
                                onDragStarted = {
                                    dragFrom = upNext.indexOfFirst { rowKey(it) == rowKey(row) }
                                    haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                                },
                                onDragStopped = {
                                    val from = dragFrom
                                    val to = rows.indexOfFirst { rowKey(it) == rowKey(row) }
                                    dragFrom = null
                                    if (from != null && from >= 0 && to >= 0 && from != to) {
                                        PlayerConnection.move(upNext[from].index, upNext[to].index)
                                    }
                                    haptics.performHapticFeedback(HapticFeedbackType.GestureEnd)
                                },
                            )
                            .padding(horizontal = 6.dp, vertical = 10.dp)
                            .size(22.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Artwork(row.song.artRef(), 44.dp, shape = RoundedCornerShape(7.dp))
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(row.song.title, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            if (row.autoplay) Icon(Icons.Rounded.AllInclusive, "Autoplay", tint = Pool.ink3, modifier = Modifier.size(14.dp))
                            DownloadDot(row.song.id)
                            Text(row.song.artistLine, color = Pool.ink2, fontSize = 13.sp, maxLines = 1)
                        }
                    }
                    IconButton(onClick = { PlayerConnection.remove(row.index) }) { Icon(Icons.Rounded.Close, "Remove", tint = Pool.ink3) }
                }
            }
        }
    }
}

private fun rowKey(r: QueueRow) = "${r.index}-${r.song.id}"

@Composable
private fun LyricsPanel(song: Song?, positionMs: Long) {
    val app = TidepoolApp.instance
    val data = rememberLoad(song?.id) { if (song == null || song.isPreview || song.isRadio) null to null else app.library.lyricsEnhanced(song) }
    val structured: StructuredLyrics? = data.value?.first
    val plain = data.value?.second
    val cues: List<LyricCueLine> = structured?.cueLine.orEmpty().filter { !it.cue.isNullOrEmpty() }
    val lines = structured?.line.orEmpty()
    val state = rememberLazyListState()
    val ms = positionMs - (structured?.offset ?: 0)
    val active = if (structured?.synced == true) lines.indexOfLast { (it.start ?: 0) <= ms }.coerceAtLeast(0) else -1
    LaunchedEffect(active) { if (active > 1) state.animateScrollToItem((active - 2).coerceAtLeast(0)) }
    when {
        lines.isNotEmpty() -> LazyColumn(Modifier.fillMaxSize(), state = state, contentPadding = PaddingValues(vertical = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            itemsIndexed(lines) { i, l ->
                val seek = Modifier.clickable(enabled = structured?.synced == true) { l.start?.let { PlayerConnection.seek(it.toLong() + (structured?.offset ?: 0)) } }
                val cue = if (i == active) cues.firstOrNull { (it.index ?: -1) == i } ?: cues.firstOrNull { it.index == null && it.start == l.start } else null
                if (cue != null) {
                    // Word-synced: sung words are bright, the rest of the line is dimmed.
                    val text = buildAnnotatedString {
                        cue.cue.orEmpty().forEach { w ->
                            val sung = (w.start ?: 0) <= ms
                            withStyle(SpanStyle(color = if (sung) Pool.ink else Pool.ink.copy(alpha = 0.5f))) { append(w.value) }
                        }
                    }
                    Text(text, fontSize = 26.sp, fontWeight = FontWeight.Bold, modifier = seek)
                } else Text(
                    l.value.ifBlank { "♪" }, fontSize = 26.sp, fontWeight = FontWeight.Bold,
                    color = if (active < 0 || i == active) Pool.ink else Pool.ink.copy(alpha = 0.35f),
                    modifier = seek,
                )
            }
        }
        plain != null -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 24.dp)) { item { Text(plain, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Pool.ink.copy(alpha = 0.9f)) } }
        data.loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Pool.ink) }
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(if (song?.isRadio == true) "Lyrics aren't available for radio." else "No lyrics for this song.", color = Pool.ink.copy(alpha = 0.6f), fontSize = 18.sp) }
    }
}
