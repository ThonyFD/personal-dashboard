package com.thonyfd.financedashboard.ui

import com.thonyfd.financedashboard.data.models.SetLateFeeResult

// Form rules for "Genera recargo" in Control. Twin of web/dashboard/src/lib/late-fee.ts
// and lateFeeLabel in packages/supabase-queries/src/late-fee.ts: same values and copy.

data class LateFeeValues(val lateFee: Boolean, val alertDaysBefore: Int)

/** What the "Genera recargo" fields hold while the owner edits them. */
data class LateFeeFormState(
    val lateFee: Boolean,
    /** Raw text of "Avisar días antes", so it can be empty while typing. */
    val daysText: String,
    /** "Aplicar a meses siguientes". */
    val applyForward: Boolean,
)

const val DEFAULT_ALERT_DAYS = 7
const val LATE_FEE_NEEDS_DAY = "Agrega el día de pago para activar alertas"
const val LATE_FEE_DAYS_RANGE = "Avisar días antes debe ser de 1 a 31"

/** The row saved but set_late_fee failed, so later months may not match. */
const val LATE_FEE_PARTIAL_SAVE =
    "Se guardó la transacción, pero no se pudo actualizar \"Genera recargo\". Revisa los meses siguientes."

private val WHOLE_NUMBER = Regex("^\\d+$")

fun lateFeeLabel(daysUntil: Int): String = when {
    daysUntil < -1 -> "VENCIDO hace ${-daysUntil} días"
    daysUntil == -1 -> "VENCIDO ayer"
    daysUntil == 0 -> "Hoy"
    daysUntil == 1 -> "Mañana"
    else -> "En $daysUntil días"
}

/** Whole number of days from 1 to 31, otherwise null. */
fun parseAlertDays(text: String): Int? {
    val trimmed = text.trim()
    if (!WHOLE_NUMBER.matches(trimmed)) return null
    val days = trimmed.toIntOrNull() ?: return null
    return if (days in 1..31) days else null
}

/**
 * Whether the save must call set_late_fee: on create (`saved` null) only when the
 * flag is on; on edit when the flag or the days differ from the saved row.
 */
fun lateFeeChanged(saved: LateFeeValues?, next: LateFeeValues): Boolean =
    if (saved == null) next.lateFee else saved != next

/**
 * Default of "Aplicar a meses siguientes": checked when the result is flag on,
 * unchecked when turning the flag off (stopping later alerts is explicit).
 */
fun applyForwardDefault(next: LateFeeValues): Boolean = next.lateFee

fun missingDayWarning(count: Int): String? = when {
    count <= 0 -> null
    count == 1 -> "1 mes siguiente no tiene día de pago y no avisará"
    else -> "$count meses siguientes no tienen día de pago y no avisarán"
}

fun initialLateFeeForm(saved: LateFeeValues?): LateFeeFormState {
    val values = saved ?: LateFeeValues(false, DEFAULT_ALERT_DAYS)
    return LateFeeFormState(values.lateFee, values.alertDaysBefore.toString(), applyForwardDefault(values))
}

/** Flips the flag and resets "Aplicar a meses siguientes" to its default. */
fun toggleLateFee(state: LateFeeFormState, lateFee: Boolean): LateFeeFormState =
    state.copy(lateFee = lateFee, applyForward = applyForwardDefault(LateFeeValues(lateFee, DEFAULT_ALERT_DAYS)))

/** Values to save; invalid days text keeps the saved days (or 7). */
fun lateFeeFormValues(state: LateFeeFormState, saved: LateFeeValues?): LateFeeValues =
    LateFeeValues(
        lateFee = state.lateFee,
        alertDaysBefore = parseAlertDays(state.daysText) ?: saved?.alertDaysBefore ?: DEFAULT_ALERT_DAYS,
    )

/** Why the form cannot save the flag yet, or null. `day` is the payment day field text. */
fun lateFeeFormError(state: LateFeeFormState, day: String): String? = when {
    !state.lateFee -> null
    parseAlertDays(day) == null -> LATE_FEE_NEEDS_DAY
    parseAlertDays(state.daysText) == null -> LATE_FEE_DAYS_RANGE
    else -> null
}

/**
 * Saves the row first, then set_late_fee when the late-fee values changed, so a
 * description edited in the same save propagates by its new text. Returns the
 * warning to show, or null.
 */
suspend fun saveWithLateFee(
    saveRow: suspend () -> Long,
    setLateFee: suspend (Long, LateFeeValues, Boolean) -> SetLateFeeResult,
    saved: LateFeeValues?,
    next: LateFeeValues,
    applyForward: Boolean,
): String? {
    val id = saveRow()
    if (!lateFeeChanged(saved, next)) return null
    val result = setLateFee(id, next, applyForward)
    return if (next.lateFee) missingDayWarning(result.forwardMissingDay) else null
}
