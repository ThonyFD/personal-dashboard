package com.thonyfd.financedashboard.widget

import androidx.compose.ui.unit.dp
import com.thonyfd.financedashboard.ui.theme.BrandDark
import com.thonyfd.financedashboard.ui.theme.GlassDark
import com.thonyfd.financedashboard.ui.theme.GlassLight
import com.thonyfd.financedashboard.ui.theme.Skin
import com.thonyfd.financedashboard.ui.theme.ThemeMode
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetTokensTest {
    @Test
    fun brandRadiiAreUnchanged() {
        assertEquals(Triple(0.dp, 8.dp, 6.dp), widgetRadii(Skin.BRAND))
    }

    @Test
    fun nothingRadiiAreUnchanged() {
        assertEquals(Triple(0.dp, 8.dp, 6.dp), widgetRadii(Skin.NOTHING))
    }

    @Test
    fun glassRadiiAreRounder() {
        assertEquals(Triple(28.dp, 16.dp, 10.dp), widgetRadii(Skin.GLASS))
    }

    @Test
    fun glassTranslucentTokensKeepTheirAlpha() {
        val c = widgetColors(Skin.GLASS, ThemeMode.DARK, 1f)
        val (day, night) = c.colorPair { it.surface }
        assertEquals(GlassDark.surface.alpha, night.alpha, 0.005f)
        assertEquals(GlassLight.surface.alpha, day.alpha, 0.005f)
        assertEquals(GlassDark.hairline.alpha, c.colorPair { it.hairline }.second.alpha, 0.005f)
    }

    @Test
    fun opacityMultipliesTokenAlpha() {
        val c = widgetColors(Skin.GLASS, ThemeMode.DARK, 0.5f)
        assertEquals(GlassDark.surface.alpha * 0.5f, c.colorPair(0.5f) { it.surface }.second.alpha, 0.005f)
        assertEquals(0.5f, c.colorPair(0.5f) { it.bg }.second.alpha, 0.005f)
    }

    @Test
    fun opaqueTokensAreUnchanged() {
        val c = widgetColors(Skin.BRAND, ThemeMode.DARK, 1f)
        assertEquals(BrandDark.surface, c.colorPair { it.surface }.second)
    }
}
