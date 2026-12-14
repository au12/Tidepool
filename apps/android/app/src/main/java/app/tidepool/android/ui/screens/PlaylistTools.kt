package app.tidepool.android.ui.screens

import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.DirectionsCar
import androidx.compose.material.icons.rounded.DragHandle
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.FilterNone
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Playlist
import app.tidepool.android.core.Playlists
import app.tidepool.android.core.Song
import app.tidepool.android.core.Toasts
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.Artwork
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.components.navArt
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** "In my library" / "Full album": flips between your copy of an album and the whole release on Tidal. */
@Composable
fun AlbumSourceSwitch(onLibrary: Boolean, libraryId: String?, tidalId: String?) {
    if (libraryId == null || tidalId == null) return
    Row(Modifier.clip(CircleShape).background(Pool.surface2.copy(alpha = 0.9f)).padding(3.dp)) {
        listOf(true to "In my library", false to "Full album").forEach { (lib, label) ->
            val on = lib == onLibrary
            Text(
                label, color = if (on) Pool.glassInk else Pool.ink2, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clip(CircleShape).background(if (on) Pool.glass else Pool.surface2.copy(alpha = 0f))
                    .clickable(enabled = !on) { Nav.replace(if (lib) "album/$libraryId" else "discoverAlbum/$tidalId") }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }
    }
}

/** Notes under a playlist's header: smart, the car playlist, and songs that are in it twice. */
@Composable
fun PlaylistNotes(p: Playlist, editable: Boolean, onChanged: () -> Unit) {
    val app = TidepoolApp.instance
    val scope = rememberCoroutineScope()
    val ids = p.entry.orEmpty().map { it.id }
    val dupes = ids.size - ids.toSet().size
    val isCar = app.prefs.carPlaylistId == p.id
    Column(Modifier.padding(horizontal = 20.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (p.isSmart) Note(Icons.Rounded.AutoAwesome, "Smart playlist. Navidrome fills it from its rules; change them in Tidepool on the web.")
        if (isCar) Note(Icons.Rounded.DirectionsCar, "Songs you add from the car land here. Add one to another playlist and it leaves this one.")
        if (editable && dupes > 0) {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Pool.surface.copy(alpha = 0.8f)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("${if (dupes == 1) "1 song is" else "$dupes songs are"} in here more than once.", color = Pool.ink, fontSize = 14.sp, modifier = Modifier.weight(1f))
                Text("Remove extras", color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                    modifier = Modifier.clip(CircleShape).clickable { scope.launch { removeDuplicates(p.id, onChanged) } }.padding(6.dp))
            }
        }
    }
}

@Composable
private fun Note(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.Top) {
        Icon(icon, null, tint = Pool.ink2, modifier = Modifier.size(16.dp).padding(top = 2.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, color = Pool.ink2, fontSize = 13.sp)
    }
}

suspend fun removeDuplicates(id: String, onChanged: () -> Unit) {
    runCatching { Playlists.removeDuplicates(id) }
        .onSuccess { n -> Toasts.show(if (n == 0) "No duplicates here" else "Removed $n extra cop${if (n == 1) "y" else "ies"}"); if (n > 0) onChanged() }
        .onFailure { Toasts.show(it.message ?: "Couldn't check for duplicates.") }
}

/** The ⋮ menu on a playlist you can change: edit, check for duplicates, delete. */
@Composable
fun PlaylistMenu(p: Playlist, onChanged: () -> Unit) {
    val app = TidepoolApp.instance
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(Icons.Rounded.MoreVert, "More", tint = Pool.ink) }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem(text = { Text("Edit playlist") }, leadingIcon = { Icon(Icons.Rounded.Edit, null) }, onClick = { open = false; Nav.go("playlistEdit/${p.id}") })
            DropdownMenuItem(text = { Text("Check for duplicates") }, leadingIcon = { Icon(Icons.Rounded.FilterNone, null) }, onClick = { open = false; scope.launch { removeDuplicates(p.id, onChanged) } })
            DropdownMenuItem(text = { Text("Delete playlist", color = Pool.coral) }, leadingIcon = { Icon(Icons.Rounded.Delete, null, tint = Pool.coral) }, onClick = { open = false; confirmDelete = true })
        }
    }
    if (confirmDelete) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("Delete ${p.name}?") },
        text = { Text("The songs stay in your library.") },
        confirmButton = {
            TextButton(onClick = {
                confirmDelete = false
                scope.launch {
                    runCatching { app.api.subsonic<JsonObject>("deletePlaylist", mapOf("id" to p.id)) }
                        .onSuccess { Toasts.show("Deleted ${p.name}"); Nav.back() }
                        .onFailure { Toasts.show("Couldn't delete the playlist.") }
                }
            }) { Text("Delete", color = Pool.coral) }
        },
        dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancel") } },
        containerColor = Pool.surface, titleContentColor = Pool.ink, textContentColor = Pool.ink2,
    )
}

private data class EditRow(val key: Int, val song: Song)

/** Rename a playlist, drag songs into a new order, take songs out. Saved in one go. */
@Composable
fun PlaylistEditScreen(playlistId: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(playlistId) { app.library.playlist(playlistId) }
    val p = data.value
    var name by remember(p) { mutableStateOf(p?.name ?: "") }
    var rows by remember(p) { mutableStateOf(p?.entry.orEmpty().mapIndexed { i, s -> EditRow(i, s) }) }
    var saving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = rows.indexOfFirst { it.key == from.key }
        val b = rows.indexOfFirst { it.key == to.key }
        if (a >= 0 && b >= 0) {
            rows = rows.toMutableList().apply { add(b, removeAt(a)) }
            haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
        }
    }

    fun save() {
        val pl = p ?: return
        saving = true
        scope.launch {
            try {
                val trimmed = name.trim()
                if (trimmed.isNotEmpty() && trimmed != pl.name) app.api.subsonic<JsonObject>("updatePlaylist", mapOf("playlistId" to pl.id, "name" to trimmed))
                val ids = rows.map { it.song.id }
                if (ids != pl.entry.orEmpty().map { it.id }) {
                    // createPlaylist with an id replaces the songs, in this order.
                    app.api.subsonicItems<JsonObject>("createPlaylist", listOf("playlistId" to pl.id) + ids.map { "songId" to it })
                }
                Toasts.show("Saved")
                Nav.back()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Toasts.show(e.message ?: "Couldn't save the playlist.")
            }
            saving = false
        }
    }

    PoolBackground(tint = Pool.glass, strength = 0.12f) {
        Column {
            TopBar("Edit playlist") {
                TextButton(onClick = { save() }, enabled = !saving && p != null && name.isNotBlank()) { Text("Save", color = Pool.glass, fontWeight = FontWeight.Bold) }
            }
            if (p == null) { StateBox(loading = data.loading, error = data.error, retry = data.reload); return@Column }
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 30.dp)) {
                item(key = "name") {
                    OutlinedTextField(
                        name, { name = it }, label = { Text("Name") }, singleLine = true, shape = RoundedCornerShape(14.dp),
                        colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Pool.glass, unfocusedBorderColor = Pool.line, focusedContainerColor = Pool.surface, unfocusedContainerColor = Pool.surface, cursorColor = Pool.glass, focusedTextColor = Pool.ink, unfocusedTextColor = Pool.ink),
                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                    )
                }
                item(key = "hint") { Text("Drag the handles to reorder. Tap × to take a song out.", color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.padding(vertical = 6.dp)) }
                items(rows, key = { it.key }) { row ->
                    ReorderableItem(reorder, key = row.key) { dragging ->
                        val lift by animateFloatAsState(if (dragging) 1f else 0f, label = "lift")
                        Row(
                            Modifier.fillMaxWidth().background(Pool.ink.copy(alpha = 0.08f * lift), RoundedCornerShape(10.dp)).padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                Icons.Rounded.DragHandle, "Drag to reorder", tint = Pool.ink3,
                                modifier = Modifier.draggableHandle(
                                    onDragStarted = { haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
                                    onDragStopped = { haptics.performHapticFeedback(HapticFeedbackType.GestureEnd) },
                                ).padding(horizontal = 6.dp, vertical = 10.dp),
                            )
                            Artwork(navArt(row.song.coverArt), 40.dp, shape = RoundedCornerShape(6.dp))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(row.song.title, color = Pool.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(row.song.artistLine, color = Pool.ink2, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            IconButton(onClick = { rows = rows.filterNot { it.key == row.key } }) { Icon(Icons.Rounded.Close, "Take out", tint = Pool.ink3) }
                        }
                    }
                }
            }
        }
    }
}
