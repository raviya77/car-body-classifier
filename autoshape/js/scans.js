// Saved scans: { id, createdAt, photo, matches, isSample, box?: { x, y, width, height },
// vehicles?: [{ box, crop }, ...], selected?: number, correction?: { type, note } }
// box is the corner-frame bounds as fractions of the photo (0 to 1), including FRAME_PADDING.
// vehicles and selected are kept for photos with several vehicles, so another can be scanned later.

import { BODY_TYPES, dayLabel, timeLabel } from './data.js'

const LOW_CONFIDENCE = 0.6
const HIGH_CONFIDENCE = 0.8

/** The body type id, as corrected by the person or else the model's first choice. */
export const typeOf = (scan) => scan.correction?.type ?? scan.matches[0].type
/** The model's confidence in its first choice. None after a correction, or if the model gives none. */
export const confidenceOf = (scan) => (scan.correction ? undefined : scan.matches[0].confidence)
export const isUncertain = (scan) => (confidenceOf(scan) ?? 1) < LOW_CONFIDENCE

/** filter is 'any', 'high' or 'corrected'. */
export function searchScans(scans, query, filter, now = new Date()) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return scans.filter((scan) => {
    if (filter === 'corrected' && !scan.correction) return false
    if (filter === 'high' && (confidenceOf(scan) ?? 0) < HIGH_CONFIDENCE) return false
    const { name, aliases } = BODY_TYPES[typeOf(scan)]
    const text = [name, aliases, dayLabel(scan.createdAt, now), timeLabel(scan.createdAt)].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export const newestFirst = (scans) => scans.sort((a, b) => b.createdAt - a.createdAt)

// Scans stay in this browser (IndexedDB). Nothing is uploaded except the photo sent to the model.

let database

const openDatabase = () => (database ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('autoshape', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('scans', { keyPath: 'id' })
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
}))

/** Runs one action on the store, e.g. run('readwrite', (store) => store.put(scan)). */
async function run(mode, action) {
  const transaction = (await openDatabase()).transaction('scans', mode)
  const request = action(transaction.objectStore('scans'))
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () => reject(transaction.error)
  })
}

export const loadScans = async () => newestFirst(await run('readonly', (store) => store.getAll()))
export const storeScan = (scan) => run('readwrite', (store) => store.put(scan))
export const removeScan = (id) => run('readwrite', (store) => store.delete(id))
