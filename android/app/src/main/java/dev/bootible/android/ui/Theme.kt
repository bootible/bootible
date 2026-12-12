package dev.bootible.android.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp

/** DESIGN.md's tokens. Brand yellow is for the primary action, selection and the
 *  focus ring only. */
@Immutable
data class Tokens(
    val bg: Color,
    val surface: Color,
    val raised: Color,
    val line: Color,
    val lineStrong: Color,
    val ink: Color,
    val dim: Color,
    val muted: Color,
    val brand: Color,
    val brandLine: Color,
    val onBrand: Color,
    val success: Color,
    val warning: Color,
    val danger: Color,
    val info: Color,
)

val DarkTokens = Tokens(
    bg = Color(0xFF0D0E12),
    surface = Color(0xFF15171D),
    raised = Color(0xFF1D2028),
    line = Color(0xFF2C303A),
    lineStrong = Color(0xFF6B7280),
    ink = Color(0xFFEEECF3),
    dim = Color(0xFFA3A8B4),
    muted = Color(0xFF858B98),
    brand = Color(0xFFF5C400),
    brandLine = Color(0xFFF5C400),
    onBrand = Color(0xFF15130A),
    success = Color(0xFF3FCA6F),
    warning = Color(0xFFFF8A3D),
    danger = Color(0xFFFF6B6B),
    info = Color(0xFF6F94FF),
)

val LightTokens = Tokens(
    bg = Color(0xFFF2F3F6),
    surface = Color(0xFFFFFFFF),
    raised = Color(0xFFE8EAEF),
    line = Color(0xFFD5D8E0),
    lineStrong = Color(0xFF6B7280),
    ink = Color(0xFF15171D),
    dim = Color(0xFF474C57),
    muted = Color(0xFF5C626E),
    brand = Color(0xFFF5C400),
    brandLine = Color(0xFF7A5A00),
    onBrand = Color(0xFF15130A),
    success = Color(0xFF17703A),
    warning = Color(0xFFA04600),
    danger = Color(0xFFBD2630),
    info = Color(0xFF2450C8),
)

val LocalTokens = staticCompositionLocalOf { DarkTokens }

val Mono = FontFamily.Monospace

@Composable
fun BootibleTheme(content: @Composable () -> Unit) {
    val t = if (isSystemInDarkTheme()) DarkTokens else LightTokens
    val base = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = t.brand,
        onPrimary = t.onBrand,
        background = t.bg,
        onBackground = t.ink,
        surface = t.surface,
        onSurface = t.ink,
        surfaceVariant = t.raised,
        onSurfaceVariant = t.dim,
        outline = t.lineStrong,
        outlineVariant = t.line,
        error = t.danger,
    )
    androidx.compose.runtime.CompositionLocalProvider(LocalTokens provides t) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

/** The one focus ring: 2dp of brand line when the element (or a child) has focus. */
fun Modifier.focusRing(shape: Shape): Modifier = composed {
    val t = LocalTokens.current
    var focused by remember { mutableStateOf(false) }
    this
        .onFocusChanged { focused = it.hasFocus }
        .then(if (focused) Modifier.border(2.dp, t.brandLine, shape) else Modifier)
}

/** A on the controller does what the element does. Android also turns an
 *  unhandled A into the centre D-pad key, which Compose clicks with; handling A
 *  here (before the element sees it, so it acts once) keeps it working whatever
 *  the device's key map says. Only reaches the element that has focus. */
fun Modifier.onButtonA(action: () -> Unit): Modifier = onPreviewKeyEvent {
    if (it.key == Key.ButtonA) {
        if (it.type == KeyEventType.KeyUp) action()
        true
    } else {
        false
    }
}
