package app.tidepool.android.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.runtime.rememberCoroutineScope
import app.tidepool.android.core.Toasts
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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

/** The icon for a speaker Tidepool plays to: receiver, TV or speaker. */
fun speakerIcon(icon: String?): ImageVector = when (icon) {
    "receiver" -> Icons.Rounded.Radio
    "tv" -> Icons.Rounded.Tv
    else -> Icons.Rounded.Speaker
}

/** While the music plays on a speaker: where, its volume, and a clear way to stop. */
@Composable
fun CastCard(onDark: Boolean = false, onStopped: () -> Unit = {}) {
    val remote by Casting.remoteName.collectAsState()
    val speaker by Casting.remoteSpeaker.collectAsState()
    val remoteVolume by Casting.remoteVolume.collectAsState()
    val name = remote ?: return
    var dragging by remember { mutableStateOf<Float?>(null) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Pool.ink.copy(alpha = if (onDark) 0.1f else 0.06f)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(38.dp).clip(CircleShape).background(if (onDark) Pool.ink.copy(alpha = 0.16f) else Pool.glass), contentAlignment = Alignment.Center) {
                Icon(speaker?.let { speakerIcon(it.icon) } ?: Icons.Rounded.CastConnected, null, tint = if (onDark) Pool.ink else Pool.glassInk, modifier = Modifier.size(20.dp))
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("PLAYING ON", color = Pool.ink.copy(alpha = 0.6f), fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.1.sp)
                Text(name, color = Pool.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(
                Modifier.clip(CircleShape).background(Pool.coral).clickable {
                    val off = speaker?.switchesOff == true
                    Casting.stop()
                    Toasts.show(if (off) "Stopped. $name is switching off." else "Stopped playing on $name.")
                    onStopped()
                }.padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Rounded.Stop, null, tint = Pool.coralInk, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(4.dp))
                Text("Stop", color = Pool.coralInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
        }
        remoteVolume?.let { v ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.AutoMirrored.Rounded.VolumeDown, null, tint = Pool.ink.copy(alpha = 0.6f))
                Slider(
                    value = dragging ?: v.toFloat(),
                    onValueChange = { dragging = it; Casting.setVolume(it.toInt()) },
                    onValueChangeFinished = { dragging = null },
                    valueRange = 0f..100f,
                    colors = SliderDefaults.colors(thumbColor = Pool.glass, activeTrackColor = Pool.glass),
                    modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                )
                Icon(Icons.AutoMirrored.Rounded.VolumeUp, null, tint = Pool.ink.copy(alpha = 0.6f))
            }
        }
    }
}

/** A small pill with the speaker's volume, while the phone's buttons change it. */
@Composable
fun CastVolumePill(modifier: Modifier = Modifier) {
    val flash by Casting.volumeFlash.collectAsState()
    val volume by Casting.remoteVolume.collectAsState()
    val name by Casting.remoteName.collectAsState()
    var show by remember { mutableStateOf(false) }
    LaunchedEffect(flash) {
        if (flash == 0L) return@LaunchedEffect
        show = true
        delay(1500)
        show = false
    }
    AnimatedVisibility(show && name != null, enter = fadeIn(), exit = fadeOut(), modifier = modifier) {
        Row(
            Modifier.clip(CircleShape).background(Pool.surface2).padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.AutoMirrored.Rounded.VolumeUp, null, tint = Pool.glass, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(name ?: "", color = Pool.ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 160.dp))
            Spacer(Modifier.width(10.dp))
            Box(Modifier.width(90.dp).height(4.dp).clip(CircleShape).background(Pool.ink.copy(alpha = 0.15f))) {
                Box(Modifier.fillMaxWidth(((volume ?: 0) / 100f).coerceIn(0f, 1f)).height(4.dp).background(Pool.glass))
            }
            Spacer(Modifier.width(8.dp))
            Text("${volume ?: 0}", color = Pool.ink2, fontSize = 13.sp)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlayOnSheet(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val remote by Casting.remoteName.collectAsState()
    val current by Casting.remoteSpeaker.collectAsState()
    val speakers by Casting.speakers.collectAsState()
    val speakerError by Casting.speakerError.collectAsState()
    val scanning by Casting.scanning.collectAsState()
    val looking by Casting.looking.collectAsState()
    val phoneSpeakers by Casting.phoneSpeakers.collectAsState()
    val airplay by Casting.airplay.collectAsState()
    val airplayOn by Casting.airplayActive.collectAsState()
    val phoneOn by Casting.phoneSpeakerActive.collectAsState()
    val scope = rememberCoroutineScope()
    val router = remember { MediaRouter.getInstance(ctx) }
    var routes by remember { mutableStateOf(Casting.castRoutes(router)) }

    LaunchedEffect(Unit) {
        Casting.refreshSpeakers()
        // The phone looks on its own network too (like Tempus), so nothing needs typing in.
        launch { Casting.lookAround(ctx) }
        Casting.scan()
    }
    LaunchedEffect(Unit) {
        runCatching { Casting.airplayFlow(ctx).collect { Casting.setAirPlayDevices(it) } }
    }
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

            if (remote != null) {
                Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { CastCard(onStopped = onDismiss) }
            }

            TargetRow(Icons.Rounded.PhoneAndroid, "This phone", if (remote == null) "Playing here" else null, remote == null) {
                Casting.playHere(); onDismiss()
            }

            ConnectDevices { onDismiss() }

            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("SPEAKERS AND TVS", color = Pool.ink3, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, modifier = Modifier.weight(1f))
                Row(
                    Modifier.clip(CircleShape).clickable(enabled = !scanning && !looking) {
                        scope.launch { launch { Casting.lookAround(ctx) }; Casting.scan() }
                    }.padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Rounded.Refresh, null, tint = Pool.ink3, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (scanning || looking) "Looking…" else "Look again", color = Pool.ink3, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            speakers.forEach { d ->
                val busy = d.busy?.takeIf { !it.mine }?.let { "${it.username} is playing here" }
                TargetRow(speakerIcon(d.icon), d.name, busy ?: listOf(d.manufacturer, d.model).filter { it.isNotBlank() }.joinToString(" "), current?.id == d.id) {
                    Casting.playOn(d); onDismiss()
                }
            }
            phoneSpeakers.forEach { r ->
                val sub = listOf(r.manufacturer, r.model).filter { it.isNotBlank() }.joinToString(" ").ifBlank { "Speaker" }
                TargetRow(speakerIcon(r.icon), r.name, "$sub · from this phone", phoneOn?.udn == r.udn) {
                    Casting.playOn(r); onDismiss()
                }
            }
            // A receiver that also speaks DLNA is listed once, as the speaker above.
            val dlnaHosts = (speakers.map { it.host } + phoneSpeakers.map { it.host }).filter { it.isNotBlank() }.toSet()
            airplay.filter { it.ip !in dlnaHosts }.forEach { d ->
                TargetRow(Icons.Rounded.Speaker, d.name, if (d.airPlay1Port != null) "AirPlay" else "AirPlay 2 only (not supported from Android yet)", airplayOn?.ip == d.ip) {
                    if (d.airPlay1Port != null) { Casting.playOn(d); onDismiss() }
                    else Toasts.show("${d.name} only accepts AirPlay 2, which Android apps can't send yet.")
                }
            }
            routes.forEach { r ->
                val sub = listOfNotNull("Google Cast", r.description?.toString()?.takeIf { it.isNotBlank() }).joinToString(" · ")
                TargetRow(Icons.Rounded.CastConnected, r.name, sub, r.isSelected) {
                    router.selectRoute(r); onDismiss()
                }
            }
            if (speakers.isEmpty() && routes.isEmpty() && phoneSpeakers.isEmpty() && airplay.isEmpty()) {
                Note(if (scanning || looking) "Looking for speakers…" else speakerError ?: "No speakers found. Make sure they're switched on and on the same Wi-Fi as this phone.")
            }
        }
    }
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
