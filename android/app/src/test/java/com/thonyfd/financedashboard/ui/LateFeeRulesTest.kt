package com.thonyfd.financedashboard.ui

import com.thonyfd.financedashboard.data.models.SetLateFeeResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Same cases and copy as packages/supabase-queries/src/late-fee.test.ts and
// web/dashboard/src/lib/late-fee.test.ts, so web and Android agree.
class LateFeeRulesTest {

    @Test
    fun `constants match the web`() {
        assertEquals(7, DEFAULT_ALERT_DAYS)
        assertEquals("Agrega el día de pago para activar alertas", LATE_FEE_NEEDS_DAY)
        assertEquals("Avisar días antes debe ser de 1 a 31", LATE_FEE_DAYS_RANGE)
        assertEquals(
            "Se guardó la transacción, pero no se pudo actualizar \"Genera recargo\". Revisa los meses siguientes.",
            LATE_FEE_PARTIAL_SAVE,
        )
    }

    @Test
    fun `label names overdue, today, tomorrow and later days`() {
        assertEquals("VENCIDO hace 5 días", lateFeeLabel(-5))
        assertEquals("VENCIDO hace 2 días", lateFeeLabel(-2))
        assertEquals("VENCIDO ayer", lateFeeLabel(-1))
        assertEquals("Hoy", lateFeeLabel(0))
        assertEquals("Mañana", lateFeeLabel(1))
        assertEquals("En 6 días", lateFeeLabel(6))
    }

    @Test
    fun `parseAlertDays accepts 1 to 31 integers only`() {
        assertEquals(7, parseAlertDays("7"))
        assertEquals(1, parseAlertDays("1"))
        assertEquals(31, parseAlertDays("31"))
        assertEquals(10, parseAlertDays(" 10 "))
        assertNull(parseAlertDays("0"))
        assertNull(parseAlertDays("32"))
        assertNull(parseAlertDays("-3"))
        assertNull(parseAlertDays("2.5"))
        assertNull(parseAlertDays("7a"))
        assertNull(parseAlertDays(""))
    }

    @Test
    fun `lateFeeChanged on create only counts a flag that is on`() {
        assertFalse(lateFeeChanged(null, LateFeeValues(false, 7)))
        assertTrue(lateFeeChanged(null, LateFeeValues(true, 7)))
    }

    @Test
    fun `lateFeeChanged on edit counts a change of either field`() {
        assertTrue(lateFeeChanged(LateFeeValues(true, 7), LateFeeValues(true, 10)))
        assertTrue(lateFeeChanged(LateFeeValues(true, 7), LateFeeValues(false, 7)))
        assertFalse(lateFeeChanged(LateFeeValues(true, 7), LateFeeValues(true, 7)))
    }

    @Test
    fun `apply forward is checked when the result is on, unchecked when turning off`() {
        assertTrue(applyForwardDefault(LateFeeValues(true, 7)))
        assertFalse(applyForwardDefault(LateFeeValues(false, 7)))
    }

    @Test
    fun `missingDayWarning is null for zero and uses singular and plural copy`() {
        assertNull(missingDayWarning(0))
        assertEquals("1 mes siguiente no tiene día de pago y no avisará", missingDayWarning(1))
        assertEquals("3 meses siguientes no tienen día de pago y no avisarán", missingDayWarning(3))
    }

    @Test
    fun `form starts from the saved row, or unflagged with 7 days on create`() {
        assertEquals(LateFeeFormState(false, "7", false), initialLateFeeForm(null))
        assertEquals(LateFeeFormState(true, "10", true), initialLateFeeForm(LateFeeValues(true, 10)))
    }

    @Test
    fun `toggling the flag resets Aplicar a meses siguientes`() {
        val on = toggleLateFee(LateFeeFormState(false, "7", false), true)
        assertEquals(LateFeeFormState(true, "7", true), on)
        assertEquals(LateFeeFormState(false, "7", false), toggleLateFee(on, false))
    }

    @Test
    fun `form values fall back to the saved days when the text is not valid`() {
        assertEquals(LateFeeValues(true, 12), lateFeeFormValues(LateFeeFormState(true, "12", true), null))
        assertEquals(
            LateFeeValues(false, 5),
            lateFeeFormValues(LateFeeFormState(false, "", false), LateFeeValues(true, 5)),
        )
        assertEquals(LateFeeValues(false, 7), lateFeeFormValues(LateFeeFormState(false, "x", false), null))
    }

    @Test
    fun `form blocks a flag without a valid payment day or days`() {
        assertNull(lateFeeFormError(LateFeeFormState(false, "", false), ""))
        assertNull(lateFeeFormError(LateFeeFormState(true, "7", true), "15"))
        assertEquals(LATE_FEE_NEEDS_DAY, lateFeeFormError(LateFeeFormState(true, "7", true), ""))
        assertEquals(LATE_FEE_NEEDS_DAY, lateFeeFormError(LateFeeFormState(true, "7", true), "  "))
        assertEquals(LATE_FEE_NEEDS_DAY, lateFeeFormError(LateFeeFormState(true, "7", true), "45"))
        assertEquals(LATE_FEE_DAYS_RANGE, lateFeeFormError(LateFeeFormState(true, "0", true), "15"))
    }

    @Test
    fun `saveWithLateFee saves the row before set_late_fee`() = runBlocking {
        val calls = mutableListOf<String>()
        var sent: Triple<Long, LateFeeValues, Boolean>? = null

        val warning = saveWithLateFee(
            saveRow = { calls += "saveRow"; 9L },
            setLateFee = { id, values, forward ->
                calls += "setLateFee"
                sent = Triple(id, values, forward)
                SetLateFeeResult(updated = 3, forwardMissingDay = 1)
            },
            saved = LateFeeValues(false, 7),
            next = LateFeeValues(true, 10),
            applyForward = true,
        )

        assertEquals(listOf("saveRow", "setLateFee"), calls)
        assertEquals(Triple(9L, LateFeeValues(true, 10), true), sent)
        assertEquals("1 mes siguiente no tiene día de pago y no avisará", warning)
    }

    @Test
    fun `saveWithLateFee skips set_late_fee when nothing changed`() = runBlocking {
        val calls = mutableListOf<String>()

        val warning = saveWithLateFee(
            saveRow = { calls += "saveRow"; 9L },
            setLateFee = { _, _, _ -> calls += "setLateFee"; SetLateFeeResult(1, 0) },
            saved = LateFeeValues(true, 7),
            next = LateFeeValues(true, 7),
            applyForward = true,
        )

        assertEquals(listOf("saveRow"), calls)
        assertNull(warning)
    }

    @Test
    fun `saveWithLateFee does not call set_late_fee when the row save fails`() = runBlocking {
        val calls = mutableListOf<String>()

        val result = runCatching {
            saveWithLateFee(
                saveRow = { calls += "saveRow"; error("save failed") },
                setLateFee = { _, _, _ -> calls += "setLateFee"; SetLateFeeResult(1, 0) },
                saved = null,
                next = LateFeeValues(true, 7),
                applyForward = true,
            )
        }

        assertTrue(result.isFailure)
        assertEquals(listOf("saveRow"), calls)
    }
}
