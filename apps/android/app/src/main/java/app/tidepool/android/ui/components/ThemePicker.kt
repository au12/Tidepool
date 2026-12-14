package app.tidepool.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.ui.theme.Palette
import app.tidepool.android.ui.theme.Palettes
import app.tidepool.android.ui.theme.Pool

/** Theme cards drawn in each theme's own colours, like the web's Settings. */
@Composable
fun ThemePicker(selected: String, onPick: (String) -> Unit) {
    val choices = listOf("system" to "Match phone") + Palettes.all.map { it.id to it.label }
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        choices.forEach { (id, label) ->
            item {
                val on = selected == id
                Column(
                    Modifier
                        .width(104.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .border(2.dp, if (on) Pool.glass else Pool.line, RoundedCornerShape(16.dp))
                        .clickable(role = Role.RadioButton) { onPick(id) }
                        .semantics { this.selected = on },
                ) {
                    if (id == "system") {
                        Row(Modifier.fillMaxWidth().height(72.dp)) {
                            Box(Modifier.weight(1f).fillMaxHeight()) { Mini(Palettes.samurai) }
                            Box(Modifier.weight(1f).fillMaxHeight()) { Mini(Palettes.steel) }
                        }
                    } else {
                        Box(Modifier.fillMaxWidth().height(72.dp)) { Mini(Palettes.all.first { it.id == id }) }
                    }
                    Text(
                        label,
                        color = if (on) Pool.glass else Pool.ink,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun Mini(p: Palette) {
    Column(Modifier.fillMaxWidth().fillMaxHeight().background(p.bg).padding(8.dp), verticalArrangement = Arrangement.SpaceBetween) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(18.dp).clip(RoundedCornerShape(4.dp)).background(p.art))
            Spacer(Modifier.width(6.dp))
            Column {
                Box(Modifier.width(30.dp).height(4.dp).clip(CircleShape).background(p.ink))
                Spacer(Modifier.height(3.dp))
                Box(Modifier.width(20.dp).height(3.dp).clip(CircleShape).background(p.ink3))
            }
        }
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(p.surface2).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(p.glass))
            Spacer(Modifier.width(4.dp))
            Box(Modifier.width(22.dp).height(3.dp).clip(CircleShape).background(p.ink2))
            Spacer(Modifier.weight(1f))
            Box(Modifier.size(6.dp).clip(CircleShape).background(p.coral))
        }
    }
}
