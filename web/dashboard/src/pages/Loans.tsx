import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchLoanStatus, type LoanStatus } from '../api/net-worth-client'
import LoanCard from '../components/loans/LoanCard'
import { splitLoans } from '../lib/net-worth-view'
import './Loans.css'

export default function Loans() {
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const statusQuery = useQuery({ queryKey: ['loan-status'], queryFn: () => fetchLoanStatus() })

  if (statusQuery.isLoading) {
    return <div className="loading">Cargando préstamos...</div>
  }

  if (statusQuery.isError) {
    return (
      <div className="card">
        <h2>Préstamos</h2>
        <p style={{ color: 'var(--c-negative)' }}>
          No se pudieron cargar los préstamos. Si acabas de actualizar, confirma que la migración de patrimonio y préstamos ya se aplicó en Supabase.
        </p>
      </div>
    )
  }

  const { debts, noCost } = splitLoans(statusQuery.data ?? [])
  const toggle = (id: number) => setExpandedId((current) => (current === id ? null : id))
  const renderCard = (loan: LoanStatus) => (
    <LoanCard key={loan.itemId} loan={loan} expanded={expandedId === loan.itemId} onToggle={() => toggle(loan.itemId)} />
  )

  return (
    <div className="loans-page">
      <div className="loans-header">
        <h1>Préstamos</h1>
        <p>Saldo real contra la tabla de amortización de cada deuda.</p>
      </div>

      {debts.length === 0 && noCost.length === 0 ? (
        <div className="card loans-empty">
          Aún no hay préstamos cargados. Se cargan por SQL con la plantilla supabase/examples/net_worth_setup.example.sql.
        </div>
      ) : (
        <>
          <div className="loans-grid">{debts.map(renderCard)}</div>
          {noCost.length > 0 && (
            <>
              <h2 className="loans-section-title">Sin costo</h2>
              <p className="loans-section-hint">No cuentan como deuda ni entran en los totales.</p>
              <div className="loans-grid">{noCost.map(renderCard)}</div>
            </>
          )}
        </>
      )}
    </div>
  )
}
