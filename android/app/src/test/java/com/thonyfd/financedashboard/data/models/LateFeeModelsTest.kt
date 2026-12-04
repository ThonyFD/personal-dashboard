package com.thonyfd.financedashboard.data.models

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LateFeeModelsTest {

    // Same leniency as supabase-kt's decoder: rows carry columns the models skip.
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `update payload always carries the late-fee fields`() {
        // Plain Json does not encode defaults, so this proves @EncodeDefault: an edit of
        // a flagged row (amount, notes) can never drop or reset its flag.
        val unflagged = Json.encodeToString(
            ManualTransactionInsert(year = 2026, month = 12, description = "Tarjeta prueba", amount = 1.0),
        )
        assertTrue(unflagged.contains("\"late_fee\":false"))
        assertTrue(unflagged.contains("\"alert_days_before\":7"))

        val flagged = Json.encodeToString(
            ManualTransactionInsert(
                year = 2026, month = 12, description = "Tarjeta prueba", amount = 1.0,
                lateFee = true, alertDaysBefore = 10,
            ),
        )
        assertTrue(flagged.contains("\"late_fee\":true"))
        assertTrue(flagged.contains("\"alert_days_before\":10"))
    }

    @Test
    fun `row decodes the late-fee columns`() {
        val row = json.decodeFromString<FullManualTransactionRow>(
            """{"id":4,"year":2026,"month":12,"day":15,"description":"Tarjeta prueba","amount":250.0,""" +
                """"is_paid":false,"late_fee":true,"alert_days_before":10,"created_at":"2026-11-29T00:00:00Z"}""",
        )
        assertTrue(row.lateFee)
        assertEquals(10, row.alertDaysBefore)
    }

    @Test
    fun `row decodes without the new columns as unflagged`() {
        val row = json.decodeFromString<FullManualTransactionRow>(
            """{"id":4,"year":2026,"month":12,"description":"Tarjeta prueba","amount":250.0,"is_paid":false}""",
        )
        assertFalse(row.lateFee)
        assertEquals(7, row.alertDaysBefore)
    }

    @Test
    fun `alert row decodes the RPC shape`() {
        val alert = json.decodeFromString<LateFeeAlertRow>(
            """{"id":3,"description":"Tarjeta prueba","amount":250.0,"due_date":"2026-12-01","days_until":-2}""",
        )
        assertEquals(LateFeeAlertRow(3, "Tarjeta prueba", 250.0, "2026-12-01", -2), alert)
    }

    @Test
    fun `set_late_fee result decodes the RPC shape`() {
        val rows = json.decodeFromString<List<SetLateFeeResult>>("""[{"updated":3,"forward_missing_day":1}]""")
        assertEquals(listOf(SetLateFeeResult(updated = 3, forwardMissingDay = 1)), rows)
    }

    @Test
    fun `inserted id decodes from insert with select`() {
        assertEquals(InsertedId(11), json.decodeFromString<InsertedId>("""{"id":11}"""))
    }
}
