// Turns a photo into body type matches. This is the only file to change to connect a model.

import { BODY_TYPES } from './data.js'

/** Address of the model server. While it is empty, the app shows marked sample results. */
const MODEL_URL = 'http://127.0.0.1:8000/predict'

const TIMEOUT_MS = 30_000

/** True when results are made up. The app then marks every result as a sample. */
export const isSample = !MODEL_URL

/**
 * Returns [{ type: 'suv', confidence: 0.74 }, ...], most likely first.
 * sampleId is set when the person picked a built-in sample photo.
 */
export const classify = (photo, signal, sampleId) =>
  isSample ? sampleMatches(signal, sampleId) : askServer(photo, signal)

/** The request and reply are described in README.md. */
async function askServer(photo, signal) {
  const body = new FormData()
  body.append('image', photo, 'photo.jpg')
  const response = await fetch(MODEL_URL, {
    method: 'POST',
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  })
  if (!response.ok) throw new Error(`Model server answered ${response.status}`)
  return parseReply(await response.json())
}

/** Checks a model reply, so a malformed one shows "scan failed" and not a wrong result. */
export function parseReply(reply) {
  if (!Array.isArray(reply?.matches) || !reply.matches.length) throw new Error('Reply has no "matches" list')
  return reply.matches.map(parseMatch).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
}

function parseMatch(match) {
  // Models spell labels differently, so "Pick-up" and "pickup" count as the same.
  const type = String(match?.type).toLowerCase().replace(/[^a-z]/g, '')
  if (!Object.hasOwn(BODY_TYPES, type)) throw new Error(`Unknown body type: ${match?.type}`)
  const confidence = match.confidence ?? undefined
  if (confidence === undefined) return { type }
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) {
    throw new Error('confidence must be a number from 0 to 1')
  }
  return { type, confidence }
}

// SAMPLE RESULTS. Every number here is made up, so the screens can be tried without a model.
const SAMPLES = {
  sedan: { sedan: 0.89, coupe: 0.08, hatchback: 0.03 },
  suv: { suv: 0.74, hatchback: 0.19, van: 0.07 },
  hatchback: { hatchback: 0.81, suv: 0.12, sedan: 0.07 },
  pickup: { pickup: 0.92, suv: 0.06, van: 0.02 },
  'low-confidence': { suv: 0.46, hatchback: 0.34, van: 0.2 },
}

async function sampleMatches(signal, sampleId) {
  await new Promise((resolve) => setTimeout(resolve, 1400))
  signal.throwIfAborted()
  if (sampleId === 'scan-failed') throw new Error('Sample failure')
  // Any other photo gets the SUV numbers. Nothing has looked at the photo.
  const sample = SAMPLES[sampleId] ?? SAMPLES.suv
  return Object.entries(sample).map(([type, confidence]) => ({ type, confidence }))
}
