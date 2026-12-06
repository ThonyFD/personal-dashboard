import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  fetchGmailMessageId,
  fetchMerchantById,
  markMerchantOwnAccountById,
  setTransactionCategoryById,
  updateMerchantCategoryById,
} from '../api/supabase-data-client'
import { fetchCategories } from '../api/categories-client'
import { useAuth } from '../contexts/AuthContext'
import { gmailMessageUrl, inheritOptionLabel, merchantPagePath, merchantTransactionsPath } from '../lib/transaction-actions'
import type { MerchantLinkState } from '../pages/Transactions'

// Select value for "own account", as on the Merchants page: transfers between the
// owner's own accounts, which count against no budget and belong to no category.
const OWN_ACCOUNT = -1

interface TransactionActionsProps {
  /** Raw transactions row from fetchTransactionDetail. */
  detail: Record<string, unknown>
  /** Called before leaving for another page, so the modal closes. */
  onNavigate: () => void
}

const buttonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.4rem',
  padding: '0.45rem 0.8rem',
  cursor: 'pointer',
  backgroundColor: 'var(--c-surface)',
  color: 'var(--c-text)',
  border: '1px solid var(--c-hairline)',
  borderRadius: '6px',
  fontSize: '0.82rem',
  fontWeight: 600,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
}

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  backgroundColor: 'var(--c-primary)',
  color: 'var(--c-on-accent)',
  border: '1px solid var(--c-primary)',
}

const categorySelectStyle: CSSProperties = {
  padding: '0.4rem 0.5rem',
  border: '1px solid var(--c-hairline)',
  borderRadius: '6px',
  fontSize: '0.85rem',
  minWidth: '170px',
}

function positiveId(value: unknown): number | null {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), 1500)
    return () => window.clearTimeout(timer)
  }, [state])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <button type="button" onClick={copy} style={buttonStyle} aria-live="polite">
      {state === 'copied' ? '✓ Copiado' : state === 'failed' ? 'No se pudo copiar' : label}
    </button>
  )
}

export function TransactionActions({ detail, onNavigate }: TransactionActionsProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()

  const merchantId = positiveId(detail.merchant_id)
  const emailId = positiveId(detail.email_id)
  const amount = Number(detail.amount)
  const reference = typeof detail.reference_number === 'string' ? detail.reference_number.trim() : ''

  const { data: merchant } = useQuery({
    queryKey: ['merchant', merchantId],
    queryFn: () => fetchMerchantById(merchantId as number),
    enabled: merchantId !== null,
  })

  const { data: categories, isError: categoriesError, isPending: categoriesPending } = useQuery({
    queryKey: ['categories'],
    queryFn: fetchCategories,
    staleTime: 10 * 60 * 1000,
    enabled: merchantId !== null,
  })

  const { data: gmailMessageId } = useQuery({
    queryKey: ['gmail-message-id', emailId],
    queryFn: () => fetchGmailMessageId(emailId as number),
    enabled: emailId !== null,
    staleTime: Infinity,
  })

  const categoryMutation = useMutation({
    mutationFn: (categoryId: number) =>
      categoryId === OWN_ACCOUNT
        ? markMerchantOwnAccountById(merchantId as number)
        : updateMerchantCategoryById(merchantId as number, categoryId),
    // The category shows up in lists, totals, budgets and charts across pages.
    onSuccess: () => queryClient.invalidateQueries(),
  })

  const transactionCategoryMutation = useMutation({
    mutationFn: (categoryId: number | null) => setTransactionCategoryById(Number(detail.id), categoryId),
    onSuccess: () => queryClient.invalidateQueries(),
  })

  const goTo = (path: string) => {
    onNavigate()
    // The name lets the Transactions filter chip show it before any row loads.
    navigate(path, { state: { merchantName: merchant?.name } satisfies MerchantLinkState })
  }

  const currentCategory = merchant ? (merchant.isOwnAccount ? OWN_ACCOUNT : merchant.categoryId) : null
  const sortedCategories = [...(categories ?? [])].sort((a, b) => a.name.localeCompare(b.name))
  const categoryOptions = sortedCategories.map((cat) => (
    <option key={cat.id} value={cat.id}>
      {cat.icon} {cat.name}
    </option>
  ))
  const merchantCategoryName = categories?.find((cat) => cat.id === merchant?.categoryId)?.name ?? null
  const categoryLoadStatus = categoriesError
    ? 'No se pudieron cargar las categorías.'
    : categoriesPending || categories === undefined
      ? 'Cargando categorías…'
      : null

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
        padding: '0.9rem 1.4rem',
        borderBottom: '1px solid color-mix(in srgb, var(--c-text) 8%, transparent)',
      }}
    >
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        {merchantId !== null && (
          <>
            <button type="button" style={primaryButtonStyle} onClick={() => goTo(merchantPagePath(merchantId))}>
              Ir al merchant
            </button>
            <button type="button" style={buttonStyle} onClick={() => goTo(merchantTransactionsPath(merchantId))}>
              Ver sus transacciones
            </button>
          </>
        )}
        {gmailMessageId && (
          <a
            href={gmailMessageUrl(gmailMessageId, user?.email ?? null)}
            target="_blank"
            rel="noopener noreferrer"
            style={buttonStyle}
          >
            Abrir correo ↗
          </a>
        )}
        {Number.isFinite(amount) && <CopyButton label="Copiar monto" text={amount.toFixed(2)} />}
        {reference && <CopyButton label="Copiar referencia" text={reference} />}
      </div>

      {merchant && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <label
            htmlFor="txn-merchant-category"
            style={{ color: 'var(--c-muted)', fontSize: '0.82rem' }}
          >
            Categoría de {merchant.name}
          </label>
          <select
            id="txn-merchant-category"
            value={currentCategory ?? ''}
            disabled={categoryLoadStatus !== null || categoryMutation.isPending}
            onChange={(e) => categoryMutation.mutate(Number(e.target.value))}
            style={categorySelectStyle}
          >
            {currentCategory === null && (
              <option value="" disabled>
                Sin categoría
              </option>
            )}
            {categoryOptions}
            <option value={OWN_ACCOUNT}>🔁 Cuenta propia</option>
          </select>
          <span role="status" style={{ fontSize: '0.78rem', color: categoryMutation.isError ? 'var(--c-negative)' : 'var(--c-muted)' }}>
            {categoryMutation.isPending
              ? 'Guardando…'
              : categoryMutation.isError
                ? 'No se pudo guardar.'
                : categoryMutation.isSuccess
                  ? 'Guardado. Es la categoría por defecto de sus transacciones.'
                  : 'Categoría por defecto de sus transacciones.'}
          </span>
        </div>
      )}

      {merchantId !== null && merchant && !merchant.isOwnAccount && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <label htmlFor="txn-own-category" style={{ color: 'var(--c-muted)', fontSize: '0.82rem' }}>
            Categoría de esta transacción
          </label>
          <select
            id="txn-own-category"
            value={categoryLoadStatus ? '' : positiveId(detail.category_id) ?? ''}
            disabled={categoryLoadStatus !== null || transactionCategoryMutation.isPending}
            aria-describedby="txn-own-category-status"
            onChange={(e) => transactionCategoryMutation.mutate(positiveId(e.target.value))}
            style={categorySelectStyle}
          >
            <option value="">{categoryLoadStatus ? null : inheritOptionLabel(merchantCategoryName)}</option>
            {categoryLoadStatus === null && categoryOptions}
          </select>
          <span id="txn-own-category-status" role="status" style={{ fontSize: '0.78rem', color: categoriesError || (!categoryLoadStatus && transactionCategoryMutation.isError) ? 'var(--c-negative)' : 'var(--c-muted)' }}>
            {categoryLoadStatus ?? (transactionCategoryMutation.isPending
              ? 'Guardando…'
              : transactionCategoryMutation.isError
                ? 'No se pudo guardar.'
                : transactionCategoryMutation.isSuccess
                  ? 'Guardado. Solo esta transacción.'
                  : 'Solo esta transacción.')}
          </span>
        </div>
      )}
    </div>
  )
}
