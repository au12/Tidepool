package app.tidepool.android.ui.theme

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import app.tidepool.android.TidepoolApp

/**
 * The four Tidepool themes, the same as the web player's: Samurai (deep cobalt, the default),
 * Midnight (near black, for OLED at night), Steel (light) and Tidepool classic (the original teal).
 * "System" pairs Samurai with Steel. The choice is a per-person setting on the server, so it
 * follows you between the web, the phone and the car.
 */
data class Palette(
    val id: String,
    val label: String,
    val light: Boolean,
    val bg: Color,
    val bgDeep: Color,
    val surface: Color,
    val surface2: Color,
    val line: Color,
    val lineStrong: Color,
    val ink: Color,
    val ink2: Color,
    val ink3: Color,
    val glass: Color,
    val glassInk: Color,
    val coral: Color,
    val coralLight: Color,
    val coralDeep: Color,
    val coralInk: Color,
    val sand: Color,
    val lume: Color,
    val lumeInk: Color,
    val art: Color,
)

object Palettes {
    val samurai = Palette(
        id = "samurai", label = "Samurai", light = false,
        bg = Color(0xFF0A1744), bgDeep = Color(0xFF071033), surface = Color(0xFF14245E), surface2 = Color(0xFF1C3077),
        line = Color(0x24A0BEFF), lineStrong = Color(0x42A0BEFF),
        ink = Color(0xFFEEF3FF), ink2 = Color(0xFFB4C2E8), ink3 = Color(0xFF8B9AC8),
        glass = Color(0xFF9FD2FF), glassInk = Color(0xFF061233),
        coral = Color(0xFFFF8A7A), coralLight = Color(0xFFFFA494), coralDeep = Color(0xFFFF6F5E), coralInk = Color(0xFF2B0705),
        sand = Color(0xFFF3D9A6), lume = Color(0xFFE6FBEF), lumeInk = Color(0xFF0A1744), art = Color(0xFF2A4FBF),
    )
    val midnight = Palette(
        id = "midnight", label = "Midnight", light = false,
        bg = Color(0xFF0D0E11), bgDeep = Color(0xFF08090B), surface = Color(0xFF181A1F), surface2 = Color(0xFF22252C),
        line = Color(0x14FFFFFF), lineStrong = Color(0x29FFFFFF),
        ink = Color(0xFFF2F3F5), ink2 = Color(0xFFA8ACB5), ink3 = Color(0xFF80858F),
        glass = Color(0xFFA6F0CD), glassInk = Color(0xFF07140E),
        coral = Color(0xFFFF7A70), coralLight = Color(0xFFFF9A86), coralDeep = Color(0xFFFF6458), coralInk = Color(0xFF2B0705),
        sand = Color(0xFFF3D9A6), lume = Color(0xFFA6F0CD), lumeInk = Color(0xFF07140E), art = Color(0xFF3A3F4A),
    )
    val steel = Palette(
        id = "steel", label = "Steel", light = true,
        bg = Color(0xFFF3F5F8), bgDeep = Color(0xFFE9EDF3), surface = Color(0xFFFFFFFF), surface2 = Color(0xFFEEF1F6),
        line = Color(0x1A0F1E46), lineStrong = Color(0x2E0F1E46),
        ink = Color(0xFF0D1B3E), ink2 = Color(0xFF45537A), ink3 = Color(0xFF5F6B88),
        glass = Color(0xFF1D47C8), glassInk = Color(0xFFFFFFFF),
        coral = Color(0xFFD43F35), coralLight = Color(0xFFE0605A), coralDeep = Color(0xFFB8322A), coralInk = Color(0xFFFFFFFF),
        sand = Color(0xFF9A6B14), lume = Color(0xFF1D47C8), lumeInk = Color(0xFFFFFFFF), art = Color(0xFF3F6CF5),
    )
    val classic = Palette(
        id = "classic", label = "Tidepool classic", light = false,
        bg = Color(0xFF06222B), bgDeep = Color(0xFF041A21), surface = Color(0xFF0D3340), surface2 = Color(0xFF133F4D),
        line = Color(0x1F86EBD4), lineStrong = Color(0x3886EBD4),
        ink = Color(0xFFECF8F5), ink2 = Color(0xFF93B8B8), ink3 = Color(0xFF6B9194),
        glass = Color(0xFF86EBD4), glassInk = Color(0xFF04211C),
        coral = Color(0xFFFF7A70), coralLight = Color(0xFFFF9A86), coralDeep = Color(0xFFFF6458), coralInk = Color(0xFF2B0705),
        sand = Color(0xFFF3D9A6), lume = Color(0xFFEEF8F1), lumeInk = Color(0xFF081466), art = Color(0xFF2C6E7A),
    )
    val all = listOf(samurai, midnight, steel, classic)

    /** "system" (or nothing) follows the phone: Samurai when dark, Steel when light. */
    fun resolve(pref: String?, systemDark: Boolean): Palette =
        all.firstOrNull { it.id == pref } ?: if (systemDark) samurai else steel
}

/** The palette in use. A snapshot state, so every screen redraws when it changes. */
object ThemeState {
    var current by mutableStateOf(Palettes.samurai)
}

/** Colour tokens, named like the web's (glass = accent, coral = love/alert, sand = waiting). */
object Pool {
    private val p get() = ThemeState.current
    val isLight get() = p.light
    val bg get() = p.bg
    val bgDeep get() = p.bgDeep
    val surface get() = p.surface
    val surface2 get() = p.surface2
    val line get() = p.line
    val lineStrong get() = p.lineStrong
    val ink get() = p.ink
    val ink2 get() = p.ink2
    val ink3 get() = p.ink3
    val glass get() = p.glass
    val glassInk get() = p.glassInk
    val coral get() = p.coral
    val coralLight get() = p.coralLight
    val coralDeep get() = p.coralDeep
    val coralInk get() = p.coralInk
    val sand get() = p.sand
    /** Lume white and the navy ink on it, from the app icon (the accent on Steel). */
    val lume get() = p.lume
    val lumeInk get() = p.lumeInk
    val art get() = p.art

    /** Keep art colors in a band that reads well against the background. */
    fun tame(argb: Int): Color {
        var r = ((argb shr 16) and 0xFF).toDouble()
        var g = ((argb shr 8) and 0xFF).toDouble()
        var b = (argb and 0xFF).toDouble()
        val mx = maxOf(r, g, b); val mn = minOf(r, g, b)
        val lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if (mx - mn < 18) return art
        if (lum < 60) { val k = 60 / maxOf(lum, 1.0); r *= k; g *= k; b *= k }
        if (lum > 200) { val k = 200 / lum; r *= k; g *= k; b *= k }
        return Color((r.coerceAtMost(255.0) / 255).toFloat(), (g.coerceAtMost(255.0) / 255).toFloat(), (b.coerceAtMost(255.0) / 255).toFloat())
    }
}

private val display = FontFamily.SansSerif

private val typography = Typography(
    displaySmall = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 34.sp, letterSpacing = (-0.5).sp),
    headlineMedium = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, letterSpacing = (-0.3).sp),
    headlineSmall = TextStyle(fontFamily = display, fontWeight = FontWeight.Bold, fontSize = 24.sp),
    titleLarge = TextStyle(fontFamily = display, fontWeight = FontWeight.Bold, fontSize = 21.sp),
    titleMedium = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 16.sp),
    bodyLarge = TextStyle(fontSize = 16.sp),
    bodyMedium = TextStyle(fontSize = 14.sp),
    labelSmall = TextStyle(fontWeight = FontWeight.Bold, fontSize = 10.sp, letterSpacing = 0.6.sp),
)

@Composable
fun TidepoolTheme(content: @Composable () -> Unit) {
    val me by TidepoolApp.instance.prefs.me.collectAsState()
    val pal = Palettes.resolve(me?.prefs?.theme, isSystemInDarkTheme())
    ThemeState.current = pal
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val bars = WindowCompat.getInsetsController(window, view)
            bars.isAppearanceLightStatusBars = pal.light
            bars.isAppearanceLightNavigationBars = pal.light
            window.decorView.setBackgroundColor(pal.bg.toArgb())
        }
    }
    val scheme = if (pal.light) {
        lightColorScheme(
            primary = pal.glass, onPrimary = pal.glassInk, secondary = pal.coral, onSecondary = pal.coralInk, tertiary = pal.sand,
            background = pal.bg, onBackground = pal.ink, surface = pal.bg, onSurface = pal.ink,
            surfaceVariant = pal.surface2, onSurfaceVariant = pal.ink2,
            surfaceContainer = pal.surface, surfaceContainerHigh = pal.surface, surfaceContainerHighest = pal.surface2, surfaceContainerLow = pal.bg,
            outline = pal.lineStrong, outlineVariant = pal.line, error = pal.coral,
        )
    } else {
        darkColorScheme(
            primary = pal.glass, onPrimary = pal.glassInk, secondary = pal.coral, onSecondary = pal.coralInk, tertiary = pal.sand,
            background = pal.bg, onBackground = pal.ink, surface = pal.bg, onSurface = pal.ink,
            surfaceVariant = pal.surface, onSurfaceVariant = pal.ink2,
            surfaceContainer = pal.surface, surfaceContainerHigh = pal.surface2, surfaceContainerHighest = pal.surface2, surfaceContainerLow = pal.bg,
            outline = pal.lineStrong, outlineVariant = pal.line, error = pal.coral,
        )
    }
    MaterialTheme(colorScheme = scheme, typography = typography, content = content)
}

/** The background, washed with the current art color (softer on the light theme). */
@Composable
fun PoolBackground(tint: Color = Pool.art, strength: Float = 0.5f, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val s = if (Pool.isLight) strength * 0.4f else strength
    Box(
        modifier
            .fillMaxSize()
            .background(Pool.bg)
            .background(Brush.verticalGradient(0f to tint.copy(alpha = s), 0.55f to Color.Transparent, 1f to Pool.bgDeep.copy(alpha = 0.8f))),
        content = content,
    )
}
