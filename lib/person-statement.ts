// lib/person-statement.ts
//
// Round 91: "Estado de cuenta" — one printable statement per person (customer,
// seller or distributor), plus the text for a WhatsApp summary.
//
// Built on the proven person_financials() RPC (same numbers as the person
// page). One extra lookup decides who owes a SELLER's invoice: like
// who_owes_me(), an invoice a seller made counts against the SELLER only when
// it has no customer attached (walk-in, pay later). Invoices sold to a
// customer are owed by that customer and are shown for information only.
// So "Total pendiente" here always equals the "Who owes me" total.
//
// Server-only (uses the server Supabase client). All money in CENTS.

import { createClient } from '@/lib/supabase/server'
import { fetchPersonFinancials, type PersonFinancials } from '@/lib/person-financials'

export const OPEN_STATUSES = ['confirmed', 'partially_paid']
const HIDDEN_STATUSES = ['draft', 'cancelled']

export const STATUS_ES: Record<string, string> = {
  draft: 'Borrador',
  confirmed: 'Pendiente',
  partially_paid: 'Pago parcial',
  paid: 'Pagada',
  refunded: 'Devuelta',
  cancelled: 'Cancelada',
}

export const METHOD_ES: Record<string, string> = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  transfer: 'Transferencia',
  paypal: 'PayPal',
  stripe: 'Stripe',
  credit: 'Crédito',
  mixed: 'Mixto',
}

export type StatementInvoice = {
  id: string
  invoice: string
  date: string
  status: string
  total_cents: number
  paid_cents: number
  owed_cents: number
  /** 'customer' = they bought it; 'seller' = they sold it to a walk-in and owe it. */
  side: 'customer' | 'seller'
}

export type StatementMovement = {
  key: string
  date: string
  kind: 'compra' | 'venta' | 'venta_cliente' | 'pago' | 'cobro' | 'cobro_cliente'
  label: string
  invoice: string
  detail: string
  /** Increases what they owe. */
  charge_cents: number
  /** Decreases what they owe. */
  credit_cents: number
  /** Shown for information only (owed by someone else). */
  info_cents: number
}

export type StatementCommission = {
  id: string
  invoice: string
  date: string
  percent: number
  amount_cents: number
  status: string
}

export type PersonStatement = {
  person: { id: string; name: string; phone: string | null; role: string; city: string | null }
  generatedAt: string
  hasCustomerSide: boolean
  hasSellerSide: boolean
  customer: {
    bought_cents: number
    paid_cents: number
    owed_cents: number
    invoices_count: number
  }
  seller: {
    sold_cents: number
    sold_count: number
    walkin_owed_cents: number
    collected_cents: number
    commissions_earned_cents: number
    commissions_paid_cents: number
    commissions_owed_cents: number
  }
  totalOwedCents: number
  openInvoices: StatementInvoice[]
  /** All movements, newest first (filtering is done by the page). */
  movements: StatementMovement[]
  commissions: StatementCommission[]
}

type ProfileLike = {
  id: string
  full_name: string
  phone: string | null
  role: string
  city?: string | null
}

async function saleCustomers(ids: string[]): Promise<Map<string, { customerId: string | null; name: string | null }>> {
  const out = new Map<string, { customerId: string | null; name: string | null }>()
  if (ids.length === 0) return out
  const supabase = await createClient()
  const byCustomer: Record<string, string> = {}
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const { data, error } = await supabase.from('sales').select('id, customer_id').in('id', chunk)
    if (error) throw new Error(`person statement: ${error.message}`)
    for (const r of (data ?? []) as Array<{ id: string; customer_id: string | null }>) {
      out.set(r.id, { customerId: r.customer_id, name: null })
      if (r.customer_id) byCustomer[r.customer_id] = ''
    }
  }
  // Customer names are a nice-to-have: never fail the statement over them.
  const cids = Object.keys(byCustomer)
  try {
    for (let i = 0; i < cids.length; i += 200) {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name')
        .in('id', cids.slice(i, i + 200))
      for (const p of (data ?? []) as Array<{ id: string; full_name: string | null }>) {
        byCustomer[p.id] = p.full_name ?? ''
      }
    }
  } catch {
    /* names stay empty */
  }
  for (const [k, v] of out) {
    if (v.customerId) v.name = byCustomer[v.customerId] || null
    out.set(k, v)
  }
  return out
}

export async function buildPersonStatement(profile: ProfileLike): Promise<PersonStatement> {
  const fin: PersonFinancials = await fetchPersonFinancials(profile.id)
  const cust = fin.customer
  const sell = fin.seller

  const sellerSales = (sell.sales ?? []).filter((s) => !HIDDEN_STATUSES.includes(s.status))
  const owners = await saleCustomers(sellerSales.map((s) => s.id))
  // An invoice the person sold to THEMSELVES is already on their customer side.
  const isWalkin = (saleId: string) => !owners.get(saleId)?.customerId
  const isSelf = (saleId: string) => owners.get(saleId)?.customerId === profile.id

  const custSales = (cust.sales ?? []).filter((s) => !HIDDEN_STATUSES.includes(s.status))

  // ---- open invoices --------------------------------------------------
  const openInvoices: StatementInvoice[] = []
  for (const s of custSales) {
    if (OPEN_STATUSES.includes(s.status) && s.outstanding_cents > 0) {
      openInvoices.push({
        id: s.id, invoice: s.invoice_number ?? '—', date: s.sold_at, status: s.status,
        total_cents: s.total_cents, paid_cents: s.paid_cents, owed_cents: s.outstanding_cents,
        side: 'customer',
      })
    }
  }
  for (const s of sellerSales) {
    if (isWalkin(s.id) && OPEN_STATUSES.includes(s.status) && s.outstanding_cents > 0) {
      openInvoices.push({
        id: s.id, invoice: s.invoice_number ?? '—', date: s.sold_at, status: s.status,
        total_cents: s.total_cents, paid_cents: s.paid_cents, owed_cents: s.outstanding_cents,
        side: 'seller',
      })
    }
  }
  openInvoices.sort((a, b) => a.date.localeCompare(b.date))

  const customerOwed = openInvoices.filter((i) => i.side === 'customer').reduce((t, i) => t + i.owed_cents, 0)
  const walkinOwed = openInvoices.filter((i) => i.side === 'seller').reduce((t, i) => t + i.owed_cents, 0)

  // ---- movements --------------------------------------------------------
  const movements: StatementMovement[] = []
  for (const s of custSales) {
    const refunded = s.status === 'refunded'
    movements.push({
      key: `c-${s.id}`, date: s.sold_at, kind: 'compra', label: 'Compra',
      invoice: s.invoice_number ?? '—',
      detail: refunded ? 'Devuelta' : STATUS_ES[s.status] ?? s.status,
      charge_cents: refunded ? 0 : s.total_cents, credit_cents: 0,
      info_cents: refunded ? s.total_cents : 0,
    })
  }
  for (const p of cust.payments ?? []) {
    movements.push({
      key: `cp-${p.id}`, date: p.paid_at, kind: 'pago', label: 'Pago',
      invoice: p.invoice_number ?? '—',
      detail: [METHOD_ES[p.method] ?? p.method, p.reference].filter(Boolean).join(' · '),
      charge_cents: 0, credit_cents: p.amount_cents, info_cents: 0,
    })
  }
  for (const s of sellerSales) {
    if (isSelf(s.id)) continue
    const walkin = isWalkin(s.id)
    const refunded = s.status === 'refunded'
    const owner = owners.get(s.id)
    movements.push({
      key: `s-${s.id}`, date: s.sold_at,
      kind: walkin ? 'venta' : 'venta_cliente',
      label: walkin ? 'Venta (por entregar)' : 'Venta a cliente',
      invoice: s.invoice_number ?? '—',
      detail: walkin
        ? (refunded ? 'Devuelta' : STATUS_ES[s.status] ?? s.status)
        : `${owner?.name ? owner.name + ' · ' : ''}${STATUS_ES[s.status] ?? s.status}`,
      charge_cents: walkin && !refunded ? s.total_cents : 0,
      credit_cents: 0,
      info_cents: walkin && !refunded ? 0 : s.total_cents,
    })
  }
  const sellerSaleIds = new Set(sellerSales.map((s) => s.id))
  for (const p of sell.payments ?? []) {
    if (!sellerSaleIds.has(p.sale_id) || isSelf(p.sale_id)) continue
    const walkin = isWalkin(p.sale_id)
    movements.push({
      key: `sp-${p.id}`, date: p.paid_at,
      kind: walkin ? 'cobro' : 'cobro_cliente',
      label: walkin ? 'Pago entregado' : 'Cobro de cliente',
      invoice: p.invoice_number ?? '—',
      detail: [METHOD_ES[p.method] ?? p.method, p.reference].filter(Boolean).join(' · '),
      charge_cents: 0,
      credit_cents: walkin ? p.amount_cents : 0,
      info_cents: walkin ? 0 : p.amount_cents,
    })
  }
  movements.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key))

  // ---- commissions -----------------------------------------------------
  const commissions: StatementCommission[] = (sell.commissions ?? [])
    .map((c) => ({
      id: c.id, invoice: c.invoice_number ?? '—', date: c.sold_at,
      percent: Number(c.percent), amount_cents: c.amount_cents, status: c.status,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))

  const hasCustomerSide = custSales.length > 0 || (cust.payments ?? []).length > 0
  const hasSellerSide =
    sellerSales.length > 0 || commissions.length > 0 || ['seller', 'distributor'].includes(profile.role)

  return {
    person: {
      id: profile.id, name: profile.full_name, phone: profile.phone,
      role: profile.role, city: profile.city ?? null,
    },
    generatedAt: new Date().toISOString(),
    hasCustomerSide,
    hasSellerSide,
    customer: {
      bought_cents: custSales.filter((s) => s.status !== 'refunded').reduce((t, s) => t + s.total_cents, 0),
      paid_cents: (cust.payments ?? []).reduce((t, p) => t + p.amount_cents, 0),
      owed_cents: customerOwed,
      invoices_count: custSales.length,
    },
    seller: {
      sold_cents: sellerSales.filter((s) => s.status !== 'refunded').reduce((t, s) => t + s.total_cents, 0),
      sold_count: sellerSales.length,
      walkin_owed_cents: walkinOwed,
      collected_cents: (sell.payments ?? []).reduce((t, p) => t + p.amount_cents, 0),
      commissions_earned_cents: sell.earned_cents ?? 0,
      commissions_paid_cents: sell.paid_cents ?? 0,
      commissions_owed_cents: sell.owed_cents ?? 0,
    },
    totalOwedCents: customerOwed + walkinOwed,
    openInvoices,
    movements,
    commissions,
  }
}
