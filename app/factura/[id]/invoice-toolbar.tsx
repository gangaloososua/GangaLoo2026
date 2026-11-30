'use client'

// Round 92: buttons above the invoice (never printed).

export function InvoiceToolbar({
  saleId,
  waHref,
  hasPhone,
}: {
  saleId: string
  waHref: string
  hasPhone: boolean
}) {
  const btn = 'rounded-md border border-black/20 bg-white px-3 py-1.5 text-sm hover:bg-neutral-50'
  return (
    <div className="no-print mx-auto mb-4 max-w-[820px] space-y-2 px-2">
      <div className="flex flex-wrap items-center gap-2">
        <a href={`/sales/${saleId}`} className={btn}>
          ← Volver
        </a>
        <button type="button" onClick={() => window.print()} className={btn + ' font-semibold'}>
          🖨️ Imprimir / Guardar PDF
        </button>
        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md bg-[#25D366] px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90"
        >
          WhatsApp
        </a>
      </div>
      <p className="text-xs text-black/60">
        {hasPhone
          ? 'WhatsApp abre el chat del cliente con la factura resumida. Para enviar también el PDF: «Guardar PDF» y adjúntalo en el chat.'
          : 'Este cliente no tiene teléfono guardado: WhatsApp te dejará elegir el contacto.'}
      </p>
    </div>
  )
}
