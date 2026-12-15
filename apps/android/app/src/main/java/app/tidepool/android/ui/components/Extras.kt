package app.tidepool.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.PlaylistPlay
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PhoneIphone
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.ConnectDevice
import app.tidepool.android.core.Family
import app.tidepool.android.core.FamilyPlaylist
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.Equalizer
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Picks a family playlist (or makes one) for these songs. */
@Composable
fun FamilyPicker(songs: List<Song>, onDone: () -> Unit) {
    var lists by remember { mutableStateOf<List<FamilyPlaylist>>(emptyList()) }
    var newName by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { lists = runCatching { Family.playlists() }.getOrDefault(emptyList()) }
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Add to family playlist") },
        text = {
            Column {
                OutlinedTextField(newName, { newName = it }, label = { Text("New family playlist") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                LazyColumn(Modifier.height(240.dp)) {
                    items(lists.size) { i ->
                        val p = lists[i]
                        Text(p.name, color = Pool.ink, modifier = Modifier.fillMaxWidth().clickable { Family.add(songs, p); onDone() }.padding(vertical = 12.dp))
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = newName.isNotBlank(), onClick = {
                val name = newName.trim()
                scope.launch {
                    runCatching { Family.create(name, songs) }.onSuccess { Toasts.show("Created $name") }.onFailure { Toasts.show(it.message ?: "Couldn't create it.") }
                }
                onDone()
            }) { Text("Create") }
        },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

/** Multi-select: hold a song to start, tap others to add them. Which rows are picked, by position; unpicking the last one ends it. */
class Selection {
    var on by mutableStateOf(false)
    var picked by mutableStateOf(setOf<Int>())
    fun toggle(i: Int) {
        picked = if (i in picked) picked - i else picked + i
        if (picked.isEmpty()) on = false
    }
    /** Press and hold on row [i]: starts selecting with it, or adds or removes it while selecting. */
    fun hold(i: Int) { if (on) toggle(i) else { on = true; picked = setOf(i) } }
    fun end() { on = false; picked = emptySet() }
    fun songs(all: List<Song>) = picked.sorted().mapNotNull { all.getOrNull(it) }
}

@Composable
fun rememberSelection() = remember { Selection() }

/** The bar along the bottom while songs are selected. */
@Composable
fun SelectionBar(sel: Selection, all: List<Song>) {
    val app = TidepoolApp.instance
    val songs = sel.songs(all)
    var pickPlaylist by remember { mutableStateOf(false) }
    var pickFamily by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(10.dp).clip(RoundedCornerShape(18.dp)).background(Pool.surface2).padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { sel.end() }, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.Close, "Stop selecting", tint = Pool.ink) }
            Text("${songs.size} selected", color = Pool.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).padding(start = 4.dp))
            if (sel.picked.size < all.size) TextButton(onClick = { sel.picked = all.indices.toSet() }) { Text("Select all", color = Pool.glass) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
            BarAction("Play", Icons.Rounded.PlayArrow, songs.isNotEmpty()) { PlayerConnection.play(songs, force = true); sel.end() }
            BarAction("Next", Icons.AutoMirrored.Rounded.PlaylistPlay, songs.isNotEmpty()) { PlayerConnection.playNext(songs); sel.end() }
            BarAction("Queue", Icons.AutoMirrored.Rounded.QueueMusic, songs.isNotEmpty()) { PlayerConnection.append(songs, announce = true); sel.end() }
            BarAction("Playlist", Icons.AutoMirrored.Rounded.PlaylistAdd, songs.isNotEmpty()) { pickPlaylist = true }
            BarAction("Family", Icons.Rounded.Groups, songs.isNotEmpty()) { pickFamily = true }
            BarAction("Favorite", Icons.Rounded.Favorite, songs.isNotEmpty()) {
                val ids = app.favorites.ids.value
                songs.filter { it.id !in ids }.forEach { app.favorites.toggle(it.id, song = it) }
                Toasts.show("Added ${songs.size} to Favorites"); sel.end()
            }
            BarAction("Download", Icons.Rounded.Download, songs.isNotEmpty()) { app.downloads.download(songs); sel.end() }
        }
    }
    if (pickPlaylist) PlaylistPicker(songs) { pickPlaylist = false; sel.end() }
    if (pickFamily) FamilyPicker(songs) { pickFamily = false; sel.end() }
}

@Composable
private fun BarAction(label: String, icon: ImageVector, enabled: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.clip(RoundedCornerShape(10.dp)).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 4.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, label, tint = if (enabled) Pool.ink else Pool.ink3, modifier = Modifier.size(22.dp))
        Text(label, color = if (enabled) Pool.ink2 else Pool.ink3, fontSize = 10.sp)
    }
}

/** "Replace your queue?" when a new album would wipe a queue the person built. */
@Composable
fun ReplaceQueueDialog() {
    val pending by PlayerConnection.pendingReplace.collectAsState()
    val upNext by PlayerConnection.upNext.collectAsState()
    if (pending == null) return
    AlertDialog(
        onDismissRequest = { PlayerConnection.resolvePendingReplace(PlayerConnection.ReplaceChoice.CANCEL) },
        containerColor = Pool.surface,
        title = { Text("Replace your queue?") },
        text = { Text("You've lined up ${upNext.size} songs. Playing this will replace them.", color = Pool.ink2) },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                TextButton(onClick = { PlayerConnection.resolvePendingReplace(PlayerConnection.ReplaceChoice.REPLACE) }) { Text("Replace queue", color = Pool.coral) }
                TextButton(onClick = { PlayerConnection.resolvePendingReplace(PlayerConnection.ReplaceChoice.ADD) }) { Text("Add to queue instead", color = Pool.glass) }
                TextButton(onClick = { PlayerConnection.resolvePendingReplace(PlayerConnection.ReplaceChoice.CANCEL) }) { Text("Cancel", color = Pool.ink2) }
            }
        },
    )
}

/** Everything about the file that's playing and how it reaches you. */
@Composable
fun QualityDialog(song: Song, onDone: () -> Unit) {
    val app = TidepoolApp.instance
    val eq by Equalizer.state.collectAsState()
    val local = app.downloads.localFile(song.id) != null
    val q = app.streamingQuality
    val rows = listOfNotNull(
        song.suffix?.let { "Format" to it.uppercase() },
        song.bitDepth?.takeIf { it > 0 }?.let { "Bit depth" to "$it-bit" },
        song.samplingRate?.takeIf { it > 0 }?.let { "Sample rate" to "%.1f kHz".format(it / 1000.0).replace(".0 kHz", " kHz") },
        song.bitRate?.takeIf { it > 0 }?.let { "Bitrate" to "$it kbps" },
        "Source" to if (local) "Saved on this phone" else "Streaming from Navidrome",
        "Playing as" to if (local) "Download" else if (q.transcodes(song)) q.label else "Original (untouched)",
        "Volume leveling" to app.prefs.replayGain.value.label,
        song.replayGain?.let { it.trackGain ?: it.albumGain }?.let { "ReplayGain" to "%+.1f dB".format(it) },
        "Equalizer" to if (eq.enabled) eq.profile else "Off",
    )
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Audio quality") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                rows.forEach { (k, v) ->
                    Row { Text(k, color = Pool.ink2, modifier = Modifier.weight(1f)); Text(v, color = Pool.ink) }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDone) { Text("Done") } },
    )
}

/** Your other devices with Tidepool open: what they play, their controls, and hand-off. */
@Composable
fun ConnectDevices(onMoved: () -> Unit) {
    val app = TidepoolApp.instance
    val devices by app.connect.devices.collectAsState()
    val hasQueue by PlayerConnection.hasQueue.collectAsState()
    LaunchedEffect(Unit) {
        while (true) { app.connect.refreshDevices(); delay(4000) }
    }
    val others = app.connect.others(devices)
    if (others.isEmpty()) return
    Text("Your devices", color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 4.dp))
    others.forEach { d -> DeviceRow(d, hasQueue, onMoved) }
}

@Composable
private fun DeviceRow(d: ConnectDevice, hasQueue: Boolean, onMoved: () -> Unit) {
    val app = TidepoolApp.instance
    val playing = d.state?.playing == true
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                when (d.kind) { "ios" -> Icons.Rounded.PhoneIphone; "android" -> Icons.Rounded.Smartphone; "mac" -> Icons.Rounded.Computer; else -> Icons.Rounded.Language },
                null, tint = if (playing) Pool.glass else Pool.ink2,
            )
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(d.name, color = Pool.ink)
                val s = d.state?.song
                Text(
                    if (s != null) "${if (playing) "Playing" else "Paused"} · ${s.title} · ${s.artistLine}" else "Nothing playing",
                    color = Pool.ink3, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (d.state?.song != null) {
                IconButton(onClick = { app.connect.send("previous", d.id) }) { Icon(Icons.Rounded.SkipPrevious, "Previous", tint = Pool.ink) }
                IconButton(onClick = { app.connect.send("toggle", d.id) }) { Icon(if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, "Play or pause", tint = Pool.ink) }
                IconButton(onClick = { app.connect.send("next", d.id) }) { Icon(Icons.Rounded.SkipNext, "Next", tint = Pool.ink) }
                Spacer(Modifier.weight(1f))
                OutlinedButton(onClick = { app.connect.transfer(d.id, app.connect.deviceId); onMoved() }) { Text("Play here", color = Pool.glass) }
            } else Spacer(Modifier.weight(1f))
            if (hasQueue) {
                Spacer(Modifier.width(8.dp))
                OutlinedButton(onClick = { app.connect.transfer(app.connect.deviceId, d.id); onMoved() }) { Text("Send there", color = Pool.glass) }
            }
        }
    }
}
