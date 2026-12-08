package com.thonyfd.financedashboard.ui

import com.thonyfd.financedashboard.ui.theme.AppTheme
import androidx.compose.runtime.key
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.lazy.itemsIndexed
import kotlinx.coroutines.CancellationException
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.thonyfd.financedashboard.data.models.*
import com.thonyfd.financedashboard.data.repository.MonthlyControlRepository
import kotlinx.coroutines.launch
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import android.widget.Toast
import android.util.Log
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------
private val BG           : Color@Composable get() = AppTheme.colors.bg
private val SURFACE      : Color@Composable get() = AppTheme.colors.surface
/** Dialogos y menus: opaco en Glass, igual a SURFACE en los demas skins. */
private val OVERLAY      : Color@Composable get() = AppTheme.overlay
private val TEAL         : Color@Composable get() = AppTheme.colors.accent
private val MUTED        : Color@Composable get() = AppTheme.colors.textSecondary
private val RED          : Color@Composable get() = AppTheme.colors.negative
private val ORANGE       : Color@Composable get() = AppTheme.colors.warning
private val GREEN        : Color@Composable get() = AppTheme.colors.positive
private val WHITE        : Color@Composable get() = AppTheme.colors.text
private val PURPLE       : Color@Composable get() = AppTheme.colors.depth

@Composable
fun typeColor(type: String?) = when (type) {
    "Inversión" -> GREEN
    "Deuda"     -> RED
    "Ahorro"    -> TEAL
    else        -> WHITE
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MonthlyControlScreen(padding: PaddingValues = PaddingValues()) {
    val repo = remember { MonthlyControlRepository() }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var ym by remember { mutableStateOf(YearMonth.now()) }
    var state by remember { mutableStateOf(MonthlyControlState(ym.year, ym.monthValue)) }
    var prevBalance by remember { mutableStateOf("0") }
    var showAddTxn by remember { mutableStateOf(false) }
    var editingTxn by remember { mutableStateOf<FullManualTransactionRow?>(null) }
    var showAddIncome by remember { mutableStateOf(false) }
    var showIncomes by remember { mutableStateOf(true) }
    var showCopyConfirm by remember { mutableStateOf(false) }
    var showDeleteTxn by remember { mutableStateOf<FullManualTransactionRow?>(null) }
    var searchQuery by remember { mutableStateOf("") }
    // Tracks whether data has been loaded at least once for the current month
    var hasLoaded by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var copying by remember { mutableStateOf(false) }
    var pendingPaid by remember { mutableStateOf<Set<Long>>(emptySet()) }
    // Today's late-fee alerts, whatever month is on screen.
    var lateFeeAlerts by remember { mutableStateOf<List<LateFeeAlertRow>>(emptyList()) }

    // Ejecuta una acción marcando un flag de carga mientras dura
    fun busy(setFlag: (Boolean) -> Unit, block: suspend () -> Unit) {
        scope.launch {
            setFlag(true)
            try { block() } finally { setFlag(false) }
        }
    }

    // Month label
    val monthLabel = remember(ym) {
        ym.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale("es")))
            .replaceFirstChar { it.uppercase() }
    }

    // Load data when month changes.
    // Shows full-screen loader only on first load per month (hasLoaded = false).
    // When called after actions (add/edit), hasLoaded is already true so the
    // LazyColumn stays alive and the scroll position is preserved.
    // Late-fee banner: today's alerts from the database. A failure hides the banner
    // and leaves the rest of the screen working.
    suspend fun reloadLateFeeAlerts() {
        lateFeeAlerts = try {
            repo.fetchLateFeeAlerts()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("MonthlyControl", "late-fee alerts failed: ${e.javaClass.simpleName}")
            emptyList()
        }
    }

    suspend fun load() {
        if (!hasLoaded) state = state.copy(isLoading = true, error = null)
        try {
            val txns = repo.fetchTransactions(ym.year, ym.monthValue)
            val incomes = repo.fetchIncomes(ym.year, ym.monthValue)
            state = state.copy(
                year = ym.year, month = ym.monthValue,
                transactions = txns, incomes = incomes,
                previousBalance = prevBalance.toDoubleOrNull() ?: 0.0,
                isLoading = false
            )
            hasLoaded = true
        } catch (e: CancellationException) {
            throw e // tab cambiada o pantalla cerrada: no es un error
        } catch (e: Exception) {
            state = state.copy(isLoading = false, error = e.message)
        }
        reloadLateFeeAlerts()
    }

    // "✓ Pagado" in the banner: marks the row paid and reloads month and banner.
    fun markLateFeePaid(id: Long) {
        if (id in pendingPaid) return
        scope.launch {
            pendingPaid = pendingPaid + id
            try {
                repo.togglePaid(id, true)
                load()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toast.makeText(context, "No se pudo marcar el pago", Toast.LENGTH_SHORT).show()
            } finally {
                pendingPaid = pendingPaid - id
            }
        }
    }

    // Reset hasLoaded when month changes so the loader shows again
    LaunchedEffect(ym) {
        hasLoaded = false
        load()
    }

    // Recompute previousBalance effect
    LaunchedEffect(prevBalance) {
        state = state.copy(previousBalance = prevBalance.toDoubleOrNull() ?: 0.0)
    }

    Scaffold(
        // La barra inferior de la pantalla padre ya ocupa el borde inferior: se respeta su alto
        // (padding.bottom incluye su inset) y este Scaffold no suma otra vez el inset inferior.
        modifier = Modifier.skinBackground().padding(bottom = padding.calculateBottomPadding()),
        contentWindowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Top),
        containerColor = if (AppTheme.glass != null) Color.Transparent else BG,
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { ym = ym.minusMonths(1) }) {
                            Icon(Icons.Default.ChevronLeft, null, tint = TEAL)
                        }
                        Text(
                            text = monthLabel,
                            style = MaterialTheme.typography.titleLarge,
                            color = WHITE
                        )
                        IconButton(onClick = { ym = ym.plusMonths(1) }) {
                            Icon(Icons.Default.ChevronRight, null, tint = TEAL)
                        }
                    }
                },
                actions = {
                    AppIconButton(Icons.Outlined.Refresh, "Actualizar", onClick = { if (!refreshing) busy({ refreshing = it }) { load() } }, loading = refreshing)
                    AppIconButton(Icons.Outlined.ContentCopy, "Copiar mes anterior", onClick = { showCopyConfirm = true })
                },
                colors = appTopBarColors()
            )
        },
        floatingActionButton = {
            FloatingActionButton(
                onClick = { showAddTxn = true },
                containerColor = TEAL,
                contentColor = AppTheme.colors.bg,
                shape = CircleShape
            ) {
                Icon(Icons.Default.Add, "Agregar transacción")
            }
        }
    ) { innerPadding ->

        if (state.isLoading) {
            Box(
                Modifier.fillMaxSize().padding(innerPadding),
                contentAlignment = Alignment.Center
            ) { CircularProgressIndicator(color = TEAL) }
            return@Scaffold
        }

        if (state.error != null) {
            Box(
                Modifier.fillMaxSize().padding(innerPadding),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
                    Text("No se pudo cargar el mes", color = WHITE, style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(6.dp))
                    Text(state.error ?: "", color = MUTED, style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(16.dp))
                    AppButton("Reintentar", onClick = { busy({ refreshing = it }) { load() } }, style = AppButtonStyle.Secondary, loading = refreshing)
                }
            }
            return@Scaffold
        }

        val displayedTransactions = remember(state.transactions, searchQuery) {
            state.transactions
                .filter { searchQuery.isBlank() || it.description.contains(searchQuery, ignoreCase = true) }
                .sortedWith(compareBy { it.isPaid })
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(innerPadding),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (lateFeeAlerts.isNotEmpty()) {
                item {
                    LateFeeBanner(
                        alerts = lateFeeAlerts,
                        pendingPaid = pendingPaid,
                        onPaid = { markLateFeePaid(it) }
                    )
                }
            }

            // Resumen del mes
            item { SummaryCards(state) }

            // Income section
            item {
                IncomeSection(
                    state = state,
                    prevBalance = prevBalance,
                    onPrevBalanceChange = { prevBalance = it },
                    expanded = showIncomes,
                    onToggle = { showIncomes = !showIncomes },
                    onAddIncome = { showAddIncome = true },
                    onDeleteIncome = { income ->
                        // Optimistic removal — remove from list immediately
                        state = state.copy(incomes = state.incomes.filter { it.id != income.id })
                        scope.launch {
                            try {
                                repo.deleteIncome(income.id)
                                Toast.makeText(context, "Ingreso eliminado", Toast.LENGTH_SHORT).show()
                            } catch (e: Exception) {
                                load() // Revert by reloading on error
                                Toast.makeText(context, "No se pudo eliminar el ingreso", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                )
            }

            // Transactions header
            item {
                SectionHeader(
                    "Pagos del mes",
                    trailing = "${state.paidCount} de ${state.paidCount + state.pendingCount} pagados"
                )
            }

            // Search filter
            item {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("Buscar pago") },
                    singleLine = true,
                    leadingIcon = { Icon(Icons.Default.Search, null, tint = MUTED, modifier = Modifier.size(18.dp)) },
                    trailingIcon = {
                        if (searchQuery.isNotEmpty()) {
                            IconButton(onClick = { searchQuery = "" }, modifier = Modifier.size(32.dp)) {
                                Icon(Icons.Default.Close, "Limpiar", tint = MUTED, modifier = Modifier.size(16.dp))
                            }
                        }
                    },
                    colors = appFieldColors(),
                    shape = RoundedCornerShape(14.dp)
                )
            }

            // Transaction list
            if (displayedTransactions.isEmpty()) {
                item {
                    Box(
                        Modifier.fillMaxWidth().padding(32.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            if (searchQuery.isBlank()) "Sin transacciones este mes" else "Sin resultados para \"$searchQuery\"",
                            color = MUTED, fontSize = 13.sp
                        )
                    }
                }
            } else {
                item {
                GroupedPanel {
                displayedTransactions.forEachIndexed { index, txn ->
                    key(txn.id) {
                    TransactionItem(
                        txn = txn,
                        showDivider = index > 0,
                        onTogglePaid = {
                            val newPaid = !txn.isPaid
                            // Optimistic update: flip the item in place — no reload, no scroll reset
                            state = state.copy(
                                transactions = state.transactions.map { t ->
                                    if (t.id == txn.id) t.copy(isPaid = newPaid) else t
                                }
                            )
                            scope.launch {
                                pendingPaid = pendingPaid + txn.id
                                try {
                                    repo.togglePaid(txn.id, newPaid)
                                    Toast.makeText(context, if (newPaid) "Marcado como pagado" else "Marcado como pendiente", Toast.LENGTH_SHORT).show()
                                    if (txn.lateFee) reloadLateFeeAlerts()
                                } catch (e: Exception) {
                                    // Revert optimistic change on error
                                    state = state.copy(
                                        transactions = state.transactions.map { t ->
                                            if (t.id == txn.id) t.copy(isPaid = !newPaid) else t
                                        }
                                    )
                                    Toast.makeText(context, "No se pudo guardar el cambio", Toast.LENGTH_SHORT).show()
                                } finally {
                                    pendingPaid = pendingPaid - txn.id
                                }
                            }
                        },
                        saving = txn.id in pendingPaid,
                        onEdit = { editingTxn = txn },
                        onDelete = { showDeleteTxn = txn }
                    )
                    }
                }
                }
                }
            }

            item { Spacer(Modifier.height(88.dp)) }
        }
    }

    // Add transaction dialog
    if (showAddTxn) {
        TransactionDialog(
            title = "Nueva Transacción",
            initial = null,
            year = ym.year, month = ym.monthValue,
            onDismiss = { showAddTxn = false },
            saving = saving,
            onSave = { insert, lateFee, applyForward ->
                if (!saving) busy({ saving = it }) {
                    var rowSaved = false
                    // Row first, then set_late_fee, so propagation matches the saved description.
                    runCatching {
                        saveWithLateFee(
                            saveRow = { repo.addTransaction(insert).also { rowSaved = true } },
                            setLateFee = { id, values, forward -> repo.setLateFee(id, values.lateFee, values.alertDaysBefore, forward) },
                            saved = null,
                            next = lateFee,
                            applyForward = applyForward
                        )
                    }
                        .onSuccess { warning ->
                            showAddTxn = false
                            Toast.makeText(context, "Transacción creada", Toast.LENGTH_SHORT).show()
                            warning?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
                            load()
                        }
                        .onFailure {
                            if (rowSaved) {
                                showAddTxn = false
                                Toast.makeText(context, LATE_FEE_PARTIAL_SAVE, Toast.LENGTH_LONG).show()
                                load()
                            } else {
                                Toast.makeText(context, "No se pudo crear la transacción", Toast.LENGTH_SHORT).show()
                            }
                        }
                }
            }
        )
    }

    // Edit transaction dialog
    editingTxn?.let { txn ->
        TransactionDialog(
            title = "Editar Transacción",
            initial = txn,
            year = ym.year, month = ym.monthValue,
            onDismiss = { editingTxn = null },
            saving = saving,
            onSave = { insert, lateFee, applyForward ->
                if (!saving) busy({ saving = it }) {
                    var rowSaved = false
                    runCatching {
                        saveWithLateFee(
                            saveRow = { repo.updateTransaction(txn.id, insert); rowSaved = true; txn.id },
                            setLateFee = { id, values, forward -> repo.setLateFee(id, values.lateFee, values.alertDaysBefore, forward) },
                            saved = LateFeeValues(txn.lateFee, txn.alertDaysBefore),
                            next = lateFee,
                            applyForward = applyForward
                        )
                    }
                        .onSuccess { warning ->
                            editingTxn = null
                            Toast.makeText(context, "Transacción actualizada", Toast.LENGTH_SHORT).show()
                            warning?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
                            load()
                        }
                        .onFailure {
                            if (rowSaved) {
                                editingTxn = null
                                Toast.makeText(context, LATE_FEE_PARTIAL_SAVE, Toast.LENGTH_LONG).show()
                                load()
                            } else {
                                Toast.makeText(context, "No se pudo actualizar", Toast.LENGTH_SHORT).show()
                            }
                        }
                }
            }
        )
    }

    // Add income dialog
    if (showAddIncome) {
        IncomeDialog(
            year = ym.year, month = ym.monthValue,
            onDismiss = { showAddIncome = false },
            saving = saving,
            onSave = { insert ->
                if (!saving) busy({ saving = it }) {
                    runCatching { repo.addIncome(insert) }
                        .onSuccess { showAddIncome = false; Toast.makeText(context, "Ingreso agregado", Toast.LENGTH_SHORT).show(); load() }
                        .onFailure { Toast.makeText(context, "No se pudo agregar el ingreso", Toast.LENGTH_SHORT).show() }
                }
            }
        )
    }

    // Delete confirmation
    showDeleteTxn?.let { txn ->
        AlertDialog(
            onDismissRequest = { showDeleteTxn = null },
            containerColor = OVERLAY,
            title = { Text("Eliminar", color = WHITE) },
            text = { Text("¿Eliminar \"${txn.description}\"?", color = MUTED) },
            confirmButton = {
                AppButton("Eliminar", style = AppButtonStyle.Danger, onClick = {
                    // Optimistic removal — remove from list before API call
                    state = state.copy(transactions = state.transactions.filter { it.id != txn.id })
                    showDeleteTxn = null
                    scope.launch {
                        try {
                            repo.deleteTransaction(txn.id)
                            Toast.makeText(context, "Transacción eliminada", Toast.LENGTH_SHORT).show()
                            if (txn.lateFee) reloadLateFeeAlerts()
                        } catch (e: Exception) {
                            load() // Revert by reloading on error
                            Toast.makeText(context, "No se pudo eliminar", Toast.LENGTH_SHORT).show()
                        }
                    }
                })
            },
            dismissButton = {
                AppButton("Cancelar", onClick = { showDeleteTxn = null }, style = AppButtonStyle.Text)
            }
        )
    }

    // Copy from previous month confirmation
    if (showCopyConfirm) {
        val prevYm = ym.minusMonths(1)
        val prevLabel = prevYm.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale("es")))
            .replaceFirstChar { it.uppercase() }
        AlertDialog(
            onDismissRequest = { showCopyConfirm = false },
            containerColor = OVERLAY,
            title = { Text("Copiar del mes anterior", color = WHITE) },
            text = {
                Text(
                    "¿Copiar las transacciones de $prevLabel a $monthLabel?\n\nSe copiarán como pendientes.",
                    color = MUTED
                )
            },
            confirmButton = {
                AppButton("Copiar", style = AppButtonStyle.Text, loading = copying, onClick = {
                    if (!copying) busy({ copying = it }) {
                        runCatching { repo.copyFromPreviousMonth(prevYm.year, prevYm.monthValue, ym.year, ym.monthValue) }
                            .onSuccess { showCopyConfirm = false; Toast.makeText(context, "Mes anterior copiado", Toast.LENGTH_SHORT).show(); load() }
                            .onFailure { Toast.makeText(context, "No se pudo copiar el mes", Toast.LENGTH_SHORT).show() }
                    }
                })
            },
            dismissButton = {
                AppButton("Cancelar", onClick = { showCopyConfirm = false }, style = AppButtonStyle.Text, enabled = !copying)
            }
        )
    }
}

// ---------------------------------------------------------------------------
// Income Section
// ---------------------------------------------------------------------------
@Composable
private fun IncomeSection(
    state: MonthlyControlState,
    prevBalance: String,
    onPrevBalanceChange: (String) -> Unit,
    expanded: Boolean,
    onToggle: () -> Unit,
    onAddIncome: () -> Unit,
    onDeleteIncome: (MonthlyIncomeRow) -> Unit
) {
    GroupedPanel {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { onToggle() }.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text("Ingresos", color = WHITE, style = MaterialTheme.typography.titleSmall)
                Text(
                    "${state.incomes.size} ${if (state.incomes.size == 1) "fuente" else "fuentes"}",
                    color = MUTED,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            MoneyText(state.totalIncome, color = WHITE, fontSize = 17)
            Spacer(Modifier.width(6.dp))
            Icon(
                if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                if (expanded) "Contraer" else "Expandir",
                tint = MUTED, modifier = Modifier.size(20.dp)
            )
        }

        if (expanded) {
            state.incomes.forEach { income ->
                PanelDivider(startIndent = 16.dp)
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(income.source, color = WHITE, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                    MoneyText(income.amount, color = WHITE, fontSize = 14)
                    IconButton(onClick = { onDeleteIncome(income) }, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Default.Close, "Eliminar ingreso", tint = AppTheme.colors.textPassive, modifier = Modifier.size(16.dp))
                    }
                }
            }

            PanelDivider(startIndent = 16.dp)
            TextButton(onClick = onAddIncome, modifier = Modifier.padding(horizontal = 4.dp)) {
                Icon(Icons.Default.Add, null, tint = TEAL, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("Agregar ingreso", color = TEAL, style = MaterialTheme.typography.labelLarge)
            }

            PanelDivider(startIndent = 0.dp)
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Saldo anterior", color = MUTED, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                OutlinedTextField(
                    value = prevBalance,
                    onValueChange = onPrevBalanceChange,
                    modifier = Modifier.width(140.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    textStyle = AppTheme.moneyStyle.copy(color = WHITE, fontSize = 15.sp),
                    colors = appFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    prefix = { Text("$", color = MUTED) }
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Disponible", color = MUTED, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                MoneyText(state.available, color = WHITE, fontSize = 16)
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Resumen: saldo final como cifra principal y desglose en un solo panel
// ---------------------------------------------------------------------------
@Composable
private fun SummaryCards(state: MonthlyControlState) {
    val positive = state.saldoFinal >= 0
    val formatted = String.format("%,.2f", kotlin.math.abs(state.saldoFinal))

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column(Modifier.padding(top = 8.dp, start = 2.dp)) {
            Text("Saldo final del mes", color = MUTED, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    (if (positive) "" else "−") + "$",
                    color = if (positive) MUTED else RED,
                    style = AppTheme.moneyStyle.copy(fontFamily = AppTheme.fonts.display), fontSize = 26.sp,
                    modifier = Modifier.padding(bottom = 7.dp, end = 2.dp)
                )
                Text(
                    formatted.substringBeforeLast('.'),
                    color = if (positive) WHITE else RED,
                    style = AppTheme.moneyStyle.copy(fontFamily = AppTheme.fonts.display), fontSize = 46.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-1.2).sp
                )
                Text(
                    "." + formatted.substringAfterLast('.'),
                    color = MUTED, style = AppTheme.moneyStyle.copy(fontFamily = AppTheme.fonts.display), fontSize = 22.sp,
                    modifier = Modifier.padding(bottom = 8.dp)
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                "Ingresos ${money(state.totalIncome)}  ·  Gasto total ${money(state.totalSpent)}",
                color = MUTED,
                style = MaterialTheme.typography.bodySmall
            )
        }

        GroupedPanel {
            Row(Modifier.fillMaxWidth()) {
                MetricCard("Gastos", state.totalGastos, WHITE, Modifier.weight(1f))
                VerticalHairline()
                MetricCard("Inversión", state.totalInversion, GREEN, Modifier.weight(1f))
            }
            PanelDivider(startIndent = 0.dp)
            Row(Modifier.fillMaxWidth()) {
                MetricCard("Deuda", state.totalDeuda, RED, Modifier.weight(1f))
                VerticalHairline()
                MetricCard("Ahorro", state.totalAhorro, TEAL, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun VerticalHairline() {
    Box(Modifier.width(1.dp).height(64.dp).background(AppTheme.colors.hairline))
}

@Composable
private fun MetricCard(label: String, amount: Double, color: Color, modifier: Modifier = Modifier) {
    Column(modifier = modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(6.dp).background(color, CircleShape))
            Spacer(Modifier.width(6.dp))
            Text(label, color = MUTED, style = MaterialTheme.typography.bodySmall)
        }
        Spacer(Modifier.height(4.dp))
        MoneyText(amount, color = WHITE, fontSize = 17)
    }
}

// ---------------------------------------------------------------------------
// Late-fee banner: today's alerts, whatever month is on screen
// ---------------------------------------------------------------------------
@Composable
private fun LateFeeBanner(
    alerts: List<LateFeeAlertRow>,
    pendingPaid: Set<Long>,
    onPaid: (Long) -> Unit
) {
    val shape = RoundedCornerShape(PanelRadius)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(SURFACE)
            .border(1.dp, ORANGE.copy(alpha = 0.45f), shape)
            .padding(vertical = 6.dp)
    ) {
        Text(
            "⚠️ Pagos con recargo",
            color = WHITE,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 4.dp)
        )
        alerts.forEachIndexed { index, alert ->
            key(alert.id) {
                if (index > 0) PanelDivider(startIndent = 16.dp)
                val accent = if (alert.daysUntil < 0) RED else ORANGE
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            lateFeeLabel(alert.daysUntil),
                            color = accent,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            alert.description,
                            color = WHITE,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    MoneyText(alert.amount, color = accent, fontSize = 14)
                    Spacer(Modifier.width(4.dp))
                    AppButton(
                        "✓ Pagado",
                        onClick = { onPaid(alert.id) },
                        style = AppButtonStyle.Text,
                        loading = alert.id in pendingPaid
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Transaction Item: toca para editar, mantén presionado para eliminar
// ---------------------------------------------------------------------------
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TransactionItem(
    txn: FullManualTransactionRow,
    modifier: Modifier = Modifier,
    showDivider: Boolean = false,
    saving: Boolean = false,
    onTogglePaid: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    val typeColor = typeColor(txn.transactionType)
    val typeLabel = TRANSACTION_TYPE_LABELS[txn.transactionType ?: ""] ?: "Gasto"
    val meta = listOfNotNull(typeLabel, txn.paymentMethod, txn.notes).joinToString(" · ")

    Column(modifier) {
        if (showDivider) PanelDivider()
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(onClick = onEdit, onLongClick = onDelete)
                .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Día del mes
            Column(Modifier.width(36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = txn.day?.toString() ?: "–",
                    color = if (txn.isPaid) MUTED else WHITE,
                    style = AppTheme.moneyStyle, fontSize = 18.sp, fontWeight = FontWeight.Medium
                )
                Box(Modifier.size(width = 14.dp, height = 2.dp).background(typeColor.copy(alpha = 0.8f), RoundedCornerShape(1.dp)))
            }

            Spacer(Modifier.width(14.dp))

            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = txn.description,
                        color = if (txn.isPaid) MUTED else WHITE,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    if (txn.lateFee) {
                        val hint = "Genera recargo · avisa ${txn.alertDaysBefore} días antes"
                        Spacer(Modifier.width(6.dp))
                        Text("⏰", fontSize = 12.sp, modifier = Modifier.semantics { contentDescription = hint })
                    }
                }
                Text(meta, color = MUTED, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            Spacer(Modifier.width(10.dp))
            MoneyText(txn.amount, color = if (txn.isPaid) MUTED else WHITE, fontSize = 15)
            Spacer(Modifier.width(12.dp))
            CheckCircle(checked = txn.isPaid, onClick = onTogglePaid, size = 28.dp, loading = saving)
        }
    }
}

// ---------------------------------------------------------------------------
// Add / Edit Transaction Dialog
// ---------------------------------------------------------------------------
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TransactionDialog(
    title: String,
    initial: FullManualTransactionRow?,
    year: Int,
    month: Int,
    onDismiss: () -> Unit,
    saving: Boolean = false,
    onSave: (ManualTransactionInsert, LateFeeValues, applyForward: Boolean) -> Unit
) {
    val savedLateFee = remember(initial) { initial?.let { LateFeeValues(it.lateFee, it.alertDaysBefore) } }
    var lateFeeForm by remember { mutableStateOf(initialLateFeeForm(savedLateFee)) }
    var day by remember { mutableStateOf(initial?.day?.toString() ?: "") }
    var description by remember { mutableStateOf(initial?.description ?: "") }
    var amount by remember { mutableStateOf(initial?.amount?.toString() ?: "") }
    var txnType by remember { mutableStateOf(initial?.transactionType ?: "") }
    var paymentMethod by remember { mutableStateOf(initial?.paymentMethod ?: "") }
    var isPaid by remember { mutableStateOf(initial?.isPaid ?: false) }
    var notes by remember { mutableStateOf(initial?.notes ?: "") }
    var typeExpanded by remember { mutableStateOf(false) }
    var methodExpanded by remember { mutableStateOf(false) }

    Dialog(onDismissRequest = onDismiss) {
        Card(
            modifier = Modifier.fillMaxWidth().padding(8.dp),
            colors = CardDefaults.cardColors(containerColor = OVERLAY),
            shape = RoundedCornerShape(16.dp)
        ) {
            Column(
                modifier = Modifier
                    .padding(20.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(title, color = WHITE, fontSize = 18.sp, fontWeight = FontWeight.Bold)

                // Day + Description
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = day, onValueChange = { day = it },
                        label = { Text("Día", color = MUTED) },
                        modifier = Modifier.width(80.dp),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        colors = inputColors()
                    )
                    OutlinedTextField(
                        value = description, onValueChange = { description = it },
                        label = { Text("Descripción *", color = MUTED) },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                        colors = inputColors()
                    )
                }

                // Amount
                OutlinedTextField(
                    value = amount, onValueChange = { amount = it },
                    label = { Text("Monto *", color = MUTED) },
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    prefix = { Text("$", color = MUTED) },
                    colors = inputColors()
                )

                // Transaction Type dropdown
                ExposedDropdownMenuBox(
                    expanded = typeExpanded,
                    onExpandedChange = { typeExpanded = it }
                ) {
                    OutlinedTextField(
                        value = TRANSACTION_TYPE_LABELS[txnType] ?: "Gasto Normal",
                        onValueChange = {},
                        readOnly = true,
                        label = { Text("Tipo", color = MUTED) },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = typeExpanded) },
                        modifier = Modifier.fillMaxWidth().menuAnchor(),
                        colors = inputColors()
                    )
                    ExposedDropdownMenu(
                        expanded = typeExpanded,
                        onDismissRequest = { typeExpanded = false },
                        modifier = Modifier.background(OVERLAY)
                    ) {
                        TRANSACTION_TYPES.forEach { type ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        TRANSACTION_TYPE_LABELS[type] ?: "Gasto Normal",
                                        color = typeColor(type.ifEmpty { null })
                                    )
                                },
                                onClick = { txnType = type; typeExpanded = false }
                            )
                        }
                    }
                }

                // Payment Method dropdown
                ExposedDropdownMenuBox(
                    expanded = methodExpanded,
                    onExpandedChange = { methodExpanded = it }
                ) {
                    OutlinedTextField(
                        value = paymentMethod.ifEmpty { "Seleccionar..." },
                        onValueChange = {},
                        readOnly = true,
                        label = { Text("Forma de pago", color = MUTED) },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = methodExpanded) },
                        modifier = Modifier.fillMaxWidth().menuAnchor(),
                        colors = inputColors()
                    )
                    ExposedDropdownMenu(
                        expanded = methodExpanded,
                        onDismissRequest = { methodExpanded = false },
                        modifier = Modifier.background(OVERLAY)
                    ) {
                        DropdownMenuItem(
                            text = { Text("-", color = MUTED) },
                            onClick = { paymentMethod = ""; methodExpanded = false }
                        )
                        PAYMENT_METHODS.forEach { method ->
                            DropdownMenuItem(
                                text = { Text(method, color = WHITE) },
                                onClick = { paymentMethod = method; methodExpanded = false }
                            )
                        }
                    }
                }

                // Notes
                OutlinedTextField(
                    value = notes, onValueChange = { notes = it },
                    label = { Text("Notas", color = MUTED) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    colors = inputColors()
                )

                // Paid toggle
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("Estado:", color = MUTED, fontSize = 14.sp)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (isPaid) "Pagado ✓" else "Pendiente ⏳",
                            color = if (isPaid) GREEN else ORANGE,
                            fontSize = 14.sp, fontWeight = FontWeight.Medium
                        )
                        Spacer(Modifier.width(8.dp))
                        Switch(
                            checked = isPaid,
                            onCheckedChange = { isPaid = it },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = GREEN,
                                checkedTrackColor = GREEN.copy(alpha = 0.4f),
                                uncheckedThumbColor = ORANGE,
                                uncheckedTrackColor = ORANGE.copy(alpha = 0.3f)
                            )
                        )
                    }
                }

                // Genera recargo
                val lateFeeValues = lateFeeFormValues(lateFeeForm, savedLateFee)
                val lateFeeError = lateFeeFormError(lateFeeForm, day)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("Genera recargo", color = MUTED, fontSize = 14.sp)
                    Switch(
                        checked = lateFeeForm.lateFee,
                        onCheckedChange = { lateFeeForm = toggleLateFee(lateFeeForm, it) },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = ORANGE,
                            checkedTrackColor = ORANGE.copy(alpha = 0.4f)
                        )
                    )
                }
                if (lateFeeError != null) {
                    Text(lateFeeError, color = RED, fontSize = 12.sp)
                }
                if (lateFeeForm.lateFee) {
                    OutlinedTextField(
                        value = lateFeeForm.daysText,
                        onValueChange = { lateFeeForm = lateFeeForm.copy(daysText = it) },
                        label = { Text("Avisar días antes", color = MUTED) },
                        modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        singleLine = true,
                        colors = inputColors()
                    )
                }
                if (lateFeeChanged(savedLateFee, lateFeeValues)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { lateFeeForm = lateFeeForm.copy(applyForward = !lateFeeForm.applyForward) },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = lateFeeForm.applyForward,
                            onCheckedChange = { lateFeeForm = lateFeeForm.copy(applyForward = it) },
                            colors = CheckboxDefaults.colors(checkedColor = TEAL, uncheckedColor = MUTED)
                        )
                        Text("Aplicar a meses siguientes", color = WHITE, fontSize = 14.sp)
                    }
                }

                // Buttons
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    AppButton("Cancelar", onClick = onDismiss, style = AppButtonStyle.Text, enabled = !saving)
                    Spacer(Modifier.width(8.dp))
                    AppButton(
                        "Guardar",
                        loading = saving,
                        enabled = description.isNotBlank() && amount.isNotBlank() && lateFeeError == null,
                        onClick = {
                            onSave(
                                ManualTransactionInsert(
                                    year = year, month = month,
                                    day = day.trim().toIntOrNull(),
                                    description = description.trim(),
                                    amount = amount.toDoubleOrNull() ?: 0.0,
                                    transactionType = txnType.ifEmpty { null },
                                    paymentMethod = paymentMethod.ifEmpty { null },
                                    isPaid = isPaid,
                                    notes = notes.trim().ifEmpty { null },
                                    lateFee = lateFeeValues.lateFee,
                                    alertDaysBefore = lateFeeValues.alertDaysBefore
                                ),
                                lateFeeValues,
                                lateFeeForm.applyForward
                            )
                        }
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Add Income Dialog
// ---------------------------------------------------------------------------
@Composable
private fun IncomeDialog(
    year: Int,
    month: Int,
    onDismiss: () -> Unit,
    saving: Boolean = false,
    onSave: (MonthlyIncomeInsert) -> Unit
) {
    var source by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss) {
        Card(
            modifier = Modifier.fillMaxWidth().padding(8.dp),
            colors = CardDefaults.cardColors(containerColor = OVERLAY),
            shape = RoundedCornerShape(16.dp)
        ) {
            Column(
                modifier = Modifier.padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Nuevo Ingreso", color = WHITE, fontSize = 18.sp, fontWeight = FontWeight.Bold)

                OutlinedTextField(
                    value = source, onValueChange = { source = it },
                    label = { Text("Fuente *", color = MUTED) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    colors = inputColors()
                )
                OutlinedTextField(
                    value = amount, onValueChange = { amount = it },
                    label = { Text("Monto *", color = MUTED) },
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    prefix = { Text("$", color = MUTED) },
                    colors = inputColors()
                )
                OutlinedTextField(
                    value = notes, onValueChange = { notes = it },
                    label = { Text("Notas", color = MUTED) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    colors = inputColors()
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                ) {
                    AppButton("Cancelar", onClick = onDismiss, style = AppButtonStyle.Text, enabled = !saving)
                    Spacer(Modifier.width(8.dp))
                    AppButton(
                        "Guardar",
                        loading = saving,
                        enabled = source.isNotBlank() && amount.isNotBlank(),
                        onClick = {
                            onSave(
                                MonthlyIncomeInsert(
                                    year = year, month = month,
                                    source = source.trim(),
                                    amount = amount.toDoubleOrNull() ?: 0.0,
                                    notes = notes.trim().ifEmpty { null }
                                )
                            )
                        }
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Input field colours helper
// ---------------------------------------------------------------------------
@Composable
private fun inputColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = TEAL,
    unfocusedBorderColor = AppTheme.colors.hairline,
    focusedLabelColor = TEAL,
    cursorColor = TEAL,
    focusedTextColor = WHITE,
    unfocusedTextColor = WHITE
)
