import type { RateBasis, SnapshotSource } from '../../api/net-worth-client'
import type { BadgeTone } from '../../lib/net-worth-view'

export const TONE_COLOR: Record<BadgeTone, string> = {
  ok: 'var(--c-green)',
  warn: 'var(--c-warning)',
  bad: 'var(--c-negative)',
  muted: 'var(--c-text-3)',
}

export const SOURCE_LABEL: Record<SnapshotSource, string> = {
  online_banking: 'Banca en línea',
  statement: 'Estado de cuenta',
  app_screenshot: 'Captura de la app',
  calculated: 'Calculado',
  estimate: 'Estimado',
}

export const BASIS_LABEL: Record<RateBasis, string> = {
  nominal: 'nominal',
  flat: 'flat',
  revolving_monthly: 'revolvente',
}

// Dates arrive as YYYY-MM-DD; noon keeps them on the same day in any time zone.
const asDate = (iso: string) => new Date(`${iso}T12:00:00`)

export const formatDay = (iso: string) =>
  asDate(iso).toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: 'numeric' })

export const formatMonth = (iso: string) =>
  asDate(iso).toLocaleDateString('es-PA', { month: 'long', year: 'numeric' })

export const formatPct = (value: number, decimals = 2) =>
  `${value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals })} %`

export const dayMs = (iso: string) => asDate(iso).getTime()
