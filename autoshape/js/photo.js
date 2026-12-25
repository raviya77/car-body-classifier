// Reading photos. A photo is { blob, width, height }.

const MAX_SIDE = 1600
const LINK_TIMEOUT_MS = 15_000

/** Takes an image file, or a <video> to photograph. Turns it upright and shrinks it to a JPEG. */
export async function readPhoto(file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff' // behind transparent images
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88))
  if (!blob) throw new Error('Could not encode the photo')
  return { blob, width: canvas.width, height: canvas.height }
}

/** Only works for sites that let other pages read their images (CORS). */
export async function fetchPhoto(link) {
  const url = new URL(link.trim())
  if (!/^https?:$/.test(url.protocol)) throw new Error('Not a web link')
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Link answered ${response.status}`)
  return readPhoto(await response.blob())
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
