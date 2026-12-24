'use client'

// Round 95: "create an account = cheaper prices" pop-up on the storefront.
//
// Shown to visitors who are NOT logged in, on /tienda and the store /
// product pages (never on account, cart or checkout pages), a few seconds
// after the page opens. "Ahora no" hides it for 7 days; signing up hides it
// for good (logged-in visitors never see it).
//
// WELCOME_COUPON_LINE: set to true once the automatic 10% welcome coupon
// (Round 95 step 2) is live, so the pop-up mentions it.

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

const WELCOME_COUPON_LINE = false

const NAVY = '#0A2A66'
const GOLD = '#c9a227'
const KEY = 'gl_signup_popup'
const SNOOZE_DAYS = 7
const DELAY_MS = 4000

const STR = {
  es: {
    title: '¡Precios más bajos con tu cuenta!',
    lines: [
      'Precios más bajos en toda la tienda',
      'Ofertas y precios de Club exclusivos',
      'Tus pedidos y puntos en un solo lugar',
    ],
    coupon: '10% de descuento en tu primera compra',
    cta: 'Crear mi cuenta gratis',
    later: 'Ahora no',
    login: '¿Ya tienes cuenta? Inicia sesión',
    close: 'Cerrar',
  },
  en: {
    title: 'Lower prices with your account!',
    lines: [
      'Lower prices across the whole store',
      'Exclusive deals and Club prices',
      'Your orders and points in one place',
    ],
    coupon: '10% off your first purchase',
    cta: 'Create my free account',
    later: 'Not now',
    login: 'Already have an account? Log in',
    close: 'Close',
  },
} as const

function storeSlugFrom(path: string): string | null {
  const m = path.match(/^\/tienda\/([^/]+)/)
  return m ? decodeURIComponent(m[1]) : null
}

function hiddenOn(path: string): boolean {
  if (!path.startsWith('/tienda')) return true
  return /\/(cuenta|carrito|checkout|gracias|pedido)(\/|$)/.test(path)
}

export function SignupPopup() {
  const pathname = usePathname() || ''
  const [open, setOpen] = useState(false)
  // Nothing is rendered until the pop-up opens, so reading the browser
  // language here cannot cause a server/browser mismatch.
  const [lang] = useState<'es' | 'en'>(() =>
    typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('en') ? 'en' : 'es',
  )

  useEffect(() => {
    if (hiddenOn(pathname)) return
    try {
      const until = Number(localStorage.getItem(KEY) || 0)
      if (until && Date.now() < until) return
    } catch {
      /* storage blocked: still fine to show */
    }

    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await createClient().auth.getSession()
        if (cancelled || data.session) return
      } catch {
        /* if we can't tell, show it */
      }
      if (!cancelled) setOpen(true)
    }, DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pathname])

  function snooze() {
    setOpen(false)
    try {
      localStorage.setItem(KEY, String(Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000))
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && snooze()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const t = STR[lang]
  const slug = storeSlugFrom(pathname) ?? 'maranatha'
  const href = `/tienda/${encodeURIComponent(slug)}/cuenta`

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gl-signup-title"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 p-3 sm:items-center"
      onClick={snooze}
    >
      <div
        className="relative w-full max-w-[400px] overflow-hidden rounded-3xl bg-white shadow-2xl"
        style={{ animation: 'glpop .35s ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <style>{`@keyframes glpop{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}
          @media (prefers-reduced-motion: reduce){[style*="glpop"]{animation:none!important}}`}</style>
        <button
          type="button"
          onClick={snooze}
          aria-label={t.close}
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full bg-white/20 text-lg text-white hover:bg-white/30"
        >
          ×
        </button>

        <div className="px-6 pb-5 pt-7 text-center text-white" style={{ background: NAVY }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-512.png" alt="" className="mx-auto h-14 w-14 rounded-2xl bg-white p-1" />
          <h2 id="gl-signup-title" className="mt-3 text-[22px] font-bold leading-tight" style={{ fontFamily: 'var(--font-display)' }}>
            {t.title}
          </h2>
        </div>
        <div className="h-1.5" style={{ background: GOLD }} />

        <div className="px-6 pb-6 pt-5">
          <ul className="space-y-2 text-[14px] text-neutral-800">
            {t.lines.map((l) => (
              <li key={l} className="flex items-start gap-2">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white" style={{ background: '#1e9e54' }}>
                  ✓
                </span>
                {l}
              </li>
            ))}
          </ul>

          {WELCOME_COUPON_LINE && (
            <div className="mt-4 rounded-xl border-2 border-dashed px-3 py-2 text-center text-[15px] font-bold" style={{ borderColor: GOLD, color: NAVY, background: '#fdf8e7' }}>
              🎁 {t.coupon}
            </div>
          )}

          <a
            href={href}
            className="mt-5 block rounded-full py-3 text-center text-[15px] font-semibold text-white transition active:scale-[.98]"
            style={{ background: '#CE1126' }}
          >
            {t.cta}
          </a>
          <div className="mt-3 flex items-center justify-between text-[13px]">
            <a href={href} className="text-neutral-600 underline-offset-2 hover:underline">
              {t.login}
            </a>
            <button type="button" onClick={snooze} className="font-medium text-neutral-500 hover:text-neutral-800">
              {t.later}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
