package app.tidepool.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.DownloadForOffline
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.TPBrowseLink
import app.tidepool.android.playback.PlayerConnection
import app.tidepool.android.ui.Nav
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.ThemeState
import kotlinx.coroutines.launch

// The building blocks of the web player's phone layout, so the app reads the same:
// the Tidepool bar with the account button, big page titles, shelves, the hero "dial", pills and round actions.

/** The page's big title, like the web's headings ("Library", "Search"). */
@Composable
fun PageTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, color = Pool.ink, fontSize = 36.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.6).sp, lineHeight = 40.sp,
        modifier = modifier.fillMaxWidth().padding(horizontal = 16.dp))
}

/** A shelf's title, with "See all" (or another action) on the right. */
@Composable
fun ShelfHeader(title: String, action: String = "See all", onAction: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = Pool.ink, fontSize = 22.sp, fontWeight = FontWeight.Bold, maxLines = 2, modifier = Modifier.weight(1f))
        if (onAction != null) Text(action, color = Pool.glass, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onAction).padding(start = 12.dp, top = 4.dp, bottom = 4.dp))
    }
}

/** A titled row of cards that scrolls sideways. */
@Composable
fun Shelf(title: String, action: String = "See all", onAction: (() -> Unit)? = null, content: LazyListScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ShelfHeader(title, action, onAction)
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), content = content)
    }
}

/** The theme's hero colours, the same as the web's `--hero`. */
private fun heroStops(): List<Color> = when (ThemeState.current.id) {
    "midnight" -> listOf(Color(0xFF313745), Color(0xFF1A1D24), Color(0xFF101115))
    "classic" -> listOf(Color(0xFF2C8A8A), Color(0xFF0F4A55), Color(0xFF08303A))
    else -> listOf(Color(0xFF3F6CF5), Color(0xFF1534B8), Color(0xFF0A1B6B))
}

/** The hero gradient with fine diagonal lines, like the web's "dial" cards. White text goes on top. */
fun Modifier.dial(radius: Dp = 28.dp): Modifier = this
    .clip(RoundedCornerShape(radius))
    .background(Brush.radialGradient(heroStops(), center = Offset(150f, 0f), radius = 1400f))
    .drawBehind {
        val step = 10.dp.toPx()
        val stroke = 2.dp.toPx()
        var x = -size.height
        while (x < size.width + size.height) {
            drawLine(Color.White.copy(alpha = 0.05f), Offset(x, size.height), Offset(x + size.height * 0.47f, 0f), strokeWidth = stroke)
            x += step
        }
    }

/** The web's rounded buttons: Play (lume), Dive in (glass), quiet ones, and the see-through ones on a hero. */
enum class PillStyle { Lume, Glass, Quiet, OnHero }

@Composable
fun WebPill(text: String, icon: ImageVector? = null, style: PillStyle = PillStyle.Quiet, height: Dp = 44.dp, onClick: () -> Unit) {
    val (bg, fg) = when (style) {
        PillStyle.Lume -> Pool.lume to Pool.lumeInk
        PillStyle.Glass -> Pool.glass to Pool.glassInk
        PillStyle.Quiet -> Pool.surface2 to Pool.ink
        PillStyle.OnHero -> Color.White.copy(alpha = 0.14f) to Color.White
    }
    val ring = when (style) {
        PillStyle.Quiet -> Pool.lineStrong
        PillStyle.OnHero -> Color.White.copy(alpha = 0.3f)
        else -> Color.Transparent
    }
    Row(
        Modifier.height(height).clip(CircleShape).background(bg).border(1.dp, ring, CircleShape).clickable(onClick = onClick).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, tint = fg, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = fg, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 1)
    }
}

/** A round icon button, like the row under an album's Play and Shuffle. */
@Composable
fun RoundAction(icon: ImageVector, label: String, tint: Color = Pool.ink, size: Dp = 44.dp, onClick: () -> Unit) {
    Box(Modifier.size(size).clip(CircleShape).background(Pool.surface2).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = tint, modifier = Modifier.size(20.dp))
    }
}

/** A small rounded label ("Album", "FLAC", "Electronic", "Private"). */
@Composable
fun Chip(text: String, icon: ImageVector? = null, tint: Color = Pool.ink2) {
    Row(Modifier.clip(CircleShape).background(Pool.surface2).padding(horizontal = 8.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) { Icon(icon, null, tint = tint, modifier = Modifier.size(11.dp)); Spacer(Modifier.width(4.dp)) }
        Text(text, color = tint, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

private val genreHues = listOf(0xFF2F8F83, 0xFFB65C8C, 0xFFC27B3A, 0xFF4B6FD1, 0xFF7A5BC9, 0xFF3F9A5C, 0xFFC4504A, 0xFF2A7AA0)

/** A genre or mood tile, coloured like the web's. */
@Composable
fun GenreTile(link: TPBrowseLink, index: Int, modifier: Modifier = Modifier) {
    val hue = Color(genreHues[index % genreHues.size])
    Box(
        modifier.heightIn(min = 80.dp).clip(RoundedCornerShape(16.dp))
            .background(Brush.linearGradient(listOf(hue, lerp(hue, Color(0xFF06222B), 0.45f))))
            .clickable { Nav.go("browse/${android.net.Uri.encode(link.path)}/${android.net.Uri.encode(link.title)}") }
            .padding(start = 16.dp, end = 12.dp, bottom = 12.dp, top = 12.dp),
        contentAlignment = Alignment.BottomStart,
    ) {
        Text(link.title, color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 2)
    }
}

/** Two columns of genre tiles (for use inside a LazyColumn item). */
@Composable
fun GenreGrid(links: List<TPBrowseLink>) {
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        links.chunked(2).forEachIndexed { row, pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                pair.forEachIndexed { i, l -> GenreTile(l, row * 2 + i, Modifier.weight(1f).height(80.dp)) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

// MARK: The bar along the top

/** The Tidepool bar on the four tab pages: the mark and name on the left, the account button on the right. */
@Composable
fun TidepoolBar() {
    var account by remember { mutableStateOf(false) }
    val me by TidepoolApp.instance.prefs.me.collectAsState()
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        TidepoolMark(Modifier.size(28.dp))
        Spacer(Modifier.width(8.dp))
        Text("Tidepool", color = Pool.ink, fontSize = 21.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp, modifier = Modifier.weight(1f))
        val letter = (me?.name ?: me?.username ?: "?").take(1).uppercase()
        Box(
            Modifier.size(34.dp).clip(CircleShape).background(Pool.surface2).border(1.dp, Pool.lineStrong, CircleShape).clickable { account = true },
            contentAlignment = Alignment.Center,
        ) { Text(letter, color = Pool.glass, fontWeight = FontWeight.Bold, fontSize = 15.sp) }
    }
    if (account) AccountSheet { account = false }
}

/** Account and settings, from the avatar: the same places as the web's account sheet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountSheet(onDone: () -> Unit) {
    val app = TidepoolApp.instance
    val me by app.prefs.me.collectAsState()
    var confirm by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDone, containerColor = Pool.bg) {
        Column(Modifier.padding(horizontal = 22.dp).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text(me?.name ?: "", color = Pool.ink, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Text("Signed in with Navidrome as ${me?.username ?: ""}", color = Pool.ink2, fontSize = 14.sp)
            Spacer(Modifier.height(12.dp))
            AccountItem("Settings", Icons.Rounded.Settings) { onDone(); Nav.go("settings") }
            AccountItem("Downloads", Icons.Rounded.DownloadForOffline) { onDone(); Nav.go("downloads") }
            AccountItem("On its way", Icons.Rounded.Inbox) { onDone(); Nav.go("requests") }
            AccountItem("Family", Icons.Rounded.Groups) { onDone(); Nav.go("family") }
            AccountItem("Radio", Icons.Rounded.Radio) { onDone(); Nav.go("radio") }
            HorizontalDivider(color = Pool.line, modifier = Modifier.padding(vertical = 6.dp))
            AccountItem("Sign out", Icons.AutoMirrored.Rounded.Logout, tint = Pool.coral) { confirm = true }
        }
    }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        containerColor = Pool.surface,
        title = { Text("Sign out of Tidepool?") },
        text = { Text("Your downloads stay on this phone.", color = Pool.ink2) },
        confirmButton = {
            TextButton(onClick = {
                confirm = false
                onDone()
                PlayerConnection.stopAndClear()
                val api = app.api
                app.scope.launch(kotlinx.coroutines.Dispatchers.IO) { runCatching { api.raw(api.request(api.url("/api/auth/logout"), "POST", "{}")) } }
                app.prefs.signOut()
            }) { Text("Sign out", color = Pool.coral) }
        },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel", color = Pool.ink2) } },
    )
}

@Composable
private fun AccountItem(title: String, icon: ImageVector, tint: Color = Pool.glass, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().height(50.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Text(title, color = if (tint == Pool.coral) Pool.coral else Pool.ink, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
    }
}

// MARK: Detail pages

/**
 * The top of an album, artist or playlist page, like the web's: big art, what it is, the title,
 * who made it, a line of facts, then the buttons.
 */
@Composable
fun WebDetailHeader(
    art: ArtRef?,
    kind: String,
    title: String,
    subtitle: String? = null,
    onSubtitle: (() -> Unit)? = null,
    meta: String? = null,
    chips: List<String> = emptyList(),
    lockChip: String? = null,
    round: Boolean = false,
    actions: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Artwork(art, 250.dp, shape = if (round) CircleShape else RoundedCornerShape(16.dp))
        Spacer(Modifier.height(14.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(kind, color = Pool.ink2, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            if (lockChip != null) Chip(lockChip, Icons.Rounded.Lock)
            chips.forEachIndexed { i, c -> Chip(c, tint = if (i == 0) Pool.glass else Pool.ink2) }
        }
        Spacer(Modifier.height(6.dp))
        Text(title, color = Pool.ink, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 34.sp, textAlign = TextAlign.Center,
            maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 24.dp))
        if (subtitle != null) {
            Spacer(Modifier.height(4.dp))
            Text(subtitle, color = Pool.ink, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 24.dp).then(if (onSubtitle != null) Modifier.clickable(onClick = onSubtitle) else Modifier))
        }
        if (meta != null) {
            Spacer(Modifier.height(4.dp))
            Text(meta, color = Pool.ink2, fontSize = 14.sp)
        }
        Spacer(Modifier.height(16.dp))
        actions()
    }
}
