'use client'

// Round 91: controls above the printable statement (never printed).
// Period choice -> URL search params (the server page does the filtering),
// Print / Save as PDF, WhatsApp summary, back to the person.

import { useState } from 'react'
import { useRouter } from 'next/navigation'

type Current = { n: number | null; todo: boolean; desde: string | null; hasta: string | null }

const TZ = 'America/Santo_Domingo'
function todayDR(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ })
}
function monthRange(offset: number): { desde: string; hasta: string } {
  const [y, m] = todayDR().split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + offset, 1))
  const last = new Date(Date.UTC(y, m + offset, 0))
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  return { desde: iso(first), hasta: iso(last) }
}

export function StatementToolbar({
  personId,
  waHref,
  hasPhone,
  current,
}: {
  personId: string
  waHref: string
  hasPhone: boolean
  current: Current
}) {
  const router = useRouter()
  const initialMode = current.desde || current.hasta ? 'custom' : current.todo ? 'todo' : String(current.n ?? 20)
  const [mode, setMode] = useState<string>(initialMode)
  const [desde, setDesde] = useState(current.desde ?? monthRange(0).desde)
  const [hasta, setHasta] = useState(current.hasta ?? todayDR())

  function go(qs: string) {
    router.push(`/estado-de-cuenta/${personId}${qs ? `?${qs}` : ''}`)
  }
  function onMode(v: string) {
    setMode(v)
    if (v === '20' || v === '50' || v === '100') go(`n=${v}`)
    else if (v === 'todo') go('todo=1')
    else if (v === 'mes') {
      const r = monthRange(0)
      go(`desde=${r.desde}&hasta=${r.hasta}`)
    } else if (v === 'mes_pasado') {
      const r = monthRange(-1)
      go(`desde=${r.desde}&hasta=${r.hasta}`)
    }
  }

  const btn = 'rounded-md border border-black/20 bg-white px-3 py-1.5 text-sm hover:bg-neutral-50'

  return (
    <div className="no-print mx-auto mb-4 max-w-[820px] space-y-2 px-2">
      <div className="flex flex-wrap items-center gap-2">
        <a href={`/people/${personId}`} className={btn}>
          ← Volver
        </a>
        <select
          value={mode}
          onChange={(e) => onMode(e.target.value)}
          className="rounded-md border border-black/20 bg-white px-2 py-1.5 text-sm"
          aria-label="Período"
        >
          <option value="20">Últimos 20 movimientos</option>
          <option value="50">Últimos 50 movimientos</option>
          <option value="100">Últimos 100 movimientos</option>
          <option value="mes">Este mes</option>
          <option value="mes_pasado">Mes pasado</option>
          <option value="custom">Fechas personalizadas…</option>
          <option value="todo">Todo</option>
        </select>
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

      {mode === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1">
            Desde
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)}
              className="rounded-md border border-black/20 bg-white px-2 py-1" />
          </label>
          <label className="flex items-center gap-1">
            Hasta
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)}
              className="rounded-md border border-black/20 bg-white px-2 py-1" />
          </label>
          <button
            type="button"
            className={btn}
            onClick={() => go([desde && `desde=${desde}`, hasta && `hasta=${hasta}`].filter(Boolean).join('&'))}
          >
            Aplicar
          </button>
        </div>
      )}

      <p className="text-xs text-black/60">
        {hasPhone
          ? 'WhatsApp abre el chat con un resumen listo. Para enviar también el PDF: «Guardar PDF» y adjúntalo en el chat.'
          : 'Esta persona no tiene teléfono guardado: WhatsApp te dejará elegir el contacto.'}
      </p>
    </div>
  )
}
