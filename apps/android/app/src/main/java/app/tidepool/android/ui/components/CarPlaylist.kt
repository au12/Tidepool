package app.tidepool.android.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Playlist
import app.tidepool.android.core.setCarPlaylist
import app.tidepool.android.ui.theme.Pool

/** Picks where Android Auto's one-tap "Add to playlist" puts the playing song. */
@Composable
fun CarPlaylistDialog(onDone: () -> Unit) {
    val app = TidepoolApp.instance
    val me by app.prefs.me.collectAsState()
    val current = me?.prefs?.carPlaylistId
    var lists by remember { mutableStateOf<List<Playlist>>(emptyList()) }
    LaunchedEffect(Unit) {
        lists = runCatching { app.library.playlists() }.getOrDefault(emptyList()).filter { it.editableBy(app.prefs.me.value?.username) }
    }
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = Pool.surface,
        title = { Text("Car playlist") },
        text = {
            Column {
                Text("Android Auto's Add to playlist button puts the song playing here. Add one of its songs to another playlist and it leaves this one.", color = Pool.ink2, fontSize = 13.sp)
                LazyColumn(Modifier.height(320.dp)) {
                    item { Choice("Make one when I first use it", current == null) { app.addresses.setCarPlaylist(null); onDone() } }
                    lists.forEach { p ->
                        item { Choice(p.name, current == p.id) { app.addresses.setCarPlaylist(p.id); onDone() } }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDone) { Text("Done") } },
    )
}

@Composable
private fun Choice(label: String, on: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Pool.ink, modifier = Modifier.weight(1f))
        if (on) Icon(Icons.Rounded.Check, null, tint = Pool.glass)
    }
}
