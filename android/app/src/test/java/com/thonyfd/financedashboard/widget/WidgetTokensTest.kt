package com.thonyfd.financedashboard.widget

import androidx.compose.ui.unit.dp
import com.thonyfd.financedashboard.ui.theme.Skin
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
}
