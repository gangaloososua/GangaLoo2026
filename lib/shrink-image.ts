// lib/shrink-image.ts
//
// Round 93: shrink a photo IN THE BROWSER before it is uploaded to Supabase
// Storage, so new product / bundle pictures never get big again (the old
// ones were shrunk once by scripts/shrink-product-images.mjs).
//
//  - at most MAX_PX wide/high (default 1200), turned upright (phone EXIF),
//  - JPEG stays JPEG, WEBP stays WEBP (quality 0.82),
//  - PNG without transparency becomes JPEG (name gets .jpg), PNG with
//    transparency stays PNG (just resized),
//  - GIF (may be animated) is left alone,
//  - if anything fails, or the result is not smaller, the original file is
//    returned unchanged — uploading must never break because of this.
//
// Client-only (uses createImageBitmap + canvas).

const MAX_PX = 1200
const QUALITY = 0.82

function withExt(name: string, ext: string): string {
  const dot = name.lastIndexOf('.')
  return (dot > 0 ? name.slice(0, dot) : name) + ext
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true
  }
  return false
}

export async function shrinkImageFile(file: File, maxPx: number = MAX_PX): Promise<File> {
  try {
    if (typeof window === 'undefined' || typeof createImageBitmap !== 'function') return file
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file

    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maxPx / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * scale))
    const h = Math.max(1, Math.round(bmp.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: file.type === 'image/png' })
    if (!ctx) return file
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close?.()

    let outType = file.type
    let outName = file.name
    if (file.type === 'image/png') {
      if (!hasTransparency(ctx, w, h)) {
        outType = 'image/jpeg'
        outName = withExt(file.name, '.jpg')
        // JPEG has no transparency: paint white under the picture.
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, h)
      }
    }

    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob(resolve, outType, outType === 'image/png' ? undefined : QUALITY),
    )
    if (!blob || blob.type !== outType) return file
    // Not worth it: keep the original (unless it was too large in pixels).
    if (scale === 1 && blob.size >= file.size * 0.9) return file
    return new File([blob], outName, { type: outType, lastModified: Date.now() })
  } catch {
    return file
  }
}
