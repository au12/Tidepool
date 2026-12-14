package app.tidepool.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeDown
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.Cast
import androidx.compose.material.icons.rounded.CastConnected
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Speaker
import androidx.compose.material.icons.rounded.SpeakerGroup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.mediarouter.media.MediaRouter
import app.tidepool.android.cast.Casting
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.components.ConnectDevices

/** The "Play on" button: lit while the music plays somewhere else. */
@Composable
fun PlayOnButton() {
    val remote by Casting.remoteName.collectAsState()
    var open by remember { mutableStateOf(false) }
    Box(Modifier.size(44.dp).clip(CircleShape).clickable { open = true }, contentAlignment = Alignment.Center) {
        Icon(
            if (remote != null) Icons.Rounded.CastConnected else Icons.Rounded.Cast,
            remote?.let { "Playing on $it" } ?: "Play on a speaker",
            tint = if (remote != null) Pool.glass else Pool.ink.copy(alpha = 0.8f),
        )
    }
    if (open) PlayOnSheet { open = false }
}

/** "Playing on Living Room", under the song while casting. */
@Composable
fun CastLine(fontSize: Int = 13) {
    val remote by Casting.remoteName.collectAsState()
    remote?.let {
        Text("Playing on $it", color = Pool.glass, fontSize = fontSize.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlayOnSheet(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val remote by Casting.remoteName.collectAsState()
    val speakers by Casting.speakers.collectAsState()
    val speakerError by Casting.speakerError.collectAsState()
    val remoteVolume by Casting.remoteVolume.collectAsState()
    val router = remember { MediaRouter.getInstance(ctx) }
    var routes by remember { mutableStateOf(Casting.castRoutes(router)) }

    LaunchedEffect(Unit) { Casting.refreshSpeakers() }
    DisposableEffect(router) {
        val cb = object : MediaRouter.Callback() {
            override fun onRouteAdded(r: MediaRouter, route: MediaRouter.RouteInfo) { routes = Casting.castRoutes(r) }
            override fun onRouteRemoved(r: MediaRouter, route: MediaRouter.RouteInfo) { routes = Casting.castRoutes(r) }
            override fun onRouteChanged(r: MediaRouter, route: MediaRouter.RouteInfo) { routes = Casting.castRoutes(r) }
            override fun onRouteSelected(r: MediaRouter, route: MediaRouter.RouteInfo, reason: Int) { routes = Casting.castRoutes(r) }
        }
        router.addCallback(Casting.castSelector, cb, MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY)
        onDispose { router.removeCallback(cb) }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Pool.surface, contentColor = Pool.ink) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text("Play on", fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))

            TargetRow(Icons.Rounded.PhoneAndroid, "This phone", if (remote == null) "Playing here" else null, remote == null) {
                Casting.playHere(); onDismiss()
            }

            ConnectDevices { onDismiss() }

            remote?.let { name ->
                if (remoteVolume != null) {
                    var v by remember(name) { mutableFloatStateOf((remoteVolume ?: 30).toFloat()) }
                    Header("Volume on $name")
                    Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Rounded.VolumeDown, null, tint = Pool.ink3)
                        Slider(
                            value = v, onValueChange = { v = it }, valueRange = 0f..100f,
                            onValueChangeFinished = { Casting.setVolume(v.toInt()) },
                            colors = SliderDefaults.colors(thumbColor = Pool.glass, activeTrackColor = Pool.glass),
                            modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                        )
                        Icon(Icons.AutoMirrored.Rounded.VolumeUp, null, tint = Pool.ink3)
                    }
                }
            }

            Header("Speakers")
            if (speakers.isEmpty()) {
                Note(speakerError ?: "No speakers yet. An admin can add them in Tidepool on the web: Admin → Speakers.")
            }
            speakers.forEach { d ->
                val busy = d.busy?.takeIf { !it.mine }?.let { "${it.username} is playing here" }
                TargetRow(Icons.Rounded.Speaker, d.name, busy ?: listOf(d.manufacturer, d.model).filter { it.isNotBlank() }.joinToString(" "), remote == d.name) {
                    Casting.playOn(d); onDismiss()
                }
            }
            Note("Receivers and speakers on your network (UPnP/DLNA), like a Denon or Marantz. Tidepool plays to them, so the music keeps going when your phone sleeps or leaves.")

            Header("Google Cast")
            if (routes.isEmpty()) Note("No Chromecasts found on this Wi-Fi.")
            routes.forEach { r ->
                TargetRow(Icons.Rounded.SpeakerGroup, r.name, r.description?.toString(), r.isSelected) {
                    router.selectRoute(r); onDismiss()
                }
            }
            Note("AirPlay only works from Apple devices. Most AirPlay receivers, Denon included, also show up under Speakers.")
        }
    }
}

@Composable
private fun Header(text: String) {
    Text(text.uppercase(), color = Pool.ink3, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 6.dp))
}

@Composable
private fun Note(text: String) {
    Text(text, color = Pool.ink3, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
}

@Composable
private fun TargetRow(icon: ImageVector, title: String, subtitle: String?, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).background(if (selected) Pool.glass.copy(alpha = 0.08f) else Pool.surface).padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(icon, null, tint = if (selected) Pool.glass else Pool.ink2)
        Column(Modifier.weight(1f)) {
            Text(title, color = Pool.ink, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) Text(subtitle, color = Pool.ink3, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (selected) Icon(Icons.Rounded.Check, "Selected", tint = Pool.glass)
    }
}
