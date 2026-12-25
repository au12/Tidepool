package app.tidepool.android.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.PlaylistAddCheck
import androidx.compose.material.icons.rounded.CheckBox
import androidx.compose.material.icons.rounded.CheckBoxOutlineBlank
import androidx.compose.material.icons.rounded.PlaylistRemove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongPlaylist
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.core.Toasts
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Which playlist dialog is open for a song. */
enum class PlaylistStep { ADD, SHOW, REMOVE }

/**
 * A song menu's playlist entries. Inside a playlist you can change, [removeHere] takes the song
 * straight out of it; anywhere else Remove opens the list of playlists it's on, and only shows when
 * there are any.
 */
@Composable
fun PlaylistMenuItems(song: Song, removeHere: (() -> Unit)?, onStep: (PlaylistStep?) -> Unit) {
    val lists by SongPlaylists.lists.collectAsState()
    LaunchedEffect(Unit) { SongPlaylists.refreshIfStale() }
    MenuItem("Add to playlist", Icons.AutoMirrored.Rounded.PlaylistAdd) { onStep(PlaylistStep.ADD) }
    MenuItem("Show in playlist", Icons.AutoMirrored.Rounded.PlaylistAddCheck) { onStep(PlaylistStep.SHOW) }
    if (removeHere != null) {
        MenuItem("Remove from this playlist", Icons.Rounded.PlaylistRemove) { removeHere(); onStep(null) }
    } else if (SongPlaylists.containing(listOf(song.id), lists.orEmpty(), removable = true).isNotEmpty()) {
        MenuItem("Remove from playlist", Icons.Rounded.PlaylistRemove) { onStep(PlaylistStep.REMOVE) }
    }
}

/** The dialogs behind those entries. [onStep] moves to another one, or closes with null. */
@Composable
fun PlaylistDialogs(song: Song, step: PlaylistStep, onStep: (PlaylistStep?) -> Unit) {
    when (step) {
        PlaylistStep.ADD -> PlaylistPicker(listOf(song)) { onStep(null) }
        PlaylistStep.SHOW -> ShowInPlaylists(song, onStep)
        PlaylistStep.REMOVE -> RemoveFromPlaylists(song) { onStep(null) }
    }
}

/** The playlists a song is on. Tap one to open it, or go on to add it to another or remove it. */
@Composable
private fun ShowInPlaylists(song: Song, onStep: (PlaylistStep?) -> Unit) {
    val lists by SongPlaylists.lists.collectAsState()
    val failed = refreshed()
    val rows = SongPlaylists.containing(listOf(song.id), lists.orEmpty())
    AlertDialog(
        onDismissRequest = { onStep(null) },
        containerColor = Pool.surface,
        title = { Text("Show in playlist") },
        text = {
            Column {
                if (lists == null) Waiting(failed)
                else if (rows.isEmpty()) Text("“${song.title}” isn't on any playlist yet.", color = Pool.ink2)
                LazyColumn(Modifier.heightIn(max = 300.dp)) {
                    items(rows, key = { it.id }) { p ->
                        PlaylistLine(p, p.about, Modifier.clickable {
                            onStep(null)
                            Nav.go(if (p.kind == "family") "familyPlaylist/${p.id}" else "playlist/${p.id}")
                        }) { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = Pool.ink3) }
                    }
                }
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = Pool.line)
                ActionLine(if (rows.isEmpty()) "Add to a playlist" else "Add to another playlist", Icons.AutoMirrored.Rounded.PlaylistAdd) { onStep(PlaylistStep.ADD) }
                if (rows.any { it.removable }) ActionLine("Remove from a playlist", Icons.Rounded.PlaylistRemove) { onStep(PlaylistStep.REMOVE) }
            }
        },
        confirmButton = { TextButton(onClick = { onStep(null) }) { Text("Done") } },
    )
}

/** Your playlists with this song, all checked. Uncheck the ones it should leave. */
@Composable
private fun RemoveFromPlaylists(song: Song, onDone: () -> Unit) {
    val lists by SongPlaylists.lists.collectAsState()
    val failed = refreshed()
    val rows = SongPlaylists.containing(listOf(song.id), lists.orEmpty(), removable = true)
    var unchecked by remember { mutableStateOf(setOf<String>()) }
    val chosen = rows.filter { it.id in unchecked }
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Remove from playlist") },
        text = {
            Column {
                if (lists == null) Waiting(failed)
                else Text(if (rows.isEmpty()) "“${song.title}” isn't on any of your playlists." else "Uncheck the playlists “${song.title}” should leave.", color = Pool.ink2)
                Spacer(Modifier.height(8.dp))
                LazyColumn(Modifier.heightIn(max = 340.dp)) {
                    items(rows, key = { it.id }) { p ->
                        val on = p.id !in unchecked
                        PlaylistLine(
                            p, if (on) p.about else "Will be removed",
                            Modifier.toggleable(on, role = Role.Checkbox) { unchecked = if (it) unchecked - p.id else unchecked + p.id },
                            dimmed = !on,
                        ) { Icon(if (on) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank, null, tint = if (on) Pool.glass else Pool.ink3) }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = chosen.isNotEmpty(), onClick = {
                // Not this dialog's scope: it's gone before the server answers.
                TidepoolApp.instance.scope.launch { Toasts.show(SongPlaylists.remove(listOf(song.id), chosen.map { it.id to it.name })) }
                onDone()
            }) { Text(if (chosen.size > 1) "Remove from ${chosen.size}" else "Remove") }
        },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

/** Checks the list with the server when a dialog opens. True if that failed. */
@Composable
private fun refreshed(): Boolean {
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { SongPlaylists.refresh() } catch (e: CancellationException) { throw e } catch (e: Exception) { failed = true }
    }
    return failed
}

@Composable
private fun Waiting(failed: Boolean) {
    if (failed) Text("Couldn't load your playlists.", color = Pool.ink3)
    else Box(Modifier.fillMaxWidth().height(80.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Pool.glass) }
}

@Composable
private fun PlaylistLine(p: SongPlaylist, note: String, modifier: Modifier, dimmed: Boolean = false, end: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).then(modifier).padding(vertical = 8.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Artwork(navArt(p.coverArt), 44.dp, shape = RoundedCornerShape(8.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(p.name, color = if (dimmed) Pool.ink3 else Pool.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                textDecoration = if (dimmed) TextDecoration.LineThrough else null)
            Text(note, color = Pool.ink3, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        end()
    }
}

@Composable
private fun ActionLine(text: String, icon: ImageVector, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = Pool.ink2, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(12.dp))
        Text(text, color = Pool.ink, fontWeight = FontWeight.SemiBold)
    }
}
