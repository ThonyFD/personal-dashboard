package com.thonyfd.financedashboard.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OverlayTest {

    @Test
    fun brandAndNothingOverlayIsSurface() {
        for (t in listOf(BrandDark, BrandLight, NothingDark, NothingLight)) {
            assertEquals(t.surface, overlayFor(t, null))
        }
    }

    @Test
    fun glassOverlayIsTheSolidSurface() {
        // Mismos valores que --c-surface-solid / --c-overlay en la web.
        assertEquals(Color(0xFF1A2136), overlayFor(GlassDark, GlassStyleDark))
        assertEquals(Color(0xFFF8FAFD), overlayFor(GlassLight, GlassStyleLight))
    }

    @Test
    fun glassOverlayContrast() {
        for ((t, g) in listOf(GlassDark to GlassStyleDark, GlassLight to GlassStyleLight)) {
            val o = overlayFor(t, g)
            for (fg in listOf(t.text, t.textSecondary, t.negative, t.positive)) {
                assertTrue(contrastRatio(fg, o) >= 4.5)
            }
            assertTrue(contrastRatio(t.textPassive, o) >= 3.0)
        }
    }

    @Test
    fun brandAndNothingSchemesAreUnchanged() {
        for (t in listOf(BrandDark, BrandLight, NothingDark, NothingLight)) {
            val s = colorSchemeFor(t, null)
            assertEquals(t.surface, s.surfaceContainer)
            assertEquals(t.surfaceRaised, s.surfaceContainerHigh)
            assertEquals(t.surfaceRaised, s.surfaceContainerHighest)
            if (t.isDark) {
                assertEquals(t.text, s.onSecondary)
                assertEquals(t.onAccent, s.onTertiary)
                assertEquals(t.onAccent, s.onError)
            } else {
                assertEquals(t.surface, s.onSecondary)
                assertEquals(t.surface, s.onTertiary)
                assertEquals(t.surface, s.onError)
            }
        }
    }

    @Test
    fun glassSchemeContainersAndOnColorsAreOpaque() {
        for ((t, g) in listOf(GlassDark to GlassStyleDark, GlassLight to GlassStyleLight)) {
            val s = colorSchemeFor(t, g)
            for (c in listOf(s.surfaceContainer, s.surfaceContainerHigh, s.surfaceContainerHighest,
                s.onSecondary, s.onTertiary, s.onError)) {
                assertEquals(1f, c.alpha, 0f)
            }
            assertEquals(overlayFor(t, g), s.surfaceContainer)
        }
        assertEquals(GlassLight.onAccent, colorSchemeFor(GlassLight, GlassStyleLight).onSecondary)
    }
}
