// Reading photos. A photo is { blob, width, height }.

const MAX_SIDE = 1600
const LINK_TIMEOUT_MS = 15_000

/** Takes an image file, or a <video> to photograph. Turns it upright and shrinks it to a JPEG. */
export async function readPhoto(file) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    bitmap = await createImageBitmap(file)
  }

  let canvas = null
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare photo canvas')
    context.fillStyle = '#fff' // behind transparent images
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88))
    if (!blob) throw new Error('Could not encode the photo')
    return { blob, width: canvas.width, height: canvas.height }
  } finally {
    bitmap.close?.()
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

/** Only works for sites that let other pages read their images (CORS). */
export async function fetchPhoto(link) {
  const url = new URL(link.trim())
  if (!/^https?:$/.test(url.protocol)) throw new Error('Not a web link')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LINK_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Link answered ${response.status}`)
    const blob = await response.blob()
    return await readPhoto(blob)
  } finally {
    clearTimeout(timer)
  }
}

const urls = new WeakMap()

/** An address for <img src>, reused for as long as the page is open. */
export function photoUrl({ blob }) {
  if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob))
  return urls.get(blob)
}

export function releasePhotoUrl({ blob }) {
  URL.revokeObjectURL(urls.get(blob))
  urls.delete(blob)
}
