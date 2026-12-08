package com.thonyfd.financedashboard.ui.theme

import androidx.compose.ui.graphics.Color
import kotlin.math.pow

/** Skins de la app. BRAND, NOTHING y GLASS son seleccionables. */
enum class Skin(val key: String) {
    BRAND("brand"),
    NOTHING("nothing"),
    GLASS("glass");

    companion object {
        val SELECTABLE = listOf(BRAND, NOTHING, GLASS)

        /** Clave desconocida o no seleccionable cae en BRAND. */
        fun fromKey(key: String?): Skin =
            SELECTABLE.firstOrNull { it.key == key } ?: BRAND
    }
}

/** Modo claro/oscuro elegido por el usuario. */
enum class ThemeMode(val key: String) {
    SYSTEM("system"),
    LIGHT("light"),
    DARK("dark");

    companion object {
        /** Clave desconocida cae en DARK (default de la app). */
        fun fromKey(key: String?): ThemeMode =
            entries.firstOrNull { it.key == key } ?: DARK
    }
}

fun resolveDark(mode: ThemeMode, systemDark: Boolean): Boolean = when (mode) {
    ThemeMode.SYSTEM -> systemDark
    ThemeMode.LIGHT -> false
    ThemeMode.DARK -> true
}

/** Tokens semanticos de color de un skin en una variante (clara u oscura). */
data class SkinTokens(
    val bg: Color,
    val surfaceLow: Color,
    val surface: Color,
    val surfaceRaised: Color,
    val hairline: Color,
    val text: Color,
    val textSecondary: Color,
    val textPassive: Color,
    val accent: Color,
    val onAccent: Color,
    val positive: Color,
    val negative: Color,
    val warning: Color,
    val depth: Color,
    val chart: List<Color>,
    val isDark: Boolean
)

val BrandDark = SkinTokens(
    bg = Color(0xFF081022),
    surfaceLow = Color(0xFF0C1730),
    surface = Color(0xFF111A2E),
    surfaceRaised = Color(0xFF17223A),
    hairline = Color(0xFF1F2B45),
    text = Color(0xFFE8FFFF),
    textSecondary = Color(0xFF8A94A8),
    textPassive = Color(0xFF5E677A),
    accent = Color(0xFF00D9FF),
    onAccent = Color(0xFF081022),
    positive = Color(0xFF39FF14),
    negative = Color(0xFFFF6B81),
    warning = Color(0xFFFFC069),
    depth = Color(0xFF7A5CFF),
    chart = listOf(
        Color(0xFF00D9FF), Color(0xFF39FF14), Color(0xFF7A5CFF), Color(0xFFFF6B81),
        Color(0xFFFFC069), Color(0xFFE8FFFF), Color(0xFF5E677A), Color(0xFF00A3BF)
    ),
    isDark = true
)

val BrandLight = SkinTokens(
    bg = Color(0xFFF4FAFC),
    surfaceLow = Color(0xFFEAF2F6),
    surface = Color(0xFFFFFFFF),
    surfaceRaised = Color(0xFFE2ECF2),
    hairline = Color(0xFFD3DEE6),
    text = Color(0xFF081022),
    textSecondary = Color(0xFF3E4A5E),
    textPassive = Color(0xFF5E677A),
    accent = Color(0xFF007C99),
    onAccent = Color(0xFFFFFFFF),
    positive = Color(0xFF237A0C),
    negative = Color(0xFFC8304A),
    warning = Color(0xFF9A5B00),
    depth = Color(0xFF5B3FE0),
    chart = listOf(
        Color(0xFF007C99), Color(0xFF237A0C), Color(0xFF5B3FE0), Color(0xFFC8304A),
        Color(0xFF9A5B00), Color(0xFF081022), Color(0xFF5E677A), Color(0xFF00A3BF)
    ),
    isDark = false
)

val NothingDark = SkinTokens(
    bg = Color(0xFF000000),
    surfaceLow = Color(0xFF0A0A0A),
    surface = Color(0xFF111111),
    surfaceRaised = Color(0xFF1A1A1A),
    hairline = Color(0xFF2A2A2A),
    text = Color(0xFFFFFFFF),
    textSecondary = Color(0xFFB3B3B3),
    textPassive = Color(0xFF808080),
    accent = Color(0xFFFFFFFF),
    onAccent = Color(0xFF000000),
    positive = Color(0xFFFFFFFF),
    negative = Color(0xFFE61921),
    warning = Color(0xFFE0B040),
    depth = Color(0xFF808080),
    chart = listOf(
        Color(0xFFFFFFFF), Color(0xFFE61921), Color(0xFFA6A6A6), Color(0xFF6E6E6E),
        Color(0xFFE0B040), Color(0xFFFF6A70), Color(0xFF4D4D4D), Color(0xFFCFCFCF)
    ),
    isDark = true
)

val NothingLight = SkinTokens(
    bg = Color(0xFFF2F2F2),
    surfaceLow = Color(0xFFEAEAEA),
    surface = Color(0xFFFFFFFF),
    surfaceRaised = Color(0xFFE0E0E0),
    hairline = Color(0xFFCCCCCC),
    text = Color(0xFF000000),
    textSecondary = Color(0xFF4D4D4D),
    textPassive = Color(0xFF6E6E6E),
    accent = Color(0xFF000000),
    onAccent = Color(0xFFFFFFFF),
    positive = Color(0xFF000000),
    negative = Color(0xFFC8102E),
    warning = Color(0xFF8A6100),
    depth = Color(0xFF6E6E6E),
    chart = listOf(
        Color(0xFF000000), Color(0xFFC8102E), Color(0xFF6E6E6E), Color(0xFFA6A6A6),
        Color(0xFF8A6100), Color(0xFFE0404A), Color(0xFF333333), Color(0xFF8C8C8C)
    ),
    isDark = false
)

val GlassDark = SkinTokens(
    bg = Color(0xFF0A0E1A),
    surfaceLow = Color(0xFF121829),
    surface = Color(0x14FFFFFF),
    surfaceRaised = Color(0x1FFFFFFF),
    hairline = Color(0x29FFFFFF),
    text = Color(0xFFFFFFFF),
    textSecondary = Color(0xFFC7CBD6),
    textPassive = Color(0xFF9CA2B0),
    accent = Color(0xFF5AA2FF),
    onAccent = Color(0xFF0A0E1A),
    positive = Color(0xFF30D158),
    negative = Color(0xFFFF958E),
    warning = Color(0xFFFFD60A),
    depth = Color(0xFFBF5AF2),
    chart = listOf(
        Color(0xFF5AA2FF), Color(0xFF30D158), Color(0xFFBF5AF2), Color(0xFFFF958E),
        Color(0xFFFFD60A), Color(0xFF64D2FF), Color(0xFF9CA2B0), Color(0xFFFF9F0A)
    ),
    isDark = true
)

val GlassLight = SkinTokens(
    bg = Color(0xFFEEF2F8),
    surfaceLow = Color(0xFFE4E9F2),
    surface = Color(0x9EFFFFFF),
    surfaceRaised = Color(0xCCFFFFFF),
    hairline = Color(0xFFD5DCE8),
    text = Color(0xFF0A0E1A),
    textSecondary = Color(0xFF3C4352),
    textPassive = Color(0xFF5F6677),
    accent = Color(0xFF0062D6),
    onAccent = Color(0xFFFFFFFF),
    positive = Color(0xFF157A33),
    negative = Color(0xFFC62828),
    warning = Color(0xFF8F5A00),
    depth = Color(0xFF8A3FC7),
    chart = listOf(
        Color(0xFF0062D6), Color(0xFF157A33), Color(0xFF8A3FC7), Color(0xFFC62828),
        Color(0xFF8F5A00), Color(0xFF00799E), Color(0xFF5F6677), Color(0xFFB35C00)
    ),
    isDark = false
)

/**
 * Extras propios de Glass: fondo suave de tres manchas, borde y brillo del cristal, y la
 * superficie opaca de dialogos y menus (sin blur en Android, igual a --c-overlay en la web).
 */
data class GlassStyle(
    val backdrop: List<Color>,
    val rim: Color,
    val highlight: Color,
    val overlay: Color
)

val GlassStyleDark = GlassStyle(
    backdrop = listOf(Color(0xFF17234D), Color(0xFF2E1B4C), Color(0xFF0B3137)),
    rim = Color(0x47FFFFFF),
    highlight = Color(0x2EFFFFFF),
    overlay = Color(0xFF1A2136)
)

val GlassStyleLight = GlassStyle(
    backdrop = listOf(Color(0xFFC9D8FF), Color(0xFFE5D2FF), Color(0xFFC8EEE8)),
    rim = Color(0xE6FFFFFF),
    highlight = Color(0xB3FFFFFF),
    overlay = Color(0xFFF8FAFD)
)

fun glassStyleFor(dark: Boolean): GlassStyle = if (dark) GlassStyleDark else GlassStyleLight

/** Fondo de dialogos y menus: opaco en Glass, [SkinTokens.surface] en los demas skins. */
fun overlayFor(t: SkinTokens, glass: GlassStyle?): Color = glass?.overlay ?: t.surface

/** Paleta del skin. */
fun tokensFor(skin: Skin, dark: Boolean): SkinTokens = when (skin) {
    Skin.NOTHING -> if (dark) NothingDark else NothingLight
    Skin.BRAND -> if (dark) BrandDark else BrandLight
    Skin.GLASS -> if (dark) GlassDark else GlassLight
}

/** Compone fg (con su alpha) sobre bg; resultado opaco. contrastRatio ignora alpha. */
fun compositeOver(fg: Color, bg: Color): Color {
    val a = fg.alpha
    return Color(
        red = fg.red * a + bg.red * (1f - a),
        green = fg.green * a + bg.green * (1f - a),
        blue = fg.blue * a + bg.blue * (1f - a),
        alpha = 1f
    )
}

private fun channel(v: Float): Double {
    val c = v.toDouble()
    return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
}

/** Luminancia relativa WCAG; pura, sin depender del runtime de Android. */
private fun relativeLuminance(c: Color): Double =
    0.2126 * channel(c.red) + 0.7152 * channel(c.green) + 0.0722 * channel(c.blue)

/** Razon de contraste WCAG entre dos colores (1.0 a 21.0). */
fun contrastRatio(a: Color, b: Color): Double {
    val la = relativeLuminance(a)
    val lb = relativeLuminance(b)
    return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
}
