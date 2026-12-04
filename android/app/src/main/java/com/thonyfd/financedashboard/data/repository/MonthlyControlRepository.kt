package com.thonyfd.financedashboard.data.repository

import com.thonyfd.financedashboard.data.SupabaseConfig
import com.thonyfd.financedashboard.data.models.FullManualTransactionRow
import com.thonyfd.financedashboard.data.models.InsertedId
import com.thonyfd.financedashboard.data.models.IsPaidUpdate
import com.thonyfd.financedashboard.data.models.LateFeeAlertRow
import com.thonyfd.financedashboard.data.models.ManualTransactionInsert
import com.thonyfd.financedashboard.data.models.MonthlyIncomeInsert
import com.thonyfd.financedashboard.data.models.MonthlyIncomeRow
import com.thonyfd.financedashboard.data.models.SetLateFeeResult
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class MonthlyControlRepository {

    private val supabase = SupabaseConfig.client

    // ---- Transactions ----

    suspend fun fetchTransactions(year: Int, month: Int): List<FullManualTransactionRow> =
        supabase.from("manual_transactions")
            .select {
                filter {
                    eq("year", year)
                    eq("month", month)
                }
                order("day", Order.ASCENDING)
                order("description", Order.ASCENDING)
            }
            .decodeList<FullManualTransactionRow>()

    /** Inserts the row and returns its id, so set_late_fee can run on it right after. */
    suspend fun addTransaction(txn: ManualTransactionInsert): Long =
        supabase.from("manual_transactions")
            .insert(txn) { select(Columns.list("id")) }
            .decodeSingle<InsertedId>()
            .id

    suspend fun updateTransaction(id: Long, txn: ManualTransactionInsert) {
        supabase.from("manual_transactions")
            .update(txn) { filter { eq("id", id) } }
    }

    suspend fun deleteTransaction(id: Long) {
        supabase.from("manual_transactions")
            .delete { filter { eq("id", id) } }
    }

    suspend fun togglePaid(id: Long, newValue: Boolean) {
        supabase.from("manual_transactions")
            .update(IsPaidUpdate(isPaid = newValue)) { filter { eq("id", id) } }
    }

    suspend fun copyFromPreviousMonth(
        fromYear: Int, fromMonth: Int,
        toYear: Int, toMonth: Int
    ): Int {
        val prev = fetchTransactions(fromYear, fromMonth)
        prev.forEach { row ->
            supabase.from("manual_transactions").insert(
                ManualTransactionInsert(
                    year = toYear, month = toMonth,
                    day = row.day,
                    description = row.description,
                    amount = row.amount,
                    transactionType = row.transactionType,
                    paymentMethod = row.paymentMethod,
                    isPaid = false,
                    notes = row.notes,
                    lateFee = row.lateFee,
                    alertDaysBefore = row.alertDaysBefore
                )
            )
        }
        return prev.size
    }

    // ---- Late fees (rules live in the database, same as the web and the daily push) ----

    /** Today's late-fee alerts; the database picks today in America/Panama. */
    suspend fun fetchLateFeeAlerts(): List<LateFeeAlertRow> =
        supabase.postgrest.rpc("get_late_fee_alerts").decodeList<LateFeeAlertRow>()

    /** Writes the flag and days, optionally to later months with the same description. Never changes the day. */
    suspend fun setLateFee(
        id: Long,
        lateFee: Boolean,
        alertDaysBefore: Int,
        applyForward: Boolean
    ): SetLateFeeResult =
        supabase.postgrest.rpc(
            "set_late_fee",
            buildJsonObject {
                put("p_id", id)
                put("p_late_fee", lateFee)
                put("p_alert_days_before", alertDaysBefore)
                put("p_apply_forward", applyForward)
            }
        ).decodeList<SetLateFeeResult>().first()

    // ---- Incomes ----

    suspend fun fetchIncomes(year: Int, month: Int): List<MonthlyIncomeRow> =
        supabase.from("monthly_incomes")
            .select {
                filter {
                    eq("year", year)
                    eq("month", month)
                }
                order("source", Order.ASCENDING)
            }
            .decodeList<MonthlyIncomeRow>()

    suspend fun addIncome(income: MonthlyIncomeInsert) {
        supabase.from("monthly_incomes").insert(income)
    }

    suspend fun deleteIncome(id: Long) {
        supabase.from("monthly_incomes")
            .delete { filter { eq("id", id) } }
    }
}
