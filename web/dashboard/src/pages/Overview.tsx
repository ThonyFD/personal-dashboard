import { useQuery } from '@tanstack/react-query'
import { fetchStats, triggerEmailSync } from '../api/supabase-data-client'
import { format, parse } from 'date-fns'
import { formatCurrency, formatSignedAmount, amountColor } from '../utils/format'
import { useState, useMemo } from 'react'
import { getDateRange, type PeriodType } from '../utils/dateRange'
import { TransactionDetailModal } from '../components/TransactionDetailModal'
import { Link } from 'react-router-dom'
import { formatUsd, panamaDate } from '@personal-dashboard/supabase-queries'
import { fetchNetWorthByMonth } from '../api/net-worth-client'
import { overviewNetWorth } from '../lib/net-worth-view'

/** "+$420.00 vs mes anterior", green when the move is good (liquid up, debt down). */
function MonthChange({ change, goodWhenUp }: { change: number | null; goodWhenUp: boolean }) {
  if (change === null) return null
  const color = change === 0 ? 'var(--c-text-3)'
    : (change > 0) === goodWhenUp ? 'var(--c-green)' : 'var(--c-negative)'
  return (
    <div style={{ fontSize: '0.82rem', color, marginTop: '0.5rem' }}>
      {change >= 0 ? '+' : '-'}{formatUsd(Math.abs(change))} vs mes anterior
    </div>
  )
}

const SYNC_BUTTON_STYLES: Record<string, { background: string; color: string; border: string }> = {
  success: { background: 'color-mix(in srgb, var(--c-green) 8%, transparent)', color: 'var(--c-green)', border: '1px solid color-mix(in srgb, var(--c-green) 40%, transparent)' },
  error: { background: 'color-mix(in srgb, var(--c-negative) 10%, transparent)', color: 'var(--c-negative)', border: '1px solid color-mix(in srgb, var(--c-negative) 40%, transparent)' },
  idle: { background: 'color-mix(in srgb, var(--c-primary) 8%, transparent)', color: 'var(--c-primary)', border: '1px solid color-mix(in srgb, var(--c-primary) 35%, transparent)' },
  loading: { background: 'color-mix(in srgb, var(--c-primary) 8%, transparent)', color: 'color-mix(in srgb, var(--c-primary) 50%, transparent)', border: '1px solid color-mix(in srgb, var(--c-primary) 15%, transparent)' },
}

const SYNC_BUTTON_LABELS: Record<string, string> = {
  loading: 'Syncing...',
  success: 'Triggered!',
  error: 'Error',
  idle: 'Sync Emails',
}

function SyncButton({ syncState, onClick }: Readonly<{ syncState: string; onClick: () => void }>) {
  const btnStyle = SYNC_BUTTON_STYLES[syncState] ?? SYNC_BUTTON_STYLES.idle
  return (
    <button
      onClick={onClick}
      disabled={syncState === 'loading'}
      style={{
        padding: '0.4rem 0.9rem',
        border: btnStyle.border,
        borderRadius: '6px',
        backgroundColor: btnStyle.background,
        color: btnStyle.color,
        cursor: syncState === 'loading' ? 'not-allowed' : 'pointer',
        fontSize: '0.85rem',
        fontWeight: '600',
        opacity: syncState === 'loading' ? 0.7 : 1,
        whiteSpace: 'nowrap',
        transition: 'all 0.2s ease',
      }}
    >
      {SYNC_BUTTON_LABELS[syncState] ?? 'Sync Emails'}
    </button>
  )
}

export default function Overview() {
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState(10)
  const [periodType, setPeriodType] = useState<PeriodType>('month')
  const [periodOffset, setPeriodOffset] = useState(0)
  const [syncDays, setSyncDays] = useState<string>('')
  const [syncState, setSyncState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [syncError, setSyncError] = useState<string>('')
  const [selectedTxnId, setSelectedTxnId] = useState<number | null>(null)

  async function handleSync() {
    setSyncState('loading')
    setSyncError('')
    try {
      const days = syncDays ? parseInt(syncDays, 10) : undefined
      await triggerEmailSync(days)
      setSyncState('success')
      setTimeout(() => setSyncState('idle'), 4000)
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unknown error')
      setSyncState('error')
    }
  }

  // Calculate current date range based on period selection
  const dateRange = useMemo(
    () => getDateRange(periodType, periodOffset),
    [periodType, periodOffset]
  )

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['stats', dateRange.startDate, dateRange.endDate],
    queryFn: () => fetchStats(dateRange.startDate, dateRange.endDate),
  })

  // Net worth cards: this month and the previous one, straight from net_worth_by_month().
  // On any error (for example, the migration is not applied yet) the cards just stay hidden.
  const netWorthRange = useMemo(() => {
    const to = panamaDate(new Date())
    const [y, m] = to.split('-').map(Number)
    const from = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`
    return { from, to }
  }, [])
  const netWorthQuery = useQuery({
    queryKey: ['net-worth-months', netWorthRange.from, netWorthRange.to],
    queryFn: () => fetchNetWorthByMonth(netWorthRange.from, netWorthRange.to),
    retry: false,
  })
  const netWorthCards = netWorthQuery.isError ? null : overviewNetWorth(netWorthQuery.data)

  const allTransactions = stats?.transactions ?? []

  const paginatedTransactions = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage
    const endIndex = startIndex + itemsPerPage
    return allTransactions.slice(startIndex, endIndex)
  }, [allTransactions, currentPage, itemsPerPage])

  const totalPages = Math.ceil(allTransactions.length / itemsPerPage)

  if (statsLoading) {
    return <div className="loading">Loading...</div>
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0, color: 'var(--c-text)', letterSpacing: '-0.03em' }}>Dashboard Overview</h1>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="number"
            value={syncDays}
            onChange={e => setSyncDays(e.target.value)}
            placeholder="Days (optional)"
            min={1}
            disabled={syncState === 'loading'}
            style={{
              padding: '0.4rem 0.6rem',
              fontSize: '0.85rem',
              width: '130px',
            }}
          />
          <SyncButton syncState={syncState} onClick={handleSync} />
          {syncState === 'error' && (
            <span style={{ fontSize: '0.78rem', color: 'var(--c-negative)', maxWidth: '200px' }}>{syncError}</span>
          )}
        </div>
      </div>

      {/* Period Selector - Mobile Responsive */}
      <div style={{
        marginBottom: '1.5rem',
        padding: '0.75rem',
        backgroundColor: 'var(--c-surface)',
        borderRadius: '10px',
        border: '1px solid color-mix(in srgb, var(--c-primary) 10%, transparent)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <label style={{ fontWeight: '600', color: 'var(--c-text)', fontSize: '0.85rem' }}>Period:</label>
          <select
            value={periodType}
            onChange={(e) => {
              setPeriodType(e.target.value as PeriodType)
              setPeriodOffset(0)
              setCurrentPage(1)
            }}
            style={{
              padding: '0.4rem 0.75rem',
              fontSize: '0.9rem',
              cursor: 'pointer',
            }}
          >
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="year">Year</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flex: '1 1 auto', minWidth: '0' }}>
            <button
              onClick={() => {
                setPeriodOffset(offset => offset + 1)
                setCurrentPage(1)
              }}
              style={{
                padding: '0.4rem 0.6rem',
                border: '1px solid color-mix(in srgb, var(--c-primary) 18%, transparent)',
                borderRadius: '6px',
                backgroundColor: 'var(--c-surface)',
                color: 'var(--c-text)',
                cursor: 'pointer',
                fontSize: '1.1rem',
                lineHeight: 1,
                flexShrink: 0,
              }}
              title="Previous period"
            >
              ‹
            </button>

            <span style={{
              padding: '0.4rem 0.5rem',
              fontWeight: '600',
              color: 'var(--c-text)',
              textAlign: 'center',
              fontSize: '0.85rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: '1 1 auto',
              minWidth: '0'
            }}>
              {dateRange.label}
            </span>

            <button
              onClick={() => {
                setPeriodOffset(offset => Math.max(0, offset - 1))
                setCurrentPage(1)
              }}
              disabled={periodOffset === 0}
              style={{
                padding: '0.4rem 0.6rem',
                border: '1px solid color-mix(in srgb, var(--c-primary) 18%, transparent)',
                borderRadius: '6px',
                backgroundColor: 'var(--c-surface)',
                color: 'var(--c-text)',
                cursor: periodOffset === 0 ? 'not-allowed' : 'pointer',
                opacity: periodOffset === 0 ? 0.4 : 1,
                fontSize: '1.1rem',
                lineHeight: 1,
                flexShrink: 0,
              }}
              title="Next period"
            >
              ›
            </button>

            {periodOffset > 0 && (
              <button
                onClick={() => {
                  setPeriodOffset(0)
                  setCurrentPage(1)
                }}
                style={{
                  padding: '0.4rem 0.75rem',
                  border: '1px solid color-mix(in srgb, var(--c-primary) 40%, transparent)',
                  borderRadius: '6px',
                  backgroundColor: 'color-mix(in srgb, var(--c-primary) 10%, transparent)',
                  color: 'var(--c-primary)',
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                  fontWeight: '600',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                Today
              </button>
            )}
          </div>
        </div>

        <div style={{
          fontSize: '0.75rem',
          color: 'var(--c-text-3)',
          textAlign: 'center'
        }}>
          {dateRange.startDate} to {dateRange.endDate}
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <h3>Total Transactions</h3>
          <div className="value">{stats?.total_transactions || 0}</div>
          <div style={{ fontSize: '0.82rem', color: 'var(--c-text-3)', marginTop: '0.5rem' }}>
            {dateRange.label}
          </div>
        </div>

        <div className="stat-card" style={{ borderLeft: '3px solid var(--c-negative)' }}>
          <h3 style={{ color: 'var(--c-negative)' }}>Total Spent</h3>
          <div className="value" style={{ color: 'var(--c-negative)' }}>
            ${formatCurrency(stats?.total_spent_amount || 0)}
          </div>
          <div style={{ fontSize: '0.82rem', color: 'var(--c-text-3)', marginTop: '0.5rem' }}>
            {stats?.total_spent_count || 0} transactions · {dateRange.label}
          </div>
          {stats && (stats.purchase_count > 0 || stats.payment_count > 0) && (
            <div style={{ fontSize: '0.75rem', color: 'var(--c-text-3)', marginTop: '0.25rem' }}>
              {stats.purchase_count > 0 && `${stats.purchase_count} purchases`}
              {stats.purchase_count > 0 && stats.payment_count > 0 && ' · '}
              {stats.payment_count > 0 && `${stats.payment_count} payments`}
            </div>
          )}
        </div>

        <div className="stat-card">
          <h3>Top Merchant</h3>
          <div className="value" style={{ fontSize: '1.2rem', color: 'var(--c-primary)' }}>
            {stats?.top_merchant || 'N/A'}
          </div>
          <div style={{ fontSize: '0.82rem', color: 'var(--c-text-3)', marginTop: '0.5rem' }}>
            {stats?.top_merchant_amount ? `$${formatCurrency(stats.top_merchant_amount)} · ` : ''}{dateRange.label}
          </div>
        </div>

        <div className="stat-card">
          <h3>Most Frequent</h3>
          <div className="value" style={{ fontSize: '1.2rem', color: 'var(--c-primary)' }}>
            {stats?.busiest_merchant || 'N/A'}
          </div>
          <div style={{ fontSize: '0.82rem', color: 'var(--c-text-3)', marginTop: '0.5rem' }}>
            {stats?.busiest_merchant ? `${stats.busiest_merchant_count} transactions · ` : ''}{dateRange.label}
          </div>
        </div>

        {netWorthCards && (
          <>
            <div className="stat-card">
              <h3>Patrimonio líquido</h3>
              <div className="value">{formatUsd(netWorthCards.liquid.value)}</div>
              <MonthChange change={netWorthCards.liquid.change} goodWhenUp />
              <Link to="/finance/loans" style={{ display: 'inline-block', fontSize: '0.82rem', marginTop: '0.5rem', color: 'var(--c-primary)' }}>
                Ver préstamos
              </Link>
            </div>

            <div className="stat-card">
              <h3>Deuda total</h3>
              <div className="value">{formatUsd(netWorthCards.debt.value)}</div>
              <MonthChange change={netWorthCards.debt.change} goodWhenUp={false} />
              <Link to="/finance/loans" style={{ display: 'inline-block', fontSize: '0.82rem', marginTop: '0.5rem', color: 'var(--c-primary)' }}>
                Ver préstamos
              </Link>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h2>Recent Transactions</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Merchant</th>
              <th>Category</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Provider</th>
            </tr>
          </thead>
          <tbody>
            {paginatedTransactions.map((txn) => (
              <tr
                key={txn.id}
                onClick={() => setSelectedTxnId(txn.id)}
                style={{ cursor: 'pointer' }}
                title="Ver detalle completo"
              >
                <td>{format(parse(txn.txn_date, 'yyyy-MM-dd', new Date()), 'MMM dd, yyyy')}</td>
                <td>{txn.merchant_name}</td>
                <td>
                  <span style={{
                    padding: '0.2rem 0.5rem',
                    borderRadius: '4px',
                    fontSize: '0.82rem',
                    backgroundColor: 'color-mix(in srgb, var(--c-green) 8%, transparent)',
                    color: 'var(--c-green)',
                    border: '1px solid color-mix(in srgb, var(--c-green) 18%, transparent)',
                    fontWeight: '500',
                  }}>
                    {txn.merchant?.categoryRef?.name || 'Uncategorized'}
                  </span>
                </td>
                <td style={{ textTransform: 'capitalize', color: 'var(--c-text-2)' }}>{txn.txn_type}</td>
                <td style={{ fontWeight: '700', color: amountColor(txn.txn_type) ?? 'var(--c-text)' }}>
                  {formatSignedAmount(txn.txn_type, txn.amount)}
                </td>
                <td>{txn.provider}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Pagination - Mobile Responsive */}
        <div style={{
          marginTop: '0.75rem',
          padding: '0.75rem',
          borderTop: '1px solid color-mix(in srgb, var(--c-primary) 10%, transparent)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem'
        }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ color: 'var(--c-text-3)', fontSize: '0.8rem', textAlign: 'center' }}>
              {allTransactions && allTransactions.length > 0 ? (
                <>
                  Showing {((currentPage - 1) * itemsPerPage) + 1} to {Math.min(currentPage * itemsPerPage, allTransactions.length)} of {allTransactions.length}
                </>
              ) : (
                'No transactions found'
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--c-text-3)' }}>Per page:</span>
              <select
                value={itemsPerPage}
                onChange={(e) => {
                  setItemsPerPage(Number(e.target.value))
                  setCurrentPage(1)
                }}
                style={{
                  padding: '0.25rem 0.5rem',
                  fontSize: '0.8rem',
                }}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>

          {totalPages > 1 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.25rem',
              flexWrap: 'wrap'
            }}>
              {(['First', 'Prev'] as const).map((label) => {
                const isFirst = label === 'First'
                const disabled = currentPage === 1
                return (
                  <button
                    key={label}
                    onClick={() => setCurrentPage(isFirst ? 1 : p => Math.max(1, p - 1))}
                    disabled={disabled}
                    style={{
                      padding: '0.4rem 0.6rem',
                      cursor: disabled ? 'not-allowed' : 'pointer',
                      opacity: disabled ? 0.4 : 1,
                      border: '1px solid color-mix(in srgb, var(--c-primary) 18%, transparent)',
                      borderRadius: '6px',
                      backgroundColor: 'var(--c-surface)',
                      color: 'var(--c-text)',
                      fontSize: '0.8rem',
                    }}
                  >
                    {label}
                  </button>
                )
              })}
              <span style={{ padding: '0 0.5rem', fontWeight: '600', fontSize: '0.8rem', color: 'var(--c-text)' }}>
                {currentPage} / {totalPages}
              </span>
              {(['Next', 'Last'] as const).map((label) => {
                const isLast = label === 'Last'
                const disabled = currentPage === totalPages
                return (
                  <button
                    key={label}
                    onClick={() => setCurrentPage(isLast ? totalPages : p => Math.min(totalPages, p + 1))}
                    disabled={disabled}
                    style={{
                      padding: '0.4rem 0.6rem',
                      cursor: disabled ? 'not-allowed' : 'pointer',
                      opacity: disabled ? 0.4 : 1,
                      border: '1px solid color-mix(in srgb, var(--c-primary) 18%, transparent)',
                      borderRadius: '6px',
                      backgroundColor: 'var(--c-surface)',
                      color: 'var(--c-text)',
                      fontSize: '0.8rem',
                    }}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <TransactionDetailModal
        transactionId={selectedTxnId}
        onClose={() => setSelectedTxnId(null)}
      />
    </div>
  )
}
