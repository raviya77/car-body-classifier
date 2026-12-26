// Turns a photo into body type matches using COCO-SSD (crop) + ONNX Runtime Web (classify).
// This is the only file to change to connect a model.

import { BODY_TYPES } from './data.js'

/** Path to the ONNX model file relative to autoshape/index.html. */
const MODEL_PATH = './car_model.onnx'

/** CDN scripts loaded on demand. */
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js'
const TF_CDN = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js'
const COCO_SSD_CDN = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'

/** Must match the exact index order in classes.json. */
const CLASSES = ['convertible', 'coupe', 'hatchback', 'pickup', 'suv', 'sedan', 'van']

const INPUT_SIZE = 224
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

// Matches crop_to_car() in app.py
const VEHICLE_CLASSES = new Set(['car', 'truck', 'bus'])
const MIN_DET_SCORE = 0.5
/** Extra space around the detected vehicle used as input to the classifier. */
const CROP_MARGIN = 0.05
/** Extra space around the detected vehicle for the on-photo corner frame. */
const FRAME_PADDING = 0.05

/** True when results are made up. False now that we run the local ONNX model. */
export const isSample = false

let sessionPromise = null
let detectorPromise = null

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`)
    if (existing) {
      if (existing.dataset.loaded === 'true') return resolve()
      existing.addEventListener('load', resolve, { once: true })
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = src
    script.onload = () => {
      script.dataset.loaded = 'true'
      resolve()
    }
    script.onerror = () => reject(new Error(`Failed to load ${src}`))
    document.head.appendChild(script)
  })
}

/** Lazily loads onnxruntime-web and creates the ONNX session once. */
async function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      if (!window.ort) await loadScript(ORT_CDN)
      return window.ort.InferenceSession.create(MODEL_PATH, {
        executionProviders: ['wasm'],
      })
    })()
  }
  return sessionPromise
}

/** Lazily loads TensorFlow.js + COCO-SSD once for vehicle detection/cropping. */
async function getDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      if (!window.tf) await loadScript(TF_CDN)
      if (!window.cocoSsd) await loadScript(COCO_SSD_CDN)
      return window.cocoSsd.load()
    })()
  }
  return detectorPromise
}

/** Converts a pixel bbox plus padding into bounds that stay inside the image (0 to 1). */
function paddedBox([bx, by, bw, bh], padding, width, height) {
  const x1 = Math.max(0, bx - bw * padding)
  const y1 = Math.max(0, by - bh * padding)
  const x2 = Math.min(width, bx + bw + bw * padding)
  const y2 = Math.min(height, by + bh + bh * padding)
  return {
    x: x1 / width,
    y: y1 / height,
    width: Math.max(1, x2 - x1) / width,
    height: Math.max(1, y2 - y1) / height,
  }
}

/**
 * Crops to the largest detected car/truck/bus.
 * Returns { crop, box }: crop is in image pixels and falls back to the full image,
 * while box is the padded frame bounds as fractions of the image (null when none is found).
 */
async function findCarCrop(bitmap) {
  const detector = await getDetector()
  const predictions = await detector.detect(bitmap)

  const vehicles = predictions.filter(
    (p) => p.score >= MIN_DET_SCORE && VEHICLE_CLASSES.has(p.class)
  )

  if (!vehicles.length) {
    return {
      crop: { x: 0, y: 0, width: bitmap.width, height: bitmap.height },
      box: null,
    }
  }

  const best = vehicles.reduce((largest, curr) => {
    const currArea = curr.bbox[2] * curr.bbox[3]
    const bestArea = largest.bbox[2] * largest.bbox[3]
    return currArea > bestArea ? curr : largest
  })

  const [bx, by, bw, bh] = best.bbox
  const mx = bw * CROP_MARGIN
  const my = bh * CROP_MARGIN

  const x1 = Math.max(0, Math.floor(bx - mx))
  const y1 = Math.max(0, Math.floor(by - my))
  const x2 = Math.min(bitmap.width, Math.floor(bx + bw + mx))
  const y2 = Math.min(bitmap.height, Math.floor(by + bh + my))

  const crop = { x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) }
  const box = paddedBox(best.bbox, FRAME_PADDING, bitmap.width, bitmap.height)
  return { crop, box }
}

/** Converts the cropped vehicle region into a normalized [1, 3, 224, 224] Float32Array (CHW). */
function preprocessCrop(bitmap, crop) {
  const canvas = document.createElement('canvas')
  canvas.width = INPUT_SIZE
  canvas.height = INPUT_SIZE
  const ctx = canvas.getContext('2d')

  ctx.drawImage(
    bitmap,
    crop.x, crop.y, crop.width, crop.height,
    0, 0, INPUT_SIZE, INPUT_SIZE
  )

  const { data } = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE)
  const plane = INPUT_SIZE * INPUT_SIZE
  const tensorData = new Float32Array(3 * plane)

  for (let i = 0; i < plane; i++) {
    const r = data[i * 4] / 255
    const g = data[i * 4 + 1] / 255
    const b = data[i * 4 + 2] / 255
    tensorData[i] = (r - MEAN[0]) / STD[0]
    tensorData[plane + i] = (g - MEAN[1]) / STD[1]
    tensorData[2 * plane + i] = (b - MEAN[2]) / STD[2]
  }
  return tensorData
}

/** Numerically stable softmax over logits. */
function softmax(logits) {
  const max = Math.max(...logits)
  const exps = Array.from(logits, (v) => Math.exp(v - max))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((v) => v / sum)
}

/**
 * Returns { matches, box }:
 * matches is [{ type: 'suv', confidence: 0.74 }, ...], most likely first.
 * box is the padded frame bounds as fractions of the photo, or null if no vehicle was found.
 */
export async function classify(photo, signal) {
  signal?.throwIfAborted()

  const bitmap = await createImageBitmap(photo)
  try {
    const [session] = await Promise.all([getSession(), getDetector()])
    signal?.throwIfAborted()

    const { crop, box } = await findCarCrop(bitmap)
    signal?.throwIfAborted()

    const tensorData = preprocessCrop(bitmap, crop)
    const inputName = session.inputNames[0]
    const outputName = session.outputNames[0]
    const inputTensor = new window.ort.Tensor('float32', tensorData, [1, 3, INPUT_SIZE, INPUT_SIZE])

    const outputs = await session.run({ [inputName]: inputTensor })
    signal?.throwIfAborted()

    const probs = softmax(outputs[outputName].data)
    const matches = CLASSES.map((type, idx) => ({ type, confidence: probs[idx] }))
    return { matches: parseReply({ matches }), box }
  } finally {
    bitmap.close?.()
  }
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
