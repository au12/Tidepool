package app.tidepool.android.ui.theme

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** Deep Pool / Rock Shelf / Sea Glass / Coral / Sand. Album art supplies the rest. */
object Pool {
    val bg = Color(0xFF06222B)
    val bgDeep = Color(0xFF041A21)
    val surface = Color(0xFF0D3340)
    val surface2 = Color(0xFF133F4D)
    val line = Color(0x1F86EBD4)
    val lineStrong = Color(0x3886EBD4)
    val ink = Color(0xFFECF8F5)
    val ink2 = Color(0xFF93B8B8)
    val ink3 = Color(0xFF6B9194)
    val glass = Color(0xFF86EBD4)
    val glassInk = Color(0xFF04211C)
    val coral = Color(0xFFFF7A70)
    val coralLight = Color(0xFFFF9A86)
    val coralDeep = Color(0xFFFF6458)
    val sand = Color(0xFFF3D9A6)
    /** Lume white and the navy ink on it, from the app icon. */
    val lume = Color(0xFFEEF8F1)
    val lumeInk = Color(0xFF081466)
    val art = Color(0xFF2C6E7A)

    /** Keep art colors in a band that reads well against Deep Pool. */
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
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Pool.glass,
            onPrimary = Pool.glassInk,
            secondary = Pool.coral,
            onSecondary = Color(0xFF2B0705),
            tertiary = Pool.sand,
            background = Pool.bg,
            onBackground = Pool.ink,
            surface = Pool.bg,
            onSurface = Pool.ink,
            surfaceVariant = Pool.surface,
            onSurfaceVariant = Pool.ink2,
            surfaceContainer = Pool.surface,
            surfaceContainerHigh = Pool.surface2,
            surfaceContainerHighest = Pool.surface2,
            surfaceContainerLow = Pool.bg,
            outline = Pool.lineStrong,
            outlineVariant = Pool.line,
            error = Pool.coral,
        ),
        typography = typography,
        content = content,
    )
}

/** The deep-water background, washed with the current art color. */
@Composable
fun PoolBackground(tint: Color = Pool.art, strength: Float = 0.5f, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    Box(
        modifier
            .fillMaxSize()
            .background(Pool.bg)
            .background(Brush.verticalGradient(0f to tint.copy(alpha = strength), 0.55f to Color.Transparent, 1f to Pool.bgDeep.copy(alpha = 0.8f))),
        content = content,
    )
}
