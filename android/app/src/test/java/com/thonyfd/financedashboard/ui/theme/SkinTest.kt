package com.thonyfd.financedashboard.ui.theme

import androidx.compose.ui.graphics.Color
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SkinTest {

    @Test
    fun skinFromKeyFallsBackToBrand() {
        assertEquals(Skin.BRAND, Skin.fromKey(null))
        assertEquals(Skin.BRAND, Skin.fromKey("neon"))
        assertEquals(Skin.GLASS, Skin.fromKey("glass"))
        assertEquals(Skin.BRAND, Skin.fromKey("chrome"))
        assertEquals(Skin.NOTHING, Skin.fromKey("nothing"))
        assertEquals(Skin.BRAND, Skin.fromKey("brand"))
    }

    @Test
    fun themeModeFromKeyFallsBackToDark() {
        assertEquals(ThemeMode.DARK, ThemeMode.fromKey(null))
        assertEquals(ThemeMode.DARK, ThemeMode.fromKey("sepia"))
        assertEquals(ThemeMode.SYSTEM, ThemeMode.fromKey("system"))
        assertEquals(ThemeMode.LIGHT, ThemeMode.fromKey("light"))
    }

    @Test
    fun resolveDarkFollowsMode() {
        assertTrue(resolveDark(ThemeMode.SYSTEM, true))
        assertFalse(resolveDark(ThemeMode.SYSTEM, false))
        assertFalse(resolveDark(ThemeMode.LIGHT, true))
        assertTrue(resolveDark(ThemeMode.DARK, false))
    }

    @Test
    fun tokensForBrandPicksVariant() {
        assertEquals(BrandDark, tokensFor(Skin.BRAND, true))
        assertEquals(BrandLight, tokensFor(Skin.BRAND, false))
    }

    private fun assertContrast(name: String, t: SkinTokens) {
        fun check(label: String, a: androidx.compose.ui.graphics.Color, b: androidx.compose.ui.graphics.Color, min: Double) {
            val r = contrastRatio(a, b)
            assertTrue("$name $label contrast $r < $min", r >= min)
        }
        check("text/bg", t.text, t.bg, 4.5)
        check("textSecondary/bg", t.textSecondary, t.bg, 4.5)
        check("text/surface", t.text, t.surface, 4.5)
        check("accent/bg", t.accent, t.bg, 3.0)
        check("positive/bg", t.positive, t.bg, 3.0)
        check("negative/bg", t.negative, t.bg, 3.0)
        check("warning/bg", t.warning, t.bg, 3.0)
        check("onAccent/accent", t.onAccent, t.accent, 4.5)
        check("onAccent/positive", t.onAccent, t.positive, 4.5)
        check("onAccent/negative", t.onAccent, t.negative, 4.5)
        check("positive/bg text", t.positive, t.bg, 4.5)
        check("positive/surface text", t.positive, t.surface, 4.5)
        check("negative/bg text", t.negative, t.bg, 4.5)
        check("textPassive/bg", t.textPassive, t.bg, 3.0)
        assertTrue("$name chart size", t.chart.size >= 8)
    }

    @Test
    fun brandDarkContrast() = assertContrast("BrandDark", BrandDark)

    @Test
    fun brandLightContrast() = assertContrast("BrandLight", BrandLight)

    @Test
    fun tokensForNothingPicksVariant() {
        assertEquals(NothingDark, tokensFor(Skin.NOTHING, true))
        assertEquals(NothingLight, tokensFor(Skin.NOTHING, false))
        assertEquals(listOf(Skin.BRAND, Skin.NOTHING, Skin.GLASS), Skin.SELECTABLE)
    }

    @Test
    fun nothingDarkContrast() = assertContrast("NothingDark", NothingDark)

    @Test
    fun nothingLightContrast() = assertContrast("NothingLight", NothingLight)

    @Test
    fun tokensForGlassPicksVariant() {
        assertEquals(GlassDark, tokensFor(Skin.GLASS, true))
        assertEquals(GlassLight, tokensFor(Skin.GLASS, false))
        assertEquals(GlassStyleDark, glassStyleFor(true))
        assertEquals(GlassStyleLight, glassStyleFor(false))
    }

    @Test
    fun compositeOverBlendsPerChannel() {
        val r = compositeOver(Color(0x80FFFFFF), Color.Black)
        val e = Color(0xFF808080)
        assertTrue(abs(r.red - e.red) <= 1f / 255f)
        assertTrue(abs(r.green - e.green) <= 1f / 255f)
        assertTrue(abs(r.blue - e.blue) <= 1f / 255f)
        assertEquals(1f, r.alpha, 0f)
    }

    private fun assertGlassContrast(name: String, t: SkinTokens, style: GlassStyle) {
        fun check(label: String, a: Color, b: Color, min: Double) {
            val r = contrastRatio(a, b)
            assertTrue("$name $label contrast $r < $min", r >= min)
        }
        check("text/bg", t.text, t.bg, 4.5)
        check("textSecondary/bg", t.textSecondary, t.bg, 4.5)
        check("textPassive/bg", t.textPassive, t.bg, 3.0)
        check("accent/bg", t.accent, t.bg, 3.0)
        check("warning/bg", t.warning, t.bg, 3.0)
        check("negative/bg text", t.negative, t.bg, 4.5)
        check("positive/bg text", t.positive, t.bg, 4.5)
        assertTrue("$name chart size", t.chart.size >= 8)
        for (base in listOf(t.bg) + style.backdrop) {
            for ((sn, layer) in listOf("surface" to t.surface, "surfaceRaised" to t.surfaceRaised)) {
                val s = compositeOver(layer, base)
                check("text/$sn@$base", t.text, s, 4.5)
                check("textSecondary/$sn@$base", t.textSecondary, s, 4.5)
                check("textPassive/$sn@$base", t.textPassive, s, 3.0)
                check("negative/$sn@$base", t.negative, s, 4.5)
                check("positive/$sn@$base", t.positive, s, 4.5)
            }
        }
        assertEquals("$name chart[3] == negative", t.negative, t.chart[3])
    }

    @Test
    fun glassDarkChart7EqualsPassive() {
        assertEquals(GlassDark.textPassive, GlassDark.chart[6])
    }

    @Test
    fun glassDarkContrast() = assertGlassContrast("GlassDark", GlassDark, GlassStyleDark)

    @Test
    fun glassLightContrast() = assertGlassContrast("GlassLight", GlassLight, GlassStyleLight)
}
