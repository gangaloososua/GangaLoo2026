// scripts/shrink-product-images.mjs
//
// Round 93: one-time shrink of the photos in the Supabase bucket
// 'product-images' (products/... and bundles/...).
//
// Each photo bigger than MIN_KB is re-saved at most MAX_PX wide/high, same
// format, SAME FILE NAME (so every link - shop, feed, Google, Meta - keeps
// working). Photos taken on phones are turned upright first (EXIF).
//
//   node scripts/shrink-product-images.mjs                 -> TEST RUN: changes nothing, shows savings
//   node scripts/shrink-product-images.mjs --apply --backup "C:\path\to\folder"
//                                                          -> keeps a copy of every original in that
//                                                             folder, then replaces the photo
//   add --png-to-jpeg  -> PNG photos WITHOUT transparency are saved as JPEG
//                         (same file name / link; served as image/jpeg).
//                         PNGs with transparency stay PNG.
//
// Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local.
// Skips GIFs (may be animated) and any photo the shrink would not make at
// least 15% smaller. Safe to run twice: already-small photos are skipped.

import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'

const BUCKET = 'product-images'
const MAX_PX = 1200
const MIN_KB = 250
const CONCURRENCY = 4

// ---- args + env ---------------------------------------------------------
const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const bIdx = args.indexOf('--backup')
const BACKUP = bIdx >= 0 ? args[bIdx + 1] : null
const PNG_TO_JPEG = args.includes('--png-to-jpeg')
if (APPLY && !BACKUP) {
  console.error('With --apply you must also give --backup "<folder>" (a copy of every original is kept there).')
  process.exit(1)
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!m || process.env[m[1]]) continue
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
  }
}
loadEnv(path.resolve('.env.local'))
loadEnv(path.resolve('.env'))
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found in .env.local')
  process.exit(1)
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

// ---- list every file (folders are walked) ----------------------------------
async function listAll(prefix = '') {
  const out = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, {
      limit: 1000, offset, sortBy: { column: 'name', order: 'asc' },
    })
    if (error) throw new Error(`list ${prefix}: ${error.message}`)
    for (const it of data ?? []) {
      const full = prefix ? `${prefix}/${it.name}` : it.name
      if (it.id === null) out.push(...(await listAll(full))) // folder
      else out.push({ path: full, size: Number(it.metadata?.size ?? 0), type: it.metadata?.mimetype ?? '' })
    }
    if (!data || data.length < 1000) break
  }
  return out
}

// ---- shrink one --------------------------------------------------------------
// Returns { buf, type } (type = content type to save with) or null.
async function shrink(buf, type) {
  const img = sharp(buf, { failOn: 'none' }).rotate().resize({
    width: MAX_PX, height: MAX_PX, fit: 'inside', withoutEnlargement: true,
  })
  if (type === 'image/jpeg') return { buf: await img.jpeg({ quality: 80, mozjpeg: true }).toBuffer(), type }
  if (type === 'image/webp') return { buf: await img.webp({ quality: 80 }).toBuffer(), type }
  if (type === 'image/png') {
    if (PNG_TO_JPEG) {
      const { isOpaque } = await sharp(buf, { failOn: 'none' }).stats()
      if (isOpaque) {
        return {
          buf: await img.flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer(),
          type: 'image/jpeg',
        }
      }
    }
    return { buf: await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer(), type }
  }
  return null
}

const kb = (n) => `${Math.round(n / 1024)} KB`
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`

async function main() {
  console.log(APPLY ? `APPLY mode - originals copied to: ${BACKUP}` : 'TEST RUN - nothing will be changed')
  if (PNG_TO_JPEG) console.log('PNG photos without transparency -> JPEG (same name)')
  const files = await listAll()
  const todo = files.filter((f) => f.size > MIN_KB * 1024 && f.type !== 'image/gif')
  console.log(`${files.length} files in '${BUCKET}', ${todo.length} bigger than ${MIN_KB} KB`)

  let before = 0, after = 0, done = 0, changed = 0, skipped = 0, failed = 0
  const queue = [...todo]
  async function worker() {
    while (queue.length) {
      const f = queue.shift()
      try {
        const { data, error } = await supabase.storage.from(BUCKET).download(f.path)
        if (error) throw new Error(error.message)
        const buf = Buffer.from(await data.arrayBuffer())
        const res = await shrink(buf, f.type)
        const out = res?.buf
        if (!out || out.length > buf.length * 0.85) {
          skipped++
        } else {
          if (APPLY) {
            const dest = path.join(BACKUP, BUCKET, ...f.path.split('/'))
            fs.mkdirSync(path.dirname(dest), { recursive: true })
            if (!fs.existsSync(dest)) fs.writeFileSync(dest, buf)
            const { error: upErr } = await supabase.storage.from(BUCKET).upload(f.path, out, {
              contentType: res.type, upsert: true, cacheControl: '3600',
            })
            if (upErr) throw new Error(upErr.message)
          }
          before += buf.length
          after += out.length
          changed++
        }
      } catch (e) {
        failed++
        console.log(`  ! ${f.path}: ${e.message}`)
      }
      done++
      if (done % 50 === 0 || done === todo.length) {
        console.log(`  ${done}/${todo.length}  ${APPLY ? 'shrunk' : 'would shrink'} ${changed}, saved ${mb(before - after)} so far`)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  console.log('')
  console.log(`${APPLY ? 'Shrunk' : 'Would shrink'}: ${changed} photos  ${mb(before)} -> ${mb(after)}  (saves ${mb(before - after)})`)
  console.log(`Left as they were: ${skipped} (already small enough)  ·  errors: ${failed}`)
  if (changed) console.log(`Average photo: ${kb(before / changed)} -> ${kb(after / changed)}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
