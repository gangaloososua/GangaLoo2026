// Round 92: customer invoice (factura), redesigned.
//
// /factura/<sale id>   (the old /sales/<id>/print now redirects here)
//
// Lives OUTSIDE the (dashboard) group on purpose: no sidebar / top bar, so
// printing or "Guardar PDF" gives a clean A4 page. Same access rule as the
// old print page: any staff member may open it; sellers only their own sales.

import { notFound } from 'next/navigation'
import { getSale } from '@/lib/sales'
import { fetchStoreInfo, fetchStorePublicConfig } from '@/lib/store-config'
import { requireAdminCaller } from '@/lib/auth/guard'
import { isOwnerEquivalent } from '@/lib/auth/roles'
import { formatDOP } from '@/lib/format'
import { buildInvoiceWhatsAppLink } from '@/lib/whatsapp'
import { InvoiceToolbar } from './invoice-toolbar'

export const dynamic = 'force-dynamic'

const TZ = 'America/Santo_Domingo'

const METHOD_ES: Record<string, string> = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  transfer: 'Transferencia',
  paypal: 'PayPal',
  stripe: 'Stripe',
  credit: 'Crédito',
  mixed: 'Mixto',
}
const FULFILLMENT_ES: Record<string, string> = {
  in_store: 'En tienda',
  pickup: 'Recoger',
  delivery: 'Envío a domicilio',
}
const STATUS: Record<string, { label: string; cls: string }> = {
  paid: { label: 'PAGADA', cls: 'border-emerald-700 text-emerald-700' },
  partially_paid: { label: 'PAGO PARCIAL', cls: 'border-amber-600 text-amber-700' },
  confirmed: { label: 'PENDIENTE DE PAGO', cls: 'border-rose-700 text-rose-700' },
  refunded: { label: 'DEVUELTA', cls: 'border-purple-700 text-purple-700' },
  cancelled: { label: 'CANCELADA', cls: 'border-neutral-500 text-neutral-600' },
  draft: { label: 'BORRADOR', cls: 'border-neutral-500 text-neutral-600' },
}

function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString('es-DO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: true } : {}),
    timeZone: TZ,
  })
}

export default async function FacturaPage({ params }: { params: Promise<{ id: string }> }) {
  const caller = await requireAdminCaller()
  const { id } = await params
  const [sale, store, pub] = await Promise.all([
    getSale(id),
    fetchStoreInfo(),
    fetchStorePublicConfig().catch(() => null),
  ])
  if (!sale) notFound()
  if (!isOwnerEquivalent(caller.role) && sale.seller_id !== caller.id) notFound()

  const bank = pub?.bankInfo
  const bankLine = bank?.account
    ? `${[bank.name, bank.accountType, bank.account].filter(Boolean).join(' · ')}${bank.accountName ? ` · a nombre de ${bank.accountName}` : ''}`
    : null

  const total = sale.total_cents
  const owed = Math.max(total - sale.paid_cents, 0)
  const change = Math.max(sale.paid_cents - total, 0)
  const isOpen = sale.status === 'confirmed' || sale.status === 'partially_paid'
  const status = STATUS[sale.status] ?? { label: String(sale.status).toUpperCase(), cls: 'border-neutral-500 text-neutral-600' }
  const anyDiscount = sale.items.some((it) => it.discount_cents > 0)
  const itemsCount = sale.items.reduce((t, it) => t + Number(it.qty), 0)

  const waHref = buildInvoiceWhatsAppLink({
    phone: sale.customer_phone,
    customerName: sale.customer_name,
    invoiceNumber: sale.invoice_number,
    totalCents: total,
    paidCents: sale.paid_cents,
    dateLabel: fmtDate(sale.sold_at),
    items: sale.items.map((it) => ({ name: it.product_name, qty: Number(it.qty), lineTotalCents: it.line_total_cents })),
    storeName: 'GangaLoo',
    bankLine,
    allowNoPhone: true,
  })!

  return (
    <div className="min-h-screen bg-neutral-100 py-6 print:bg-white print:py-0">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          .no-print { display: none !important; }
          .sheet { box-shadow: none !important; margin: 0 !important; max-width: none !important; border-radius: 0 !important; }
          tr, .keep { break-inside: avoid; }
          thead { display: table-header-group; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <InvoiceToolbar saleId={sale.id} waHref={waHref} hasPhone={!!sale.customer_phone} />

      <div className="sheet mx-auto max-w-[820px] overflow-hidden rounded-xl bg-white text-[13px] leading-snug text-black shadow-sm">
        {/* Brand band */}
        <div className="flex items-center justify-between gap-4 bg-[#0A2A66] px-8 py-5 text-white">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-512.png" alt="" className="h-14 w-14 rounded-lg bg-white p-1" />
            <div>
              <div className="text-xl font-bold uppercase tracking-wide">{store.name || 'GangaLoo'}</div>
              {store.address && <div className="text-[12px] text-white/80">{store.address}</div>}
              <div className="text-[12px] text-white/80">
                {[store.phone && `Tel./WhatsApp: ${store.phone}`, store.rnc && `RNC: ${store.rnc}`, 'gangaloo.club']
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-[0.2em] text-[#c9a227]">Factura</div>
            <div className="font-mono text-2xl font-bold">{sale.invoice_number ?? '—'}</div>
            <div className="text-[12px] text-white/80">{fmtDate(sale.sold_at, true)}</div>
          </div>
        </div>
        <div className="h-1.5 bg-[#c9a227]" />

        <div className="px-8 py-6">
          {/* Customer + details + status */}
          <div className="keep grid gap-4 sm:grid-cols-[1fr_1fr_auto] print:grid-cols-[1fr_1fr_auto]">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-black/50">Cliente</div>
              <div className="text-base font-semibold">{sale.customer_name ?? 'Cliente de mostrador'}</div>
              {sale.customer_phone && <div className="text-black/70">{sale.customer_phone}</div>}
              {sale.fulfillment_method === 'delivery' && (sale.shipping_address || sale.shipping_city) && (
                <div className="mt-1 text-black/70">
                  {[sale.shipping_address, sale.shipping_city].filter(Boolean).join(', ')}
                </div>
              )}
            </div>
            <div className="space-y-0.5 text-[12.5px]">
              <Meta label="Vendedor" value={sale.seller_name ?? '—'} />
              <Meta label="Tienda" value={sale.fulfillment_warehouse_name} />
              <Meta label="Entrega" value={FULFILLMENT_ES[sale.fulfillment_method] ?? sale.fulfillment_method} />
              {sale.tracking_number && <Meta label="Guía" value={sale.tracking_number} />}
            </div>
            <div className="flex items-start justify-end">
              <div className={`rotate-[-4deg] rounded-md border-2 px-3 py-1 text-center text-[13px] font-bold tracking-widest ${status.cls}`}>
                {status.label}
              </div>
            </div>
          </div>

          {/* Items */}
          <table className="mt-6 w-full border-collapse">
            <thead>
              <tr className="bg-[#0A2A66] text-left text-[11px] uppercase tracking-wide text-white">
                <th className="px-3 py-2 font-medium">Producto</th>
                <th className="px-2 py-2 text-right font-medium">Cant.</th>
                <th className="px-2 py-2 text-right font-medium">Precio</th>
                {anyDiscount && <th className="px-2 py-2 text-right font-medium">Descuento</th>}
                <th className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((it, i) => (
                <tr key={it.id} className={`align-top ${i % 2 ? 'bg-neutral-50' : ''}`}>
                  <td className="px-3 py-2">
                    <div className="font-medium">{it.product_name}</div>
                    {it.product_sku && <div className="font-mono text-[10.5px] text-black/45">{it.product_sku}</div>}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{Number(it.qty).toLocaleString('es-DO')}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatDOP(it.unit_price_cents)}</td>
                  {anyDiscount && (
                    <td className="px-2 py-2 text-right tabular-nums text-emerald-700">
                      {it.discount_cents > 0 ? `−${formatDOP(it.discount_cents)}` : ''}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatDOP(it.line_total_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-1 text-[11px] text-black/50">
            {itemsCount.toLocaleString('es-DO')} artículo{itemsCount === 1 ? '' : 's'}
          </div>

          {/* Payments + totals */}
          <div className="keep mt-5 grid gap-6 sm:grid-cols-[1fr_280px] print:grid-cols-[1fr_280px]">
            <div>
              {sale.payments.length > 0 && (
                <>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-black/50">Pagos recibidos</div>
                  <div className="space-y-0.5">
                    {sale.payments.map((p) => (
                      <div key={p.id} className="flex justify-between gap-3 border-b border-black/10 py-0.5">
                        <span>
                          {fmtDate(p.paid_at)} · {METHOD_ES[p.method] ?? p.method}
                          {p.reference && <span className="text-black/50"> · {p.reference}</span>}
                        </span>
                        <span className="tabular-nums">{formatDOP(p.amount_cents)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {isOpen && owed > 0 && bankLine && (
                <div className="mt-3 rounded-lg border border-[#c9a227] bg-[#fdf8e7] p-3 text-[12px]">
                  <div className="font-semibold">Pague por transferencia</div>
                  <div className="text-black/75">{bankLine}</div>
                  <div className="text-black/60">Envíe el comprobante por WhatsApp{store.phone ? ` al ${store.phone}` : ''}.</div>
                </div>
              )}
            </div>
            <div className="space-y-1">
              <Row label="Subtotal" value={formatDOP(sale.subtotal_cents)} />
              {sale.discount_cents > 0 && <Row label="Descuento" value={`−${formatDOP(sale.discount_cents)}`} green />}
              {sale.shipping_cents > 0 && <Row label="Envío" value={formatDOP(sale.shipping_cents)} />}
              {sale.tax_cents > 0 && <Row label="ITBIS" value={formatDOP(sale.tax_cents)} />}
              <div className="flex items-baseline justify-between rounded-md bg-[#0A2A66] px-3 py-2 text-white">
                <span className="text-sm font-semibold uppercase tracking-wide">Total</span>
                <span className="text-xl font-bold tabular-nums">{formatDOP(total)}</span>
              </div>
              <Row label="Pagado" value={formatDOP(sale.paid_cents)} />
              {isOpen && owed > 0 && <Row label="Pendiente" value={formatDOP(owed)} bold red />}
              {change > 0 && <Row label="Devuelta (cambio)" value={formatDOP(change)} />}
            </div>
          </div>

          {/* Refund note */}
          {sale.status === 'refunded' && (
            <div className="keep mt-5 rounded-lg border-2 border-purple-700 p-3 text-center text-purple-800">
              <div className="font-bold uppercase tracking-widest">Devuelta</div>
              {sale.refunded_at && <div className="text-[12px]">{fmtDate(sale.refunded_at)}</div>}
              {sale.refund_reason && <div className="text-[12px]">{sale.refund_reason}</div>}
            </div>
          )}

          {/* Footer */}
          <div className="keep mt-8 border-t border-black/15 pt-4 text-center">
            <div className="text-base font-semibold text-[#0A2A66]">¡Gracias por su compra! 💛</div>
            <div className="mt-1 text-[11.5px] text-black/60">
              Compre en línea en <span className="font-semibold text-black/80">gangaloo.club</span>
              {store.phone ? <> · WhatsApp {store.phone}</> : null}
              {' · '}Políticas de cambio y devolución: gangaloo.club/returns
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="w-16 shrink-0 text-black/50">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  )
}

function Row({
  label,
  value,
  bold = false,
  red = false,
  green = false,
}: {
  label: string
  value: string
  bold?: boolean
  red?: boolean
  green?: boolean
}) {
  return (
    <div
      className={
        'flex justify-between px-3 ' +
        (bold ? 'font-bold ' : '') +
        (red ? 'text-rose-700 ' : green ? 'text-emerald-700 ' : '')
      }
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
