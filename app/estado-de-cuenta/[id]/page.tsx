// Round 91: Estado de cuenta (account statement) for one person.
//
// /estado-de-cuenta/<profile id>            -> last 20 movements (default)
//   ?n=50                                   -> last 50 movements
//   ?todo=1                                 -> every movement
//   ?desde=2026-11-01&hasta=2026-11-30      -> a date range (Dominican dates)
//
// Lives OUTSIDE the (dashboard) group on purpose: no sidebar, so the page
// prints (or saves as PDF) cleanly over several A4 pages. Still login-only
// (not in the middleware's public list) and owner/admin-only (requireOwner).
// Pending invoices + totals are always complete; only the movement and
// commission lists follow the chosen period.

import { notFound } from 'next/navigation'
import { requireOwner } from '@/lib/auth/guard'
import { getProfile } from '@/app/(dashboard)/people/actions'
import { buildPersonStatement, STATUS_ES, type StatementMovement } from '@/lib/person-statement'
import { fetchStoreInfo, fetchStorePublicConfig } from '@/lib/store-config'
import { formatDOP } from '@/lib/format'
import { normalizeDoPhone } from '@/lib/whatsapp'
import { StatementToolbar } from './statement-toolbar'

export const dynamic = 'force-dynamic'

const TZ = 'America/Santo_Domingo'
const ROLE_ES: Record<string, string> = {
  customer: 'Cliente',
  seller: 'Vendedor(a)',
  distributor: 'Distribuidor(a)',
  admin: 'Administrador',
  owner: 'Dueño',
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('es-DO', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ })
}
function dayKey(iso: string): string {
  // YYYY-MM-DD in Dominican time
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
}
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const money = (c: number) => (c ? formatDOP(c) : '')

type SP = Promise<Record<string, string | string[] | undefined>>

export default async function EstadoDeCuentaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: SP
}) {
  await requireOwner()
  const { id } = await params
  const sp = await searchParams
  const profile = await getProfile(id)
  if (!profile) notFound()

  const [st, store, pub] = await Promise.all([
    buildPersonStatement(profile),
    fetchStoreInfo(),
    fetchStorePublicConfig().catch(() => null),
  ])
  const bank = pub?.bankInfo

  // ---- period -----------------------------------------------------------
  const desde = isDay(sp.desde) ? sp.desde : null
  const hasta = isDay(sp.hasta) ? sp.hasta : null
  const todo = sp.todo === '1'
  const nRaw = Number(Array.isArray(sp.n) ? sp.n[0] : sp.n)
  const n = Number.isFinite(nRaw) && nRaw > 0 ? Math.min(Math.floor(nRaw), 500) : 20

  let movements: StatementMovement[]
  let commissions = st.commissions
  let periodLabel: string
  if (desde || hasta) {
    const inRange = (iso: string) => {
      const k = dayKey(iso)
      return (!desde || k >= desde) && (!hasta || k <= hasta)
    }
    movements = st.movements.filter((m) => inRange(m.date))
    commissions = st.commissions.filter((c) => inRange(c.date))
    periodLabel = `Del ${desde ? fmtDate(`${desde}T12:00:00-04:00`) : 'inicio'} al ${hasta ? fmtDate(`${hasta}T12:00:00-04:00`) : 'hoy'}`
  } else if (todo) {
    movements = st.movements
    periodLabel = 'Todos los movimientos'
  } else {
    movements = st.movements.slice(0, n)
    commissions = st.commissions.slice(0, n)
    periodLabel = `Últimos ${n} movimientos`
  }
  const periodCharge = movements.reduce((t, m) => t + m.charge_cents, 0)
  const periodCredit = movements.reduce((t, m) => t + m.credit_cents, 0)

  const today = fmtDate(st.generatedAt)
  const both = st.hasCustomerSide && st.hasSellerSide

  // ---- WhatsApp text ------------------------------------------------------
  const first = (st.person.name || '').trim().split(/\s+/)[0] || ''
  const lines: string[] = [`Hola${first ? ' ' + first : ''}, este es su estado de cuenta de ${store.name || 'GangaLoo'} al ${today}.`, '']
  if (st.openInvoices.length > 0) {
    lines.push('Facturas pendientes:')
    const MAX = 15
    for (const inv of st.openInvoices.slice(0, MAX)) {
      lines.push(`• ${inv.invoice} (${fmtDate(inv.date)}): ${formatDOP(inv.owed_cents)}${both && inv.side === 'seller' ? ' (venta)' : ''}`)
    }
    if (st.openInvoices.length > MAX) lines.push(`• … y ${st.openInvoices.length - MAX} más`)
    lines.push('', `*Total pendiente: ${formatDOP(st.totalOwedCents)}*`)
  } else {
    lines.push('No tiene saldo pendiente. ✅')
  }
  const lastCredit = st.movements.find((m) => m.credit_cents > 0)
  if (lastCredit) lines.push(`Último pago recibido: ${formatDOP(lastCredit.credit_cents)} el ${fmtDate(lastCredit.date)}.`)
  if (st.seller.commissions_owed_cents > 0) {
    lines.push(`Comisiones a su favor por pagar: ${formatDOP(st.seller.commissions_owed_cents)}.`)
  }
  if (st.totalOwedCents > 0 && bank?.account) {
    lines.push(
      '',
      `Puede pagar por transferencia: ${[bank.name, bank.accountType, bank.account].filter(Boolean).join(' · ')}${bank.accountName ? ` · a nombre de ${bank.accountName}` : ''}.`,
    )
  }
  lines.push('', '¡Gracias por su confianza! 🙏')
  const waText = lines.join('\n')
  const phone = normalizeDoPhone(st.person.phone)
  const waHref = `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(waText)}`

  return (
    <div className="min-h-screen bg-neutral-100 py-6 print:bg-white print:py-0">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          .no-print { display: none !important; }
          .sheet { box-shadow: none !important; margin: 0 !important; padding: 0 !important; max-width: none !important; }
          tr, .keep { break-inside: avoid; }
          thead { display: table-header-group; }
        }
      `}</style>

      <StatementToolbar
        personId={st.person.id}
        waHref={waHref}
        hasPhone={!!phone}
        current={{ n: desde || hasta || todo ? null : n, todo, desde, hasta }}
      />

      <div className="sheet mx-auto max-w-[820px] bg-white p-8 text-[12.5px] leading-snug text-black shadow-sm">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-512.png" alt="" className="h-12 w-12 rounded" />
            <div>
              <div className="text-lg font-bold uppercase tracking-wide">{store.name || 'GangaLoo'}</div>
              {store.address && <div className="text-black/70">{store.address}</div>}
              <div className="text-black/70">
                {[store.phone && `Tel: ${store.phone}`, store.rnc && `RNC: ${store.rnc}`].filter(Boolean).join(' · ')}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xl font-bold">Estado de cuenta</div>
            <div className="text-black/70">Fecha: {today}</div>
            <div className="text-black/70">{periodLabel}</div>
          </div>
        </div>

        {/* Person + headline */}
        <div className="keep mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-black/60">{ROLE_ES[st.person.role] ?? st.person.role}</div>
            <div className="text-base font-semibold">{st.person.name}</div>
            <div className="text-black/70">{[st.person.phone, st.person.city].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="rounded-lg border-2 border-black px-4 py-2 text-right">
            <div className="text-[11px] uppercase tracking-wide text-black/60">Total pendiente</div>
            <div className="text-2xl font-bold tabular-nums">{formatDOP(st.totalOwedCents)}</div>
          </div>
        </div>

        {/* Summary */}
        <div className="keep mt-4 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
          {st.hasCustomerSide && (
            <Box title="Como cliente">
              <Line label={`Compras (${st.customer.invoices_count})`} value={formatDOP(st.customer.bought_cents)} />
              <Line label="Pagado" value={formatDOP(st.customer.paid_cents)} />
              <Line label="Pendiente" value={formatDOP(st.customer.owed_cents)} bold />
            </Box>
          )}
          {st.hasSellerSide && (
            <Box title="Como vendedor(a)">
              <Line label={`Ventas (${st.seller.sold_count})`} value={formatDOP(st.seller.sold_cents)} />
              <Line label="Cobrado en sus ventas" value={formatDOP(st.seller.collected_cents)} />
              <Line label="Pendiente por entregar" value={formatDOP(st.seller.walkin_owed_cents)} bold />
            </Box>
          )}
          {st.hasSellerSide && (
            <Box title="Comisiones">
              <Line label="Ganadas" value={formatDOP(st.seller.commissions_earned_cents)} />
              <Line label="Pagadas" value={formatDOP(st.seller.commissions_paid_cents)} />
              <Line label="Por pagarle" value={formatDOP(st.seller.commissions_owed_cents)} bold />
            </Box>
          )}
        </div>

        {/* Open invoices */}
        <Section title="Facturas pendientes">
          {st.openInvoices.length === 0 ? (
            <p className="text-black/70">No hay facturas pendientes. ¡Todo al día!</p>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-black text-left text-[11px] uppercase tracking-wide text-black/60">
                  <th className="py-1 pr-2 font-medium">Fecha</th>
                  <th className="py-1 pr-2 font-medium">Factura</th>
                  {both && <th className="py-1 pr-2 font-medium">Tipo</th>}
                  <th className="py-1 pr-2 font-medium">Estado</th>
                  <th className="py-1 pr-2 text-right font-medium">Total</th>
                  <th className="py-1 pr-2 text-right font-medium">Pagado</th>
                  <th className="py-1 text-right font-medium">Pendiente</th>
                </tr>
              </thead>
              <tbody>
                {st.openInvoices.map((i) => (
                  <tr key={i.side + i.id} className="border-b border-black/15">
                    <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(i.date)}</td>
                    <td className="py-1 pr-2 font-medium">{i.invoice}</td>
                    {both && <td className="py-1 pr-2">{i.side === 'seller' ? 'Venta' : 'Compra'}</td>}
                    <td className="py-1 pr-2">{STATUS_ES[i.status] ?? i.status}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{formatDOP(i.total_cents)}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{formatDOP(i.paid_cents)}</td>
                    <td className="py-1 text-right font-semibold tabular-nums">{formatDOP(i.owed_cents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-black">
                  <td colSpan={both ? 6 : 5} className="py-1.5 pr-2 text-right font-semibold">Total pendiente</td>
                  <td className="py-1.5 text-right text-[14px] font-bold tabular-nums">{formatDOP(st.totalOwedCents)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </Section>

        {/* Movements */}
        <Section title={`Movimientos · ${periodLabel.toLowerCase()}`}>
          {movements.length === 0 ? (
            <p className="text-black/70">No hay movimientos en este período.</p>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-black text-left text-[11px] uppercase tracking-wide text-black/60">
                  <th className="py-1 pr-2 font-medium">Fecha</th>
                  <th className="py-1 pr-2 font-medium">Movimiento</th>
                  <th className="py-1 pr-2 font-medium">Factura</th>
                  <th className="py-1 pr-2 font-medium">Detalle</th>
                  <th className="py-1 pr-2 text-right font-medium">Cargo</th>
                  <th className="py-1 text-right font-medium">Abono</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.key} className="border-b border-black/15 align-top">
                    <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(m.date)}</td>
                    <td className="py-1 pr-2">{m.label}</td>
                    <td className="py-1 pr-2 font-medium">{m.invoice}</td>
                    <td className="py-1 pr-2 text-black/70">
                      {m.detail}
                      {m.info_cents > 0 && <span> · {formatDOP(m.info_cents)} (informativo)</span>}
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">{money(m.charge_cents)}</td>
                    <td className="py-1 text-right tabular-nums">{money(m.credit_cents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-black font-semibold">
                  <td colSpan={4} className="py-1.5 pr-2 text-right">Totales del período</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatDOP(periodCharge)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatDOP(periodCredit)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-1 text-[11px] text-black/60">
            Cargo = facturas a su cuenta · Abono = pagos recibidos. Las ventas a clientes y sus cobros son informativos (los debe el cliente).
          </p>
        </Section>

        {/* Commissions */}
        {st.hasSellerSide && (
          <Section title={`Comisiones · ${periodLabel.toLowerCase()}`}>
            {commissions.length === 0 ? (
              <p className="text-black/70">No hay comisiones en este período.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-black text-left text-[11px] uppercase tracking-wide text-black/60">
                    <th className="py-1 pr-2 font-medium">Fecha</th>
                    <th className="py-1 pr-2 font-medium">Factura</th>
                    <th className="py-1 pr-2 text-right font-medium">%</th>
                    <th className="py-1 pr-2 text-right font-medium">Comisión</th>
                    <th className="py-1 text-right font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((c) => (
                    <tr key={c.id} className="border-b border-black/15">
                      <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(c.date)}</td>
                      <td className="py-1 pr-2 font-medium">{c.invoice}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{c.percent}%</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatDOP(c.amount_cents)}</td>
                      <td className="py-1 text-right">{c.status === 'paid' ? 'Pagada' : c.status === 'pending' ? 'Por pagar' : c.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        )}

        {/* Footer */}
        <div className="keep mt-6 border-t border-black/30 pt-3 text-[11.5px] text-black/75">
          {bank?.account && (
            <div>
              <span className="font-semibold text-black">Pagos por transferencia:</span>{' '}
              {[bank.name, bank.accountType, bank.account].filter(Boolean).join(' · ')}
              {bank.accountName ? ` · a nombre de ${bank.accountName}` : ''}
            </div>
          )}
          <div className="mt-1">
            Si tiene alguna pregunta sobre este estado de cuenta, escríbanos{store.phone ? ` al ${store.phone}` : ''}. ¡Gracias por su confianza!
          </div>
          <div className="mt-1 text-[10.5px] text-black/50">Generado el {today} · {st.person.name}</div>
        </div>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6">
      <div className="mb-1.5 text-[13px] font-bold uppercase tracking-wide">{title}</div>
      {children}
    </div>
  )
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-black/30 p-3">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-black/60">{title}</div>
      <div className="space-y-0.5">{children}</div>
    </div>
  )
}

function Line({ label, value, bold = false }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={'flex justify-between gap-3 ' + (bold ? 'font-semibold' : '')}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
