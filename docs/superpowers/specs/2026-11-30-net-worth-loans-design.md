# Patrimonio y préstamos: diseño

Fecha: 2026-11-30. Estado: diseño aprobado por el dueño el 2026-11-30.

## Intención

El sistema sabe cuánto se gasta (transacciones, control mensual, topes), pero no cuánto se tiene ni cuánto se debe. Hoy los saldos de cuentas y deudas viven fuera, en los archivos del proyecto de finanzas, y se actualizan leyendo la banca en línea. Eso deja tres puntos ciegos en el plan de deudas: el avance real mes a mes, el patrimonio neto y los préstamos que no se comportan como deberían. Una revisión a mano puede pasar por alto, por ejemplo, un préstamo que reinicia su plazo al renovarse o uno cuyo saldo va por encima de su tabla de amortización.

Meta: dos páginas dentro de `/finance`, "Patrimonio" (activos, pasivos y patrimonio) y "Préstamos" (una ficha por deuda), con historial de saldos, para seguir el plan mes a mes y que las desviaciones aparezcan solas.

## Objetivos

- Registrar activos y pasivos con sus condiciones, y guardar cada saldo con su fecha y su fuente: historial, no solo el último valor.
- Dos cifras de patrimonio por mes:
  - **Patrimonio total**: dinero disponible + jubilación (fondo de pensiones) + bienes (casa, auto) - todas las deudas.
  - **Patrimonio líquido**: dinero disponible - deudas sin bien detrás (TDC, préstamo personal, extrafinanciamiento, compras en cuotas).
- Por préstamo: saldo, tasa, cuota, día de pago, cuotas pagadas y totales, fecha estimada de fin, intereses y comisiones que faltan y costo efectivo mensual.
- Comparar el saldo real con el que debería tener según su amortización y avisar cuando se aparte.
- Simular el pago de las deudas (avalancha y bola de nieve) con un pago extra mensual y abonos puntuales, como los décimos.
- Actualizar un saldo desde la web en menos de 30 segundos. Claude puede seguir cargándolos por SQL con el conector de Supabase, y consultar el estado de cualquier préstamo con `SELECT * FROM loan_status()`.

## Fuera de alcance

- Conexión automática con los bancos (scraping, open banking).
- Inversiones con precio de mercado y multimoneda. Todo en USD.
- Android: vendrá en su propio diseño, como pasó con presupuestos.
- Cambios en `budget_status()` o en las alertas de compra.
- Crear o editar partidas y condiciones de préstamo desde la web. En este diseño la web solo escribe saldos; partidas y condiciones se cargan por SQL.
- Snapshots automáticos desde correos (avisos de cuota pagada, estados de cuenta con el detalle de cada cuota). Necesitan cambios en el ingestor y van en su propio diseño, después de la fase 3.
- Lectura de estados de cuenta en PDF.

## Anti-objetivos

- Saldos reales o números completos de cuentas y préstamos en el repo (es público). Se cargan a mano en el SQL editor o por el conector, igual que los topes de `budgets`. En la base, solo alias y últimos 4 dígitos.
- Montos, nombres de partidas o saldos en los logs de GitHub Actions (son públicos). Solo ids y conteos.
- Contar cuentas de terceros (por ejemplo, la de un familiar) como activo propio: no se cargan.
- Duplicar el control mensual: las cuotas siguen en `manual_transactions`. Esta sección guarda saldos y condiciones, no el calendario de pagos.
- Un patrimonio que parezca exacto con valores inventados: todo lo estimado se marca como estimado, y la tarjeta del patrimonio total lo dice.

## Restricciones y hechos

- Supabase Postgres. RLS "Owner only" con `public.is_owner()`, `REVOKE` a `anon`, trigger `update_updated_at_column()`, migraciones con fecha en `supabase/migrations` y datos reales cargados a mano. Patrón de referencia: `20261123000002_budgets.sql`.
- Las funciones de cálculo siguen a `budget_status()`: `LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public`, `REVOKE ALL ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated, service_role`. Fecha por defecto: hoy en America/Panama.
- Web: React + Vite + TanStack Query + Recharts, rutas `/finance/*`, menú en `financeLinks` de `web/dashboard/src/App.tsx`, Brand Book (`design/BRAND_BOOK.md`) como fuente visual. Las consultas compartidas viven en `packages/supabase-queries` con pruebas en vitest; la web las envuelve en `web/dashboard/src/api/*-client.ts` (patrón de `budgets-client.ts`).
- Los push solo salen de scripts en GitHub Actions con el service role: `scripts/production/budget-alerts.ts` (sync cada 15 min) y `scripts/production/send-notifications.ts` (recordatorio diario de pagos), ambos con `lib/push`. La web no puede mandar un push.
- `manual_transactions` (control mensual) ya tiene las cuotas con `transaction_type = 'Deuda'` y `payment_method`. `get_pending_payments_next_days()` alimenta el recordatorio diario.
- La página Goals guarda metas en localStorage e incluye el tipo `debt_reduction`.
- Tipos de deuda que el modelo debe soportar: hipoteca, préstamo de auto, préstamo personal, TDC revolvente, extrafinanciamiento dentro de una TDC, compras a 0 % en cuotas dentro de una TDC y plan de pago sin intereses de un proveedor, por ejemplo escolar (0 %, no financiero).

## Enfoques considerados

Modelo de datos:

- **A. Una tabla de partidas (activos y pasivos) + historial de saldos + condiciones de préstamo aparte.** Flexible y con poco código: el balance sale de una sola consulta. **Elegido.**
- B. Tablas separadas por tipo (cuentas, préstamos, tarjetas, bienes). Más estricto, pero multiplica formularios y consultas sin ganar nada que se necesite.
- C. Guardar los saldos en `manual_transactions` con un tipo nuevo. Descartado: el control es un calendario de pagos, no un balance.

Dónde vive la matemática de los préstamos:

- **1. En SQL (`balance_latest`, `net_worth_by_month`, `loan_status`), simulador en TypeScript.** Sigue el precedente de `budget_status()`: una sola fuente de números para la web, el sync y Claude por el conector. Costo: la fórmula de la cuota existe en SQL y en el simulador; se cubre con los mismos casos de prueba en ambos lados. **Elegido por el dueño.**
- 2. Toda la matemática en TypeScript, SQL solo agrega. Una sola implementación, pero Claude ya no podría consultar el estado de un préstamo por SQL, justo lo que hoy causa los puntos ciegos.

Cifras de patrimonio (decisiones del dueño):

- Dos cifras, total y líquido (opción B), en vez de una sola con todo o una sin bienes.
- La hipoteca y el préstamo del auto se restan solo contra su bien, dentro del total (opción ii). El líquido resta solo deudas sin bien detrás.

## Diseño

### Convenciones de valores

- `balance` es siempre positivo; el signo lo da `kind`.
- En préstamos, `balance` es el **saldo de capital**: lo que costaría cancelar hoy, sin intereses futuros. En TDC, el saldo total de la tarjeta.
- Una TDC con extrafinanciamiento o compras en cuotas: cada pieza es su propia partida, y el saldo de la tarjeta se registra **sin** el capital pendiente de sus hijas, para no contar dos veces. *(Llamada del diseñador; ver "Llamadas a revisar".)*
- `annual_rate` se guarda en porcentaje (12 = 12 % anual), como lo muestran los bancos. Tasa mensual `r = annual_rate / 100 / 12`.
- `payment_amount` es la cuota total que cobra el banco; `fixed_monthly_fees` es la parte de esa cuota que son comisiones y seguros fijos. La cuota de capital + interés es `A = payment_amount - fixed_monthly_fees`.

### Datos (migración de la fase 1)

`balance_items`: una fila por cada cosa que se tiene o se debe.

- `id bigserial PK`, `kind` (`asset` | `liability`), `type`:
  - activos: `cash`, `savings`, `pension`, `investment`, `property`, `vehicle`, `other`;
  - pasivos: `mortgage`, `auto_loan`, `personal_loan`, `credit_card`, `card_installment`, `card_extrafinancing`, `school_plan`, `other`.
  - `CHECK` que el `type` corresponda al `kind`.
- `name` (alias, por ejemplo "Ahorro Banco A"), `institution`, `last4` (`CHECK last4 ~ '^[0-9]{4}$'`).
- `parent_item_id` → `balance_items(id)`: solo para `card_installment` y `card_extrafinancing`, y el padre debe ser un `credit_card`.
- `secured_by_item_id` → `balance_items(id)`: solo en pasivos, y debe apuntar a un activo (hipoteca → casa, préstamo de auto → auto). Es lo que separa deuda con bien de deuda sin bien.
- `liquidity` (`liquid` | `retirement` | `illiquid`): obligatorio en activos, nulo en pasivos.
- `counts_as_debt boolean NOT NULL DEFAULT true`: `false` en un plan de pago sin costo (por ejemplo, escolar). Un pasivo con `false` aparece en la tabla pero queda fuera de los totales de deuda, de los dos patrimonios y del simulador.
- `owner_scope` (`own` | `household`): las dos cuentan igual; solo sirve para mostrar. Las cuentas de terceros no se cargan.
- `is_active`, `opened_on`, `closed_on`, `notes`, `sort_order`, `created_at`, `updated_at` (trigger `update_updated_at_column()`).
- Las reglas que cruzan filas (`parent_item_id`, `secured_by_item_id`) se validan con un trigger `BEFORE INSERT OR UPDATE`.

`balance_snapshots`: el historial.

- `id bigserial PK`, `item_id` → `balance_items(id) ON DELETE CASCADE`, `as_of date`, `balance numeric(14,2) CHECK (balance >= 0)`.
- `source` (`online_banking` | `statement` | `app_screenshot` | `calculated` | `estimate`).
- `installments_paid`, `installments_total` (opcionales), `notes`, `created_at`.
- `UNIQUE (item_id, as_of, source)`. Guardar dos veces el mismo día con la misma fuente reemplaza el valor (upsert).
- **TDC al corte** (pregunta abierta 4): el saldo al corte es un snapshot con `source = 'statement'` y `as_of` = fecha de corte; el saldo actual es otro snapshot con `online_banking`. Esto reemplaza la columna `statement_balance` del borrador: la serie de cortes sale de filtrar por `source`, y la alerta "la TDC sube de un corte a otro" compara dos filas `statement` consecutivas.
- Si hay varios snapshots el mismo `as_of`, gana el de mayor prioridad de fuente: `statement` > `online_banking` > `app_screenshot` > `calculated` > `estimate`.

`loan_terms`: condiciones, una fila por pasivo que tiene plan de pago.

- `item_id PK` → `balance_items(id) ON DELETE CASCADE`.
- `original_amount`, `annual_rate`, `rate_basis` (`nominal` | `flat` | `revolving_monthly`), `term_months`, `payment_amount`, `payment_day`, `first_payment_on`.
- `fixed_monthly_fees` (default 0), `min_payment_pct` (TDC), `statement_day`, `due_days_after_statement`, `balloon_amount` (default 0).
- `prepayment_terms`, `verified_on`, `notes`, `created_at`, `updated_at`.
- **Renovación**: un préstamo renovado (nuevo plazo, nuevo monto) es una partida nueva con sus propias condiciones; la vieja se cierra con `closed_on`. Así la curva vieja no contamina la nueva. `loan_terms` no guarda versiones.

RLS "Owner only" en las tres tablas, `REVOKE ALL ... FROM anon` en tablas y secuencias, igual que `budgets`.

### Cálculos en SQL (migración de la fase 1)

Las tres funciones, `SECURITY INVOKER`, con fecha por defecto hoy en America/Panama. Una partida está activa en una fecha si `opened_on` es nulo o anterior, y `closed_on` es nulo o posterior.

**`balance_latest(p_as_of date)`**: una fila por partida activa a esa fecha, con su último snapshot `<= p_as_of` (desempate por prioridad de fuente). Devuelve los campos de la partida, `as_of`, `balance`, `source`, `installments_paid`, `installments_total`, `days_since_update`, `is_estimate` (`source = 'estimate'`) e `is_stale` (`days_since_update > 35`). Partidas sin snapshot salen con `balance` nulo, para que la tabla diga "sin saldo".

**`net_worth_by_month(p_from date, p_to date)`**: una fila por mes; el corte es el último día del mes, o `p_to` si cae antes. Para cada partida activa toma su último snapshot `<=` corte. Devuelve:

- `liquid_assets`, `retirement_assets`, `illiquid_assets`, `total_assets`;
- `debt_total` (pasivos con `counts_as_debt`), `secured_debt` (con `secured_by_item_id`), `unsecured_debt` (sin él), `non_debt_liabilities` (`counts_as_debt = false`);
- `net_worth_total = total_assets - debt_total`;
- `net_worth_liquid = liquid_assets - unsecured_debt`;
- `has_estimates` (alguna partida usada es `estimate`), `stale_items` (partidas cuyo snapshot usado tiene más de 45 días al corte) y `missing_items` (partidas activas sin ningún snapshot al corte). `items_with_balance` (partidas con saldo al corte, 0 incluido) distingue una cartera pagada, con todo en 0, de una sin cargar; así las tarjetas de Overview siguen visibles tras pagar la última deuda (migración `20261207000001_net_worth_review_fixes.sql`).

**`loan_status(p_as_of date)`**: una fila por pasivo activo (incluidos los de `counts_as_debt = false`, con esa columna para que la web los separe). Los que no tienen `loan_terms` salen solo con saldo y `status = 'no_terms'`. Con `P` = `original_amount`, `n` = `term_months`, `B` = último saldo, `A` = cuota de capital + interés, `F` = `fixed_monthly_fees`, `FV` = `balloon_amount`:

- Cuotas pagadas `k`: `installments_paid` del último snapshot si existe; si no, el número de fechas de pago desde `first_payment_on` hasta el `as_of` del snapshot.
- Saldo teórico tras `k` cuotas:
  - `nominal`: `P·(1+r)^k - A·((1+r)^k - 1)/r`; si `r = 0`, `P - A·k`.
  - `flat`: `P·(1 - k/n)` (capital lineal).
  - `revolving_monthly`: no hay curva.
- Desviación: `deviation = B - teórico` y `deviation_pct = deviation / teórico · 100`.
- Cuotas que faltan con la cuota actual:
  - `nominal`: `n_rest = ln((A - FV·r) / (A - B·r)) / ln(1+r)`; con `FV = 0` es la fórmula del borrador. Si `r = 0`: `(B - FV) / A`.
  - Si un abono deja `B` por debajo de `FV`, lo único que queda es `B`: el objetivo pasa a ser `least(FV, B)`, así que no quedan cuotas, intereses ni cargos y no hay fecha estimada de fin (migración `20261207000001_net_worth_review_fixes.sql`).
  - `flat`: `n - k`.
  - `revolving_monthly`: si hay `payment_amount` (el pago que se planea hacer cada mes), la misma fórmula que `nominal`; si no, nulo. En TDC, `annual_rate` también es la tasa anual y el interés se calcula cada mes sobre el saldo.
  - Si `A <= B·r`, la cuota no cubre el interés: `n_rest` es nulo y el estado es `never_ends`. Nunca un nulo silencioso.
- `estimated_end_date` (sumando `ceil(n_rest)` meses al próximo pago), `remaining_interest` (`nominal`: `A·n_rest + FV - B`; `flat`: `P·annual_rate/100/12 · (n - k)`), `remaining_fees` (`F · ceil(n_rest)`), `next_payment_date` (por `payment_day`).
  - En `nominal` y `flat`, el próximo pago y la fecha estimada de fin parten de la cuota `k + 1` mientras no esté vencida al momento del snapshot: una cuota pagada antes de su vencimiento ya no sale como próximo pago, y un snapshot tomado el día de pago antes de pagar sigue contando la cuota de ese día. Con pagos atrasados se mantiene la siguiente fecha de pago después del snapshot (migración `20261207000001_net_worth_review_fixes.sql`).
- Costo efectivo mensual: `nominal` y `revolving_monthly`: `(B·r + F) / B`; `flat`: `(P·annual_rate/100/12 + F) / B`, que sube a medida que baja el saldo.
- `status`:
  - `above_schedule` si `deviation > 100` o `deviation_pct > 2` (dispara cualquiera de los dos umbrales, como en el borrador);
  - `ahead` si el saldo va por debajo del teórico más allá de esos mismos umbrales (por ejemplo, después de abonos);
  - `on_track` en otro caso;
  - `never_ends` (ver arriba), `revolving` para TDC (incluye el saldo de los dos últimos cortes y su diferencia), `no_snapshot` si la partida no tiene saldo.

**`loan_schedule(p_item_id bigint)`**: la tabla teórica completa de un préstamo con `loan_terms` (`nominal` o `flat`): una fila por cuota con número, fecha de pago y saldo teórico después de pagarla. Alimenta la curva de la ficha, para que la web no repita la amortización en TypeScript.

Los umbrales (35 días, 45 días, $100, 2 %) quedan como constantes en un solo lugar de cada función, comentadas.

### Escrituras desde la web

- Solo `balance_snapshots`: insert o upsert por `(item_id, as_of, source)` con el cliente autenticado (RLS de dueño). La migración crea ese `UNIQUE`, así que `ON CONFLICT` es válido aquí.
- Funciones en `packages/supabase-queries/src/net-worth.ts`: lectura de `balance_latest`, `net_worth_by_month` y `loan_status` (mappers a camelCase, como `mapBudgetStatusRow`), lectura del historial de una partida y `saveBalanceSnapshot`. La web las envuelve en `web/dashboard/src/api/net-worth-client.ts`.

### Web

Menú: dos entradas nuevas en `financeLinks`, justo después de Budgets: "Patrimonio" (`/finance/net-worth`) y "Préstamos" (`/finance/loans`), más los `Navigate` de las rutas cortas como el resto. "Préstamos" entra en la fase 1 y "Patrimonio" en la fase 2.

**`/finance/net-worth`, "Patrimonio"** (fase 2):

```
PATRIMONIO                                          nov 2026
┌ Patrimonio total ┐ ┌ Patrimonio líquido ┐ ┌ Deuda total ┐ ┌ Colchón ┐
│ $XXX,XXX         │ │ $XX,XXX            │ │ $XXX,XXX    │ │ 2.1 m   │
│ incluye estimados│ │ +$420 vs oct       │ │ -$1,100     │ │         │
└──────────────────┘ └────────────────────┘ └─────────────┘ └─────────┘
[gráfico 12 meses: activos contra pasivos, líneas de patrimonio total y líquido]
[tabla: Activos (líquido, jubilación, bienes) y Pasivos]
```

- Tarjetas: patrimonio total (etiqueta "incluye estimados" si `has_estimates`), patrimonio líquido y deuda total, cada una con la variación contra el mes anterior, y meses de colchón.
- Colchón = activos líquidos ÷ gasto mensual promedio de los últimos 3 meses completos, con la misma regla de gasto que ya usa la web (`isSpending`, sin transferencias a cuentas propias). *(Llamada del diseñador.)*
- Gráfico (Recharts) con `net_worth_by_month` de los últimos 12 meses. Los meses con `stale_items > 0` o `missing_items > 0` se marcan (punto hueco y tooltip). Mientras haya un solo mes, un estado vacío dice que el historial empieza en noviembre de 2026.
- Tabla agrupada: activos por liquidez, luego pasivos. Columnas: nombre, institución y ••last4, saldo, fecha, fuente, marcas (estimado, más de 35 días sin actualizar). Un bien con deuda detrás muestra también su valor neto (casa - hipoteca, auto - préstamo). Cada fila tiene "Actualizar saldo".

**Modal "Actualizar saldo"** (fase 2, se usa en las dos páginas): monto, fecha (hoy por defecto), fuente (`online_banking` por defecto) y, si la partida tiene `loan_terms`, cuotas pagadas (precargadas con la última + 1). Al guardar vuelve a leer `loan_status` de esa partida y, si quedó `above_schedule`, `never_ends` o la TDC subió de corte, lo muestra en el mismo modal.

**`/finance/loans`, "Préstamos"** (fase 1, sin simulador):

- Una tarjeta por pasivo con `counts_as_debt`: nombre, saldo, barra de avance (capital pagado contra `original_amount`, y cuotas `k / n`), tasa y costo efectivo mensual, cuota y próximo pago, fin estimado y una marca de estado: "en curva", "por encima +$X", "adelantado", "la cuota no cubre el interés" o, en TDC, "subió $X desde el corte anterior". Un pasivo sin `loan_terms` muestra solo saldo y fecha, con un aviso de que faltan sus condiciones.
- Los pasivos con `counts_as_debt = false` (planes de pago sin costo) van en una sección aparte al final, "Sin costo".
- Ficha de cada préstamo (al abrir la tarjeta): curva teórica desde la primera cuota hasta el fin contra los snapshots reales como puntos, tabla de condiciones (con `verified_on`) e historial de saldos.
- Fase 3: pestaña "Simulador".

**Overview** (fase 1): dos tarjetas que enlazan a las páginas nuevas: patrimonio líquido y deuda total, con la variación del mes cuando haya mes anterior. *(Llamada del diseñador: se muestra el líquido porque es la cifra que mueve el plan.)*

### Alertas (fase 2)

- **Desviación y TDC que sube**: nuevo script `scripts/production/balance-alerts.ts`, que corre en el sync de 15 min después de las alertas de presupuesto. Revisa los snapshots creados en los últimos 7 días que no estén en `balance_alert_log` y que sean el último de su partida:
  - préstamo con `loan_status` en `above_schedule` o `never_ends`;
  - snapshot `statement` de una TDC mayor que el `statement` anterior.

  Reclama la fila del log antes de enviar (patrón `claimBudgetAlert`) y manda el push con tag `balance-alert-<snapshotId>` y enlace a `/finance/loans`. Las reglas son funciones puras en `packages/supabase-queries/src/balance-alerts.ts`, con pruebas. Los logs del script solo llevan ids y conteos.
- **Sin push repetido desde la web**: cuando el modal ya mostró la alerta al guardar, inserta la fila en `balance_alert_log` con `channel = 'web'`, y el sync no manda push por ese snapshot. *(Llamada del diseñador.)*
- **Saldo viejo**: `send-notifications.ts` agrega al recordatorio diario una línea "N saldos sin actualizar" cuando hay partidas activas con más de 35 días. Si ese día no hay pagos pendientes y no sale recordatorio, no se manda nada aparte; la página lo muestra igual. *(Llamada del diseñador.)*
- Migración de la fase 2: `balance_alert_log (snapshot_id PK → balance_snapshots ON DELETE CASCADE, rule, channel, title, body, sent_at)`, con la misma RLS.

### Simulador (fase 3, TypeScript)

- En `packages/supabase-queries/src/debt-simulator.ts`, funciones puras.
- Entrada: deudas (de `loan_status`, solo `counts_as_debt`) con saldo, base de tasa, tasa, comisiones fijas y cuota mínima; pago total mensual; abonos extra por fecha (por ejemplo, los décimos de abril, agosto y diciembre).
- Estrategias: avalancha (mayor costo efectivo primero), bola de nieve (menor saldo primero) y orden manual. Cuando una deuda termina, su cuota pasa a la siguiente. Los abonos van a la deuda que toca según la estrategia.
- Salida mes a mes: saldo de cada deuda, intereses pagados, mes en que termina cada una e intereses totales. Solo muestra escenarios lado a lado, no recomienda (pregunta abierta 7).
- Interés mensual según `rate_basis` (en `flat`, sobre el monto original).

### Carga de datos

- Fase 1: carga inicial a mano con los saldos al 30/11/2026, en el SQL editor o con Claude por el conector. El repo lleva una plantilla con valores ficticios en `supabase/examples/` que muestra cómo insertar partidas, condiciones y snapshots (incluidas la relación hija-TDC y la del bien con su deuda).
- Fase 2 en adelante: el modal de la web.
- Frecuencia (pregunta abierta 5): como mínimo un saldo por partida al cierre del mes, y más cuando se revise la banca. La marca de 35 días encaja con ese ritmo.

## Fases

1. Migración `20261201000001_net_worth_loans.sql` (tres tablas, trigger de validación, RLS, `balance_latest`, `net_worth_by_month`, `loan_status`, `loan_schedule`), plantilla de carga, carga inicial, consultas en `packages/supabase-queries`, página Préstamos sin simulador ni modal, y tarjetas en Overview.
2. Página Patrimonio, modal "Actualizar saldo" en las dos páginas, `balance_alert_log` y las tres alertas.
3. Simulador, metas `debt_reduction` en Goals leyendo saldos reales, vínculo opcional de `manual_transactions` con su préstamo y, aparte, el diseño de Android y el de snapshots automáticos por correo.

## Pruebas

- vitest, con casos genéricos (nunca saldos reales):
  - mappers y `saveBalanceSnapshot` (patrón `budgets.test.ts`);
  - reglas de `balance-alerts.ts`;
  - simulador: por ejemplo, 10,000 al 12 % a 36 meses da una cuota de 332.14; tasa 0 %; deuda que nunca termina; abonos que terminan una deuda antes de tiempo.
- `supabase/checks/loan_status_check.sql` y `supabase/checks/net_worth_check.sql`, como `budget_status_check.sql`: un bloque `DO` que siempre termina en excepción para que todo se revierta, con datos de prueba en 2099 y resultados `name=true`. Casos: `nominal` (el de 332.14 tras 12 cuotas), `flat`, `r = 0`, globo, `never_ends`, `above_schedule`, TDC con dos cortes. Como `net_worth_by_month` suma todas las partidas, el check compara el resultado antes y después de insertar las de prueba.
- RLS: extender `supabase/checks/multi_user_rls_check.sql` para que un usuario que no es el dueño no vea ninguna fila de las tablas nuevas.

## Lo que queda a criterio del builder

- Diseño visual dentro del Brand Book, iconos del menú, nombres de componentes, claves de TanStack Query.
- Si la ficha del préstamo es un panel que se abre o una ruta `/finance/loans/:id`.
- Implementación exacta del SQL (CTE, `generate_series` de meses, cálculo de fechas de pago), siempre que respete las fórmulas y los casos de los checks.
- Cómo se engancha `balance-alerts.ts` al workflow del sync.

## Llamadas a revisar

Decisiones tomadas por el diseñador, no por el dueño:

1. El saldo de una TDC se registra sin el capital pendiente de su extrafinanciamiento y sus compras en cuotas, que son partidas aparte.
2. El saldo al corte de una TDC es un snapshot `statement` con fecha de corte, en vez de una columna `statement_balance`.
3. En préstamos, el saldo es el capital pendiente; `payment_amount` es la cuota total y `fixed_monthly_fees` la parte de comisiones y seguros.
4. Colchón = activos líquidos ÷ gasto promedio de 3 meses con la regla de gasto de la web.
5. Overview muestra el patrimonio líquido, no el total.
6. Si la web ya mostró una alerta al guardar, no sale push por ese snapshot.
7. La línea de saldos viejos solo viaja con el recordatorio de pagos; no hay push propio.
8. Las cuentas de terceros no se cargan; `owner_scope` solo distingue `own` de `household` para mostrar.
9. Partidas y condiciones se crean por SQL; la web solo escribe saldos.
10. Los snapshots automáticos por correo salen de este diseño y van en uno propio.
