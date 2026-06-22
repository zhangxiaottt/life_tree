export async function fileToDataUrl(file) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('FileReader failed'))
    reader.onload = () => resolve(String(reader.result || ''))
    reader.readAsDataURL(file)
  })
}

export async function blobToDataUrl(blob) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('FileReader failed'))
    reader.onload = () => resolve(String(reader.result || ''))
    reader.readAsDataURL(blob)
  })
}

export async function imageFileToCompressedBlob(file, opts = {}) {
  const { maxSide = 1600, quality = 0.82, mime = 'image/jpeg' } = opts
  const srcUrl = await fileToDataUrl(file)
  const img = await new Promise((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Image decode failed'))
    el.src = srcUrl
  })

  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (!w || !h) return file

  const scale = Math.min(1, maxSide / Math.max(w, h))
  const outW = Math.max(1, Math.round(w * scale))
  const outH = Math.max(1, Math.round(h * scale))

  if (scale >= 1) return file

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) return file

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, outW, outH)

  const q = clamp(quality, 0.4, 0.92)
  const blob = await new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, q)
  })
  return blob || file
}

export async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl)
  return await res.blob()
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n))
}

/**
 * Resize/compress image for local persistence (MVP).
 * - Keeps aspect ratio
 * - Defaults: maxSide 1600, jpeg quality 0.82
 */
export async function imageFileToCompressedDataUrl(file, opts = {}) {
  const { maxSide = 1600, quality = 0.82, mime = 'image/jpeg' } = opts

  const srcUrl = await fileToDataUrl(file)
  const img = await new Promise((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Image decode failed'))
    el.src = srcUrl
  })

  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (!w || !h) return srcUrl

  const scale = Math.min(1, maxSide / Math.max(w, h))
  const outW = Math.max(1, Math.round(w * scale))
  const outH = Math.max(1, Math.round(h * scale))

  // If already small enough, keep original encoding.
  if (scale >= 1) return srcUrl

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) return srcUrl

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, outW, outH)

  const q = clamp(quality, 0.4, 0.92)
  try {
    return canvas.toDataURL(mime, q)
  } catch {
    return srcUrl
  }
}

