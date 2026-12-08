package com.thonyfd.financedashboard.widget

import androidx.annotation.DrawableRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.layout.Box
import androidx.glance.layout.ContentScale
import androidx.glance.layout.fillMaxSize
import com.thonyfd.financedashboard.R
import androidx.glance.color.ColorProvider
import androidx.glance.GlanceModifier
import androidx.glance.text.FontFamily
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.thonyfd.financedashboard.ui.theme.Skin
import com.thonyfd.financedashboard.ui.theme.SkinTokens
import com.thonyfd.financedashboard.ui.theme.ThemeMode
import com.thonyfd.financedashboard.ui.theme.tokensFor

/**
 * Tokens semanticos como [ColorProvider] de Glance. En SYSTEM el color cambia con el modo
 * nocturno del telefono sin recomponer; en LIGHT/DARK es una variante fija.
 * La opacidad de fondo aplica solo a [bg].
 */
class WidgetColors internal constructor(
    private val light: SkinTokens,
    private val dark: SkinTokens,
    private val mode: ThemeMode,
    backgroundOpacity: Float,
    val skin: Skin
) {
    /** Colores (dia, noche) de un token; [alpha] multiplica el alpha propio del token (Glass es translucido). */
    internal fun colorPair(alpha: Float = 1f, pick: (SkinTokens) -> Color): Pair<Color, Color> {
        val day = pick(light)
        val night = pick(dark)
        return day.copy(alpha = day.alpha * alpha) to night.copy(alpha = night.alpha * alpha)
    }

    /** Color de un token con alpha opcional; [pick] elige el token de cada variante. */
    fun provider(alpha: Float = 1f, pick: (SkinTokens) -> Color): ColorProvider {
        val (day, night) = colorPair(alpha, pick)
        return when (mode) {
            ThemeMode.SYSTEM -> ColorProvider(day = day, night = night)
            ThemeMode.LIGHT -> ColorProvider(day)
            ThemeMode.DARK -> ColorProvider(night)
        }
    }

    val bg = provider(backgroundOpacity) { it.bg }
    val surface = provider { it.surface }
    val text = provider { it.text }
    val textSecondary = provider { it.textSecondary }
    val textPassive = provider { it.textPassive }
    val accent = provider { it.accent }
    val positive = provider { it.positive }
    val negative = provider { it.negative }
    val warning = provider { it.warning }
    val depth = provider { it.depth }
    val hairline = provider { it.hairline }

    /** Radios del skin: raiz (0dp = sin radio, look actual), tarjetas y chips. */
    private val radii = widgetRadii(skin)
    val outerRadius: Dp = radii.first
    val cardRadius: Dp = radii.second
    val chipRadius: Dp = radii.third

    /** Borde y brillo de Glass; null en los demas skins. SYSTEM resuelve por el calificador -night. */
    @DrawableRes
    val rimRes: Int? = if (skin == Skin.GLASS) {
        when (mode) {
            ThemeMode.SYSTEM -> R.drawable.widget_glass_rim
            ThemeMode.LIGHT -> R.drawable.widget_glass_rim_light
            ThemeMode.DARK -> R.drawable.widget_glass_rim_dark
        }
    } else {
        null
    }

    /** Fondo sin transparencia, para insets dentro de superficies y texto sobre acento. */
    val bgSolid = provider { it.bg }
}

/** (raiz, tarjeta, chip). Brand y Nothing conservan los valores historicos. */
fun widgetRadii(skin: Skin): Triple<Dp, Dp, Dp> =
    if (skin == Skin.GLASS) Triple(28.dp, 16.dp, 10.dp) else Triple(0.dp, 8.dp, 6.dp)

/**
 * Fondo del root de un widget. En Glass lo aplica [WidgetRoot] (con radio) para no duplicar
 * la opacidad; en los demas skins es el `background(bg)` de siempre.
 */
@Composable
internal fun GlanceModifier.widgetRootBackground(): GlanceModifier {
    val colors = WidgetTheme.colors
    return if (colors.rimRes == null) background(colors.bg) else this
}

/**
 * Envuelve el contenido de un widget. Brand y Nothing: sin cambios (el contenido ya trae su
 * fondo). Glass: Box con fondo, radio exterior y el borde/brillo como primer hijo.
 */
@Composable
internal fun WidgetRoot(content: @Composable () -> Unit) {
    val colors = WidgetTheme.colors
    val rim = colors.rimRes
    if (rim == null) {
        content()
        return
    }
    Box(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(colors.bg)
            .cornerRadius(colors.outerRadius)
    ) {
        Image(
            provider = ImageProvider(rim),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = GlanceModifier.fillMaxSize()
        )
        content()
    }
}

fun widgetColors(skin: Skin, mode: ThemeMode, backgroundOpacity: Float): WidgetColors =
    WidgetColors(tokensFor(skin, dark = false), tokensFor(skin, dark = true), mode, backgroundOpacity, skin)

internal fun widgetColors(context: android.content.Context, kind: WidgetKind): WidgetColors =
    widgetColors(
        WidgetAppearancePreferences.getSkin(context, kind),
        WidgetAppearancePreferences.getMode(context, kind),
        WidgetAppearancePreferences.getOpacity(context, kind)
    )

/** Tokens del widget activo; cada widget los provee en su `provideContent`. */
internal val LocalWidgetColors = staticCompositionLocalOf<WidgetColors> {
    error("WidgetColors no provistos")
}

internal object WidgetTheme {
    val colors: WidgetColors
        @Composable @ReadOnlyComposable get() = LocalWidgetColors.current
}

/** Widgets must use WidgetText (not Glance Text) so Nothing gets Monospace. */
/**
 * Text de los widgets: igual que el de Glance, pero en Nothing usa familia monoespaciada.
 * Brand conserva la familia actual (null).
 */
@Composable
internal fun WidgetText(
    text: String,
    modifier: GlanceModifier = GlanceModifier,
    style: TextStyle? = null,
    maxLines: Int = Int.MAX_VALUE
) {
    val base = style ?: TextStyle()
    val styled = if (WidgetTheme.colors.skin == Skin.NOTHING) {
        TextStyle(
            color = base.color,
            fontSize = base.fontSize,
            fontWeight = base.fontWeight,
            fontStyle = base.fontStyle,
            textAlign = base.textAlign,
            textDecoration = base.textDecoration,
            fontFamily = FontFamily.Monospace
        )
    } else {
        base
    }
    androidx.glance.text.Text(text = text, modifier = modifier, style = styled, maxLines = maxLines)
}
