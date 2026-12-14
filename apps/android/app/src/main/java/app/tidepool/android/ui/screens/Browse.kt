package app.tidepool.android.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DragHandle
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import android.net.Uri
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Toasts
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.components.AlbumCard
import app.tidepool.android.ui.components.StateBox
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** Every genre in the library. */
@Composable
fun GenresScreen() {
    val app = TidepoolApp.instance
    val data = rememberLoad(Unit) { app.library.genres().filter { it.value.isNotBlank() }.sortedBy { it.value.lowercase() } }
    var filter by remember { mutableStateOf("") }
    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar("Genres")
            OutlinedTextField(filter, { filter = it }, placeholder = { Text("Filter genres") }, singleLine = true, shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp))
            LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                val list = data.value.orEmpty().filter { filter.isBlank() || it.value.contains(filter, ignoreCase = true) }
                items(list, key = { it.value }) { g ->
                    Row(Modifier.fillMaxWidth().clickable { Nav.go("genre/${Uri.encode(g.value)}") }.padding(horizontal = 20.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(g.value, color = Pool.ink, modifier = Modifier.weight(1f))
                        g.albumCount?.let { Text("$it album${if (it == 1) "" else "s"}", color = Pool.ink3, fontSize = 13.sp) }
                    }
                }
                if (data.value == null) item { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
                else if (list.isEmpty()) item { StateBox(empty = "No genres yet.") }
            }
        }
    }
}

/** One genre: shuffle it, or pick an album. */
@Composable
fun GenreScreen(name: String) {
    val app = TidepoolApp.instance
    val data = rememberLoad(name) { app.library.albumsByGenre(name) }
    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar(name)
            LazyVerticalGrid(GridCells.Adaptive(150.dp), contentPadding = PaddingValues(20.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Row(
                        Modifier.clip(CircleShape).background(Pool.glass).clickable {
                            app.scope.launch {
                                val songs = runCatching { app.library.songsByGenre(name, 300) }.getOrElse { Toasts.show(it.message ?: "Couldn't shuffle."); return@launch }
                                if (songs.isEmpty()) Toasts.show("Nothing to shuffle in $name.") else PlayerConnection.play(songs, shuffle = true, context = "Genre · $name", force = true)
                            }
                        }.padding(horizontal = 20.dp).height(46.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Rounded.Shuffle, null, tint = Pool.glassInk)
                        Text("  Shuffle $name", color = Pool.glassInk, fontWeight = FontWeight.Bold)
                    }
                }
                items(data.value.orEmpty(), key = { it.id }) { AlbumCard(it, width = null) }
                if (data.value == null) item(span = { GridItemSpan(maxLineSpan) }) { StateBox(loading = data.loading, error = data.error, retry = data.reload) }
            }
        }
    }
}

/** Drag Home's rails into the order you like; switch off the ones you don't want. */
@Composable
fun HomeSectionsScreen() {
    val app = TidepoolApp.instance
    val saved by app.prefs.homeSections.collectAsState()
    var rows by remember(saved) { mutableStateOf(HomeSections.entries(saved)) }
    val haptics = LocalHapticFeedback.current
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = rows.indexOfFirst { it.first == from.key }
        val b = rows.indexOfFirst { it.first == to.key }
        if (a >= 0 && b >= 0) {
            rows = rows.toMutableList().apply { add(b, removeAt(a)) }
            haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
        }
    }
    PoolBackground(tint = Pool.glass, strength = 0.08f) {
        Column {
            TopBar("Home sections")
            Text("Drag the handles to change the order on Home.", color = Pool.ink3, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)) {
                items(rows, key = { it.first }) { row ->
                    ReorderableItem(reorder, key = row.first) { dragging ->
                        val lift by animateFloatAsState(if (dragging) 1f else 0f, label = "lift")
                        Row(
                            Modifier.fillMaxWidth().background(Pool.ink.copy(alpha = 0.08f * lift), RoundedCornerShape(10.dp)).padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                Icons.Rounded.DragHandle, "Drag to reorder", tint = Pool.ink3,
                                modifier = Modifier.draggableHandle(
                                    onDragStarted = { haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
                                    onDragStopped = { app.prefs.setHomeSections(HomeSections.encode(rows)) },
                                ).padding(12.dp),
                            )
                            Text(HomeSections.title(row.first), color = Pool.ink, modifier = Modifier.weight(1f))
                            Switch(row.second, { on ->
                                rows = rows.map { if (it.first == row.first) it.first to on else it }
                                app.prefs.setHomeSections(HomeSections.encode(rows))
                            }, colors = SwitchDefaults.colors(checkedTrackColor = Pool.glass, checkedThumbColor = Pool.glassInk), modifier = Modifier.padding(end = 12.dp))
                        }
                    }
                }
            }
        }
    }
}
