package app.tidepool.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.triStateToggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.PlaylistAdd
import androidx.compose.material.icons.automirrored.rounded.PlaylistAddCheck
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.PlaylistRemove
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Family
import app.tidepool.android.core.PlaylistEditor
import app.tidepool.android.core.PlaylistEditor.Held
import app.tidepool.android.core.Song
import app.tidepool.android.core.SongPlaylist
import app.tidepool.android.core.SongPlaylists
import app.tidepool.android.core.createPlaylist
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.theme.Pool
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * The Playlists sheet: which playlists some songs are on, and which they could go on. Drawn once, by
 * the root of the app, so it stays open whatever happens to the row or page it was opened from.
 */
object PlaylistSheet {
    val songs = MutableStateFlow<List<Song>?>(null)

    fun open(list: List<Song>) {
        val real = list.filterNot { it.isPreview || it.isRadio }.distinctBy { it.id }
        if (real.isNotEmpty()) songs.value = real
    }

    fun close() { songs.value = null }
}

/**
 * A song menu's playlist entries. They all open the Playlists sheet; Show says where the song already
 * is. Inside a playlist you can change, [removeHere] takes the song straight out of it instead of
 * Remove from playlist, which only shows when there's something to remove.
 */
@Composable
fun PlaylistMenuItems(song: Song, removeHere: (() -> Unit)?, onDismiss: () -> Unit) {
    val lists by SongPlaylists.lists.collectAsState()
    LaunchedEffect(Unit) { SongPlaylists.refreshIfStale(60_000) }
    val on = lists?.filter { song.id in it.songIds }
    val open = { onDismiss(); PlaylistSheet.open(listOf(song)) }
    MenuItem("Add to a playlist", Icons.AutoMirrored.Rounded.PlaylistAdd, onClick = open)
    MenuItem(
        "Show in playlist", Icons.AutoMirrored.Rounded.PlaylistAddCheck,
        hint = when (on?.size) { null -> null; 0 -> "Not on any yet"; 1 -> on[0].name; else -> "${on.size} playlists" }, onClick = open,
    )
    if (removeHere != null) MenuItem("Remove from this playlist", Icons.Rounded.PlaylistRemove, tint = Pool.coral) { onDismiss(); removeHere() }
    else if (on.orEmpty().any { it.removable }) MenuItem("Remove from playlist", Icons.Rounded.PlaylistRemove, onClick = open)
}

/** Shows [PlaylistSheet] when something opened it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaylistSheetHost() {
    val songs by PlaylistSheet.songs.collectAsState()
    val list = songs ?: return
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(onDismissRequest = { PlaylistSheet.close() }, sheetState = sheet, containerColor = Pool.surface, contentColor = Pool.ink) {
        Playlists(list) { then ->
            scope.launch { sheet.hide() }.invokeOnCompletion { PlaylistSheet.close(); then() }
        }
    }
}

@Composable
private fun Playlists(list: List<Song>, onClose: (then: () -> Unit) -> Unit) {
    val app = TidepoolApp.instance
    val editor = remember(list) { PlaylistEditor(list.map { it.id }, app.scope) }
    val lists by SongPlaylists.lists.collectAsState()
    val wanted by editor.wanted.collectAsState()
    val problems by editor.problems.collectAsState()
    var failed by remember { mutableStateOf<String?>(null) }
    var tries by remember { mutableStateOf(0) }
    var find by remember { mutableStateOf("") }
    var making by remember { mutableStateOf(false) }
    var made by remember { mutableStateOf(0) }
    LaunchedEffect(tries) {
        failed = null
        try { SongPlaylists.refresh() } catch (e: CancellationException) { throw e } catch (e: Exception) { failed = SongPlaylists.explain(e) }
    }

    // Rows keep their place while you tap, so nothing jumps away from under a finger.
    val places = remember(list) { Places() }
    val all = lists.orEmpty()
    if (lists != null && wanted.isEmpty() && problems.isEmpty() && made == 0) places.set(all, editor)
    val match = { p: SongPlaylist -> p.name.contains(find.trim(), ignoreCase = true) }
    val on = all.filter { it.id in places.on && match(it) }
    val others = all.filter { it.id !in places.on && it.removable && match(it) }.sortedBy { places.recent.indexOf(it.id) }
    val one = editor.songs.size == 1
    val now = all.count { editor.held(it, wanted) != Held.NONE }

    Column(Modifier.navigationBarsPadding().imePadding().padding(horizontal = 16.dp)) {
        Text("Playlists", color = Pool.ink, fontSize = 24.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 4.dp))
        Text(if (one) list[0].title else "${editor.songs.size} songs", color = Pool.ink2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 4.dp))
        Spacer(Modifier.height(10.dp))
        if (all.size > 8) OutlinedTextField(
            find, { find = it }, placeholder = { Text("Find a playlist") }, singleLine = true, shape = CircleShape,
            leadingIcon = { Icon(Icons.Rounded.Search, null, tint = Pool.ink3) }, modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
        )
        LazyColumn(Modifier.weight(1f, fill = false)) {
            failed?.let { why ->
                item(key = "failed") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(if (lists == null) "Couldn't load your playlists. $why" else why, color = Pool.coral, fontSize = 13.sp, modifier = Modifier.weight(1f).padding(4.dp))
                        TextButton(onClick = { tries++ }) { Text("Try again", color = Pool.glass) }
                    }
                }
            }
            if (lists == null) {
                if (failed == null) item(key = "waiting") { Box(Modifier.fillMaxWidth().height(160.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Pool.glass) } }
                return@LazyColumn
            }
            val row: @Composable (SongPlaylist) -> Unit = { p ->
                val held = editor.held(p, wanted)
                PlaylistRow(
                    p, held,
                    note = when {
                        held == Held.SOME -> "${editor.count(p)} of these ${editor.songs.size} songs · ${p.about}"
                        p.id in wanted -> if (wanted[p.id] == true) "Added" else "Removed"
                        else -> p.about
                    },
                    problem = problems[p.id],
                    onToggle = if (p.removable) ({ editor.toggle(p) }) else null,
                    onOpen = { onClose { Nav.go(p.route(editor.songs.firstOrNull { it in p.songIds } ?: editor.songs.first())) } },
                )
            }
            if (on.isNotEmpty()) {
                item(key = "on") { GroupTitle(if (one) "On these playlists" else "Some are on these playlists") }
                items(on, key = { it.id }) { row(it) }
            } else if (find.isBlank()) {
                // One line either way, so the rows don't move when a playlist gets checked.
                item(key = "none") {
                    val text = when {
                        now == 1 -> "Now on 1 playlist."
                        now > 1 -> "Now on $now playlists."
                        one -> "Not on any playlist yet."
                        else -> "None of these are on a playlist yet."
                    }
                    Text(text, color = Pool.ink2, fontSize = 14.sp, modifier = Modifier.padding(horizontal = 4.dp))
                }
            }
            item(key = "add") { GroupTitle(if (places.on.isNotEmpty()) "Add to another playlist" else "Add to a playlist") }
            if (making) item(key = "making") { NewPlaylistForm(list, onMade = { made++; making = false }, onCancel = { making = false }) }
            else if (find.isBlank()) item(key = "new") {
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { making = true }.height(56.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.width(48.dp), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Add, null, tint = Pool.glass) }
                    Text("New playlist", color = Pool.ink, fontWeight = FontWeight.SemiBold)
                }
            }
            items(others, key = { it.id }) { row(it) }
            if (find.isNotBlank() && on.isEmpty() && others.isEmpty()) item(key = "nothing") { Text("No playlist called “${find.trim()}”.", color = Pool.ink2, modifier = Modifier.padding(4.dp)) }
        }
        Button(
            onClick = { onClose {} }, colors = ButtonDefaults.buttonColors(containerColor = Pool.glass, contentColor = Pool.glassInk),
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 12.dp).height(48.dp),
        ) { Text("Done", fontWeight = FontWeight.Bold) }
    }
}

/** Which playlists were in which group when the sheet opened, and which were used last. */
private class Places {
    var on = emptySet<String>()
        private set
    var recent = emptyList<String>()
        private set

    fun set(all: List<SongPlaylist>, editor: PlaylistEditor) {
        on = all.filter { editor.count(it) > 0 }.map { it.id }.toSet()
        recent = all.sortedWith(compareByDescending<SongPlaylist> { it.changed ?: "" }.thenBy { it.name.lowercase() }).map { it.id }
    }
}

@Composable
private fun GroupTitle(text: String) {
    Text(text, color = Pool.ink3, fontSize = 13.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 4.dp, top = 14.dp, bottom = 4.dp))
}

/** The check adds or removes. The rest of the row opens a playlist the song is on, or adds it to one it isn't. */
@Composable
private fun PlaylistRow(p: SongPlaylist, held: Held, note: String, problem: String?, onToggle: (() -> Unit)?, onOpen: () -> Unit) {
    val opens = held != Held.NONE || onToggle == null
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)), verticalAlignment = Alignment.CenterVertically) {
        if (onToggle != null) {
            val state = when (held) { Held.ALL -> ToggleableState.On; Held.SOME -> ToggleableState.Indeterminate; Held.NONE -> ToggleableState.Off }
            Box(
                Modifier.size(48.dp, 60.dp).triStateToggleable(state, role = Role.Checkbox, onClick = onToggle)
                    .semantics { contentDescription = if (held == Held.ALL) "Remove from ${p.name}" else "Add to ${p.name}" },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.size(26.dp).clip(CircleShape).then(if (held == Held.NONE) Modifier.border(2.dp, Pool.ink3, CircleShape) else Modifier.background(Pool.glass)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (held == Held.ALL) Icon(Icons.Rounded.Check, null, tint = Pool.glassInk, modifier = Modifier.size(18.dp))
                    if (held == Held.SOME) Icon(Icons.Rounded.Remove, null, tint = Pool.glassInk, modifier = Modifier.size(18.dp))
                }
            }
        } else Box(Modifier.size(48.dp, 60.dp), contentAlignment = Alignment.Center) {
            Icon(if (p.kind == "smart") Icons.Rounded.AutoAwesome else Icons.Rounded.Lock, if (p.kind == "smart") "Fills itself from rules" else "Only its owner can change it", tint = Pool.ink3, modifier = Modifier.size(20.dp))
        }
        Row(
            Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = if (opens) "Open ${p.name}" else "Add to ${p.name}", onClick = if (opens) onOpen else onToggle!!).padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (p.coverArt == null && p.kind == "family") Box(Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).background(Pool.glass.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Groups, null, tint = Pool.glass) }
            else Artwork(navArt(p.coverArt), 44.dp, shape = RoundedCornerShape(8.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(p.name, color = Pool.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(problem ?: note, color = if (problem != null) Pool.coral else Pool.ink2, fontSize = 13.sp, maxLines = if (problem != null) 3 else 1, overflow = TextOverflow.Ellipsis)
            }
            if (opens) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = Pool.ink3)
        }
    }
}

@Composable
private fun NewPlaylistForm(songs: List<Song>, onMade: () -> Unit, onCancel: () -> Unit) {
    val app = TidepoolApp.instance
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var family by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    fun make() {
        val n = name.trim()
        if (n.isEmpty() || busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                if (family) Family.create(n, songs) else app.library.createPlaylist(n, songs)
                runCatching { SongPlaylists.refresh() }
                onMade()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                problem = SongPlaylists.explain(e)
                busy = false
            }
        }
    }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Pool.surface2).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            name, { name = it }, label = { Text("New playlist") }, singleLine = true, modifier = Modifier.fillMaxWidth().focusRequester(focus),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { make() }),
        )
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { family = !family }, verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Family playlist", color = Pool.ink, fontWeight = FontWeight.SemiBold)
                Text("Everyone in the family can play it and add songs.", color = Pool.ink2, fontSize = 13.sp)
            }
            Switch(family, { family = it }, colors = SwitchDefaults.colors(checkedTrackColor = Pool.glass))
        }
        problem?.let { Text(it, color = Pool.coral, fontSize = 13.sp) }
        Row {
            Button(onClick = ::make, enabled = name.isNotBlank() && !busy, colors = ButtonDefaults.buttonColors(containerColor = Pool.glass, contentColor = Pool.glassInk)) { Text("Make", fontWeight = FontWeight.Bold) }
            TextButton(onClick = onCancel) { Text("Cancel", color = Pool.ink2) }
        }
    }
}
