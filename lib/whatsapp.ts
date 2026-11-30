import { formatDOP } from '@/lib/format'

// ---------------------------------------------------------------------------
// WhatsApp "click to chat" link builder for invoices.
// ---------------------------------------------------------------------------
// WhatsApp's wa.me links open a chat to a number with a pre-filled message;
// they cannot attach a file (that needs the WhatsApp Business API). So the
// flow is: open the chat with a ready-written message, the operator attaches
// the invoice PDF (from /sales/[id]/print) themselves, and sends.
//
// Phone numbers in `profiles.phone` come in two shapes:
//   "+1 (849) 847-6518"  -> already has the +1 country code
//   "8294011228"          -> bare 10-digit DR local number (809/829/849)
// wa.me wants pure digits WITH the country code and no symbols. We strip all
// non-digits, then prepend "1" to bare 10-digit numbers.
// ---------------------------------------------------------------------------

export function normalizeDoPhone(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 0) return null
  // Bare 10-digit DR local number -> add the NANP country code.
  if (digits.length === 10) return `1${digits}`
  // Already has the leading 1 (e.g. from "+1 (849)...").
  if (digits.length === 11 && digits.startsWith('1')) return digits
  // Anything else (already international / unusual): use the digits as-is.
  return digits
}

export type InvoiceWhatsAppItem = { name: string; qty: number; lineTotalCents: number }

// Round 92: richer invoice message (items, paid / still owed). Old callers
// that pass only the four basic fields still get a sensible message.
export function buildInvoiceWhatsAppText(opts: {
  customerName: string | null
  invoiceNumber: string | null
  totalCents: number
  paidCents?: number
  dateLabel?: string
  items?: InvoiceWhatsAppItem[]
  storeName?: string
  bankLine?: string | null
}): string {
  const first = (opts.customerName ?? '').trim().split(/\s+/)[0]
  const store = opts.storeName || 'GangaLoo'
  const lines: string[] = [
    `Hola${first ? ' ' + first : ''}, ¡gracias por su compra en ${store}! 🛍️`,
    '',
    `Factura ${opts.invoiceNumber ?? ''}${opts.dateLabel ? ' · ' + opts.dateLabel : ''}`.trim(),
  ]
  const items = opts.items ?? []
  const MAX = 12
  for (const it of items.slice(0, MAX)) {
    const q = Number(it.qty)
    lines.push(`• ${q !== 1 ? `${q} × ` : ''}${it.name} — ${formatDOP(it.lineTotalCents)}`)
  }
  if (items.length > MAX) lines.push(`• … y ${items.length - MAX} artículo(s) más`)
  lines.push('', `*Total: ${formatDOP(opts.totalCents)}*`)
  if (opts.paidCents != null) {
    const owed = opts.totalCents - opts.paidCents
    if (owed <= 0) {
      lines.push(`Pagado: ${formatDOP(opts.paidCents)} ✅`)
    } else {
      if (opts.paidCents > 0) lines.push(`Pagado: ${formatDOP(opts.paidCents)}`)
      lines.push(`*Pendiente: ${formatDOP(owed)}*`)
      if (opts.bankLine) lines.push('', `Puede pagar por transferencia: ${opts.bankLine}.`)
    }
  }
  lines.push('', '¡Gracias por su confianza! 🙏')
  return lines.join('\n')
}

export function buildInvoiceWhatsAppLink(opts: {
  phone: string | null
  customerName: string | null
  invoiceNumber: string | null
  totalCents: number
  paidCents?: number
  dateLabel?: string
  items?: InvoiceWhatsAppItem[]
  storeName?: string
  bankLine?: string | null
  /** true = still give a link without a number (WhatsApp lets you pick the chat). */
  allowNoPhone?: boolean
}): string | null {
  const phone = normalizeDoPhone(opts.phone)
  if (!phone && !opts.allowNoPhone) return null
  const text = buildInvoiceWhatsAppText(opts)
  return `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`
}
