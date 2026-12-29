// Turns a photo into body type matches using COCO-SSD (crop) + ONNX Runtime Web (classify).
// This is the only file to change to connect a model.

import { BODY_TYPES } from './data.js'

/** Path to the ONNX model file relative to autoshape/index.html. */
const MODEL_PATH = './car_model.onnx'

/** CDN scripts loaded on demand. */
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js'
const ORT_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/'
const TF_CDN = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js'
const COCO_SSD_CDN = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'

const MODEL_TIMEOUT_MS = 60_000
const SCRIPT_TIMEOUT_MS = 20_000
const DETECT_MAX_SIDE = 640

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

/** Thrown when the detector can't find a car, truck or bus in the photo. */
export class NoCarError extends Error {
  constructor() {
    super('No car detected in this photo. Please upload a clear photo of a vehicle.')
    this.name = 'NoCarError'
  }
}

let sessionPromise = null
let detectorPromise = null
const scriptPromises = new Map()

function throwIfAborted(signal) {
  if (signal?.aborted) {
    if (signal.reason !== undefined) throw signal.reason
    const error = typeof DOMException === 'function'
      ? new DOMException('The operation was aborted.', 'AbortError')
      : Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
    throw error
  }
}

async function createOrientedBitmap(photo) {
  try {
    return await createImageBitmap(photo, { imageOrientation: 'from-image' })
  } catch {
    return createImageBitmap(photo)
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function loadScript(src) {
  const inFlight = scriptPromises.get(src)
  if (inFlight) return inFlight

  const promise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`)
    if (existing?.dataset.loaded === 'true') {
      resolve()
      return
    }

    const script = existing || document.createElement('script')
    let settled = false

    const cleanup = () => {
      clearTimeout(timer)
      script.removeEventListener('load', onLoad)
      script.removeEventListener('error', onError)
    }

    const fail = (message) => {
      if (settled) return
      settled = true
      cleanup()
      script.remove() // so a retry adds it again
      reject(new Error(message))
    }

    const onLoad = () => {
      if (settled) return
      settled = true
      cleanup()
      script.dataset.loaded = 'true'
      resolve()
    }

    const onError = () => {
      fail(`Failed to load ${src}`)
    }

    const timer = setTimeout(() => {
      fail(`Timed out loading ${src} after ${SCRIPT_TIMEOUT_MS / 1000}s`)
    }, SCRIPT_TIMEOUT_MS)

    script.addEventListener('load', onLoad, { once: true })
    script.addEventListener('error', onError, { once: true })

    if (!existing) {
      script.src = src
      document.head.appendChild(script)
    }
  }).catch((error) => {
    scriptPromises.delete(src)
    throw error
  })

  scriptPromises.set(src, promise)
  return promise
}

async function fetchModelBytes(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim())
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    if (contentType.includes('text/html')) {
      throw new Error('Server returned HTML instead of the ONNX model file')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength === 0) {
      throw new Error('Model response was empty')
    }
    return bytes
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error(`Timed out after ${MODEL_TIMEOUT_MS / 1000}s`)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** Loads onnxruntime-web and creates the ONNX session once. */
async function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      if (!window.ort) {
        try {
          await loadScript(ORT_CDN)
        } catch (error) {
          throw new Error(`Failed to load ONNX Runtime: ${errorMessage(error)}`)
        }
      }

      const ort = window.ort
      if (!ort?.InferenceSession) {
        throw new Error('Failed to load ONNX Runtime: InferenceSession is unavailable')
      }

      let modelBytes
      try {
        modelBytes = await fetchModelBytes(MODEL_PATH)
      } catch (error) {
        throw new Error(`Failed to fetch model (${MODEL_PATH}): ${errorMessage(error)}`)
      }

      if (ort.env?.wasm) {
        ort.env.wasm.numThreads = 1
        ort.env.wasm.proxy = false
        ort.env.wasm.wasmPaths = ORT_WASM_PATHS
      }

      try {
        return await ort.InferenceSession.create(modelBytes, {
          executionProviders: ['wasm'],
        })
      } catch (error) {
        throw new Error(`Failed to initialize ONNX session: ${errorMessage(error)}`)
      }
    })().catch((error) => {
      sessionPromise = null // allow a retry after a network failure
      throw error
    })
  }
  return sessionPromise
}

async function switchToCpuBackend() {
  const tf = window.tf
  if (!tf || typeof tf.setBackend !== 'function') {
    throw new Error('TensorFlow.js CPU backend is unavailable')
  }
  await tf.setBackend('cpu')
  await tf.ready()
}

async function loadDetector(forceCpu = false) {
  if (!window.tf) {
    try {
      await loadScript(TF_CDN)
    } catch (error) {
      throw new Error(`Failed to load TensorFlow.js: ${errorMessage(error)}`)
    }
  }
  if (!window.cocoSsd) {
    try {
      await loadScript(COCO_SSD_CDN)
    } catch (error) {
      throw new Error(`Failed to load COCO-SSD detector: ${errorMessage(error)}`)
    }
  }

  if (forceCpu) {
    try {
      await switchToCpuBackend()
      return await window.cocoSsd.load()
    } catch (error) {
      throw new Error(`Failed to initialize vehicle detector on CPU backend: ${errorMessage(error)}`)
    }
  }

  try {
    await window.tf.ready?.()
    return await window.cocoSsd.load()
  } catch (webglError) {
    const backend = window.tf?.getBackend?.()
    if (backend === 'cpu') {
      throw new Error(`Failed to initialize vehicle detector: ${errorMessage(webglError)}`)
    }
    try {
      await switchToCpuBackend()
      return await window.cocoSsd.load()
    } catch (cpuError) {
      throw new Error(
        `Failed to initialize vehicle detector (WebGL: ${errorMessage(webglError)}; CPU fallback: ${errorMessage(cpuError)})`
      )
    }
  }
}

/** Loads TensorFlow.js + COCO-SSD once for vehicle detection/cropping. */
async function getDetector() {
  if (!detectorPromise) {
    detectorPromise = loadDetector(false).catch((error) => {
      detectorPromise = null // allow a retry after a network failure
      throw error
    })
  }
  return detectorPromise
}

async function reloadDetectorOnCpu() {
  detectorPromise = loadDetector(true).catch((error) => {
    detectorPromise = null
    throw error
  })
  return detectorPromise
}

/** Starts downloading both models, so the first scan doesn't wait for them. */
export async function prepareModel() {
  await Promise.all([getSession(), getDetector()])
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

/** Turns one detector bbox into its frame box (0 to 1) and classifier crop (pixels). */
function makeVehicle(bbox, width, height) {
  const [bx, by, bw, bh] = bbox
  const mx = bw * CROP_MARGIN
  const my = bh * CROP_MARGIN

  const x1 = Math.max(0, Math.floor(bx - mx))
  const y1 = Math.max(0, Math.floor(by - my))
  const x2 = Math.min(width, Math.floor(bx + bw + mx))
  const y2 = Math.min(height, Math.floor(by + bh + my))

  return {
    box: paddedBox(bbox, FRAME_PADDING, width, height),
    crop: { x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) },
  }
}

function parseVehicles(predictions, scaleX, scaleY, width, height) {
  const list = Array.isArray(predictions) ? predictions : []
  return list
    .filter((p) => Number.isFinite(p?.score) && p.score >= MIN_DET_SCORE && VEHICLE_CLASSES.has(p.class))
    .map((p) => [p.bbox[0] * scaleX, p.bbox[1] * scaleY, p.bbox[2] * scaleX, p.bbox[3] * scaleY])
    .sort((a, b) => b[2] * b[3] - a[2] * a[3])
    .map((bbox) => makeVehicle(bbox, width, height))
}

/** Finds every car/truck/bus in the photo, largest first. Throws when none is found. */
async function findVehiclesInBitmap(bitmap) {
  const scale = Math.min(1, DETECT_MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))

  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not prepare detection canvas')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    const scaleX = bitmap.width / canvas.width
    const scaleY = bitmap.height / canvas.height
    const detectWith = async (detector) => {
      const predictions = await detector.detect(canvas)
      return parseVehicles(predictions, scaleX, scaleY, bitmap.width, bitmap.height)
    }

    const detector = await getDetector()
    const initialBackend = window.tf?.getBackend?.()

    try {
      const vehicles = await detectWith(detector)
      if (vehicles.length) return vehicles
      if (initialBackend === 'cpu') throw new NoCarError()
    } catch (error) {
      if (error instanceof NoCarError || initialBackend === 'cpu') throw error
    }

    const cpuDetector = await reloadDetectorOnCpu()
    const retryVehicles = await detectWith(cpuDetector)
    if (!retryVehicles.length) throw new NoCarError()
    return retryVehicles
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/** Converts the cropped vehicle region into a normalized [1, 3, 224, 224] Float32Array (CHW). */
function preprocessCrop(bitmap, crop) {
  const canvas = document.createElement('canvas')
  canvas.width = INPUT_SIZE
  canvas.height = INPUT_SIZE
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not prepare crop canvas')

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
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/** Numerically stable softmax over logits. */
function softmax(logits) {
  const max = Math.max(...logits)
  const exps = Array.from(logits, (v) => Math.exp(v - max))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((v) => v / sum)
}

/**
 * Finds all vehicles in the photo.
 * Returns [{ box, crop }, ...], largest first, where box is the padded frame
 * bounds as fractions of the photo and crop is the classifier crop in pixels.
 * Throws when no vehicle is found.
 */
export async function detectVehicles(photo, signal) {
  throwIfAborted(signal)

  const bitmap = await createOrientedBitmap(photo)
  try {
    const vehicles = await findVehiclesInBitmap(bitmap)
    throwIfAborted(signal)
    return vehicles
  } finally {
    bitmap.close?.()
  }
}

/**
 * Classifies one detected vehicle (an item from detectVehicles), or the largest
 * detected vehicle when none is given.
 * Returns { matches, box }: matches is [{ type: 'suv', confidence: 0.74 }, ...],
 * most likely first, and box is the padded frame bounds as fractions of the photo.
 * Throws when no vehicle is detected.
 */
export async function classify(photo, signal, vehicle = null) {
  throwIfAborted(signal)

  const bitmap = await createOrientedBitmap(photo)
  try {
    const [session, target] = await Promise.all([
      getSession(),
      vehicle ? Promise.resolve(vehicle) : findVehiclesInBitmap(bitmap).then((vehicles) => vehicles[0]),
    ])
    throwIfAborted(signal)

    const { matches, box } = await classifyWithSession(session, bitmap, target.crop, target.box, signal)
    return { matches, box }
  } finally {
    bitmap.close?.()
  }
}

async function classifyWithSession(session, bitmap, crop, box, signal) {
  const tensorData = preprocessCrop(bitmap, crop)
  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]
  const inputTensor = new window.ort.Tensor('float32', tensorData, [1, 3, INPUT_SIZE, INPUT_SIZE])

  const outputs = await session.run({ [inputName]: inputTensor })
  throwIfAborted(signal)

  const probs = softmax(outputs[outputName].data)
  const matches = CLASSES.map((type, idx) => ({ type, confidence: probs[idx] }))
  return { matches: parseReply({ matches }), box }
}

/** Checks a model reply, so a malformed one shows "scan failed" and not a wrong result. */
export function parseReply(reply) {
  if (!Array.isArray(reply?.matches) || !reply.matches.length) throw new Error('Reply has no "matches" list')
  return reply.matches.map(parseMatch).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
}

function parseMatch(match) {
  // Models spell labels differently, so "Pick-up" and "pickup" count as the same.
  const type = String(match?.type).toLowerCase().replace(/[^a-z]/g, '')
  if (!Object.prototype.hasOwnProperty.call(BODY_TYPES, type)) throw new Error(`Unknown body type: ${match?.type}`)
  const confidence = match.confidence ?? undefined
  if (confidence === undefined) return { type }
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) {
    throw new Error('confidence must be a number from 0 to 1')
  }
  return { type, confidence }
}
