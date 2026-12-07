import { useQuery } from '@tanstack/react-query'
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { formatUsd } from '@personal-dashboard/supabase-queries'
import { fetchBalanceHistory, fetchLoanSchedule, type LoanStatus } from '../../api/net-worth-client'
import { useChartColors } from '../../theme/AppearanceContext'
import { BASIS_LABEL, dayMs, formatDay, formatPct, SOURCE_LABEL } from './loan-format'

interface Point {
  x: number
  balance: number
}

export default function LoanDetail({ loan }: { loan: LoanStatus }) {
  const chart = useChartColors()
  const amortizing = loan.rateBasis === 'nominal' || loan.rateBasis === 'flat'

  const scheduleQuery = useQuery({
    queryKey: ['loan-schedule', loan.itemId],
    queryFn: () => fetchLoanSchedule(loan.itemId),
    enabled: amortizing,
  })
  const historyQuery = useQuery({
    queryKey: ['balance-history', loan.itemId],
    queryFn: () => fetchBalanceHistory(loan.itemId),
  })

  const curve: Point[] = (scheduleQuery.data ?? []).map((r) => ({ x: dayMs(r.dueDate), balance: r.theoreticalBalance }))
  const real: Point[] = (historyQuery.data ?? []).map((s) => ({ x: dayMs(s.asOf), balance: s.balance }))
  const history = [...(historyQuery.data ?? [])].reverse()

  const terms: Array<[string, string]> = []
  if (loan.originalAmount !== null) terms.push(['Monto original', formatUsd(loan.originalAmount)])
  if (loan.annualRate !== null) {
    terms.push(['Tasa anual', `${formatPct(loan.annualRate, 4)}${loan.rateBasis ? ` ${BASIS_LABEL[loan.rateBasis]}` : ''}`])
  }
  if (loan.termMonths !== null) terms.push(['Plazo', `${loan.termMonths} meses`])
  if (loan.paymentAmount !== null) terms.push(['Cuota', formatUsd(loan.paymentAmount)])
  if (loan.fixedMonthlyFees !== null && loan.fixedMonthlyFees > 0) terms.push(['Comisiones y seguros fijos', formatUsd(loan.fixedMonthlyFees)])
  if (loan.paymentDay !== null) terms.push(['Día de pago', String(loan.paymentDay)])
  if (loan.theoreticalBalance !== null) terms.push(['Saldo según la tabla', formatUsd(loan.theoreticalBalance)])
  if (loan.remainingInterest !== null) terms.push(['Intereses que faltan', formatUsd(loan.remainingInterest)])
  if (loan.remainingFees !== null && loan.remainingFees > 0) terms.push(['Comisiones que faltan', formatUsd(loan.remainingFees)])
  terms.push(['Condiciones verificadas', loan.verifiedOn ? formatDay(loan.verifiedOn) : 'Sin verificar'])

  const loadError = scheduleQuery.isError || historyQuery.isError

  return (
    <div className="loan-detail">
      {loadError && <p className="loan-detail__error">No se pudo cargar el detalle de este préstamo.</p>}

      {(curve.length > 0 || real.length > 0) && (
        <div className="loan-detail__chart">
          <h4>{amortizing ? 'Saldo real contra la tabla' : 'Saldos registrados'}</h4>
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={chart.grid} vertical={false} />
              <XAxis dataKey="x" type="number" domain={['dataMin', 'dataMax']} scale="time"
                tick={{ fill: chart.text, fontSize: 12 }} tickLine={false} axisLine={{ stroke: chart.grid }}
                tickFormatter={(v: number) => new Date(v).toLocaleDateString('es-PA', { month: 'short', year: '2-digit' })} />
              <YAxis dataKey="balance" tick={{ fill: chart.text, fontSize: 12 }} tickLine={false} axisLine={false} width={72}
                tickFormatter={(v: number) => formatUsd(v).replace(/\.00$/, '')} />
              <Tooltip
                formatter={(value: number) => formatUsd(value)}
                labelFormatter={(v: number) => new Date(v).toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: 'numeric' })}
                contentStyle={{ backgroundColor: chart.tooltipBg, border: `1px solid ${chart.grid}`, borderRadius: 8 }}
                labelStyle={{ color: chart.text, marginBottom: 4 }}
                itemStyle={{ color: chart.text }}
              />
              {curve.length > 0 && (
                <Line data={curve} dataKey="balance" name="Según la tabla" stroke={chart.series[0]} dot={false}
                  strokeWidth={2} isAnimationActive={false} />
              )}
              <Scatter data={real} dataKey="balance" name="Saldo real" fill={chart.series[1] || chart.series[0]} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="loan-detail__tables">
        <div>
          <h4>Condiciones</h4>
          <table className="table loan-detail__table">
            <tbody>
              {terms.map(([label, value]) => (
                <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>
              ))}
            </tbody>
          </table>
        </div>

        <div>
          <h4>Historial de saldos</h4>
          {history.length === 0 ? (
            <p className="loan-detail__empty">{historyQuery.isLoading ? 'Cargando...' : 'Sin saldos registrados.'}</p>
          ) : (
            <table className="table loan-detail__table">
              <thead>
                <tr><th>Fecha</th><th>Saldo</th><th>Fuente</th><th>Cuotas</th></tr>
              </thead>
              <tbody>
                {history.map((s) => (
                  <tr key={s.id}>
                    <td>{formatDay(s.asOf)}</td>
                    <td>{formatUsd(s.balance)}</td>
                    <td>{SOURCE_LABEL[s.source]}</td>
                    <td>{s.installmentsPaid !== null ? `${s.installmentsPaid}${s.installmentsTotal ? ` / ${s.installmentsTotal}` : ''}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
