// The app itself: what it remembers (state), what buttons do (actions) and what is on screen (render).
// Actions change the state, then call render().

import { NoCarError, WHOLE_PHOTO, classify, detectVehicles, isSample, prepareModel } from './classifier.js'
import { BODY_TYPES, filterBodyTypes, plural } from './data.js'
import { install } from './install.js'
import { fetchPhoto, readPhoto, releasePhotoUrl } from './photo.js'
import { loadScans, newestFirst, removeScan, searchScans, storeScan, typeOf } from './scans.js'
import * as views from './views.js'

const PAGE_SIZE = 8
const FILMSTRIP_SIZE = 4

const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => document.querySelectorAll(selector)

// ---------- State ----------

/** Choices that go back to normal when you open another screen. */
const freshChoices = () => ({
  filters: { doors: 'any', roofline: 'any', cargo: 'any', history: 'any' },
  query: '',
  limit: PAGE_SIZE,
  stage: { frame: true, zoomed: false },
  rescan: null,
})

const state = {
  scans: null, // null until the saved ones have loaded
  attempt: null, // a photo being scanned, or whose scan failed: { photo, sampleId, status }
  model: 'loading', // 'loading', 'ready' or 'failed'
  ...freshChoices(),
}

const isModelReady = () => state.model === 'ready'

function showModelNotReady() {
  showToast(state.model === 'failed'
    ? "The scanner couldn't load. Check your connection and tap Retry."
    : 'The scanner is still loading. Try again in a moment.')
}

// ---------- Pages ----------
// The address decides the page: #identify, #guide, #history or #scan-<id>.

function currentRoute() {
  const name = location.hash.slice(1)
  if (name.startsWith('scan-')) return { page: 'scan', id: name.slice(5) }
  return { page: ['guide', 'history'].includes(name) ? name : 'identify' }
}

function goTo(name) {
  location.hash = name
  render()
}

const findScan = (id) => state.scans?.find((scan) => scan.id === id)
const currentScan = () => findScan(currentRoute().id)

// ---------- Scanning ----------

let running // AbortController of the scan in progress
let pickTimer // waits for the frame animation before scanning the chosen vehicle
const FRAME_ANIMATION_MS = 280

function failureReason(error) {
  return error instanceof NoCarError ? 'no-car' : 'connection'
}

function finishAttempt(photo, sampleId, status, page, message, reason = 'connection') {
  state.attempt = status && { photo, sampleId, status, reason }
  // Don't pull people away from a page they opened while waiting.
  if (currentRoute().page === 'identify') return goTo(page)
  showToast(message, 'View', () => goTo(page))
  render()
}

async function scanPhoto(photo, sampleId) {
  if (!isModelReady()) return showModelNotReady()
  stopRescan()
  clearTimeout(pickTimer)
  pickTimer = null
  running?.abort()
  const { signal } = (running = new AbortController())

  hideToast()
  state.attempt = { photo, sampleId, status: 'scanning' }
  goTo('identify')
  try {
    const vehicles = await detectVehicles(photo.blob, signal)
    if (signal.aborted) return
    if (vehicles.length > 1) {
      state.attempt = { photo, sampleId, status: 'choosing', vehicles, active: 0 }
      render()
      return
    }
    await scanTarget(photo, sampleId, vehicles[0], signal, { vehicles, index: 0 })
  } catch (error) {
    if (signal.aborted) return
    console.error('Scan failed', error)
    finishAttempt(photo, sampleId, 'failed', 'identify', 'The scan failed.', failureReason(error))
  }
}

async function scanWholePhoto(photo, sampleId) {
  stopRescan()
  clearTimeout(pickTimer)
  pickTimer = null
  running?.abort()
  const { signal } = (running = new AbortController())
  hideToast()
  await scanTarget(photo, sampleId, WHOLE_PHOTO, signal)
}

async function scanTarget(photo, sampleId, target, signal, { vehicles, index } = {}) {
  state.attempt = { photo, sampleId, status: 'scanning', vehicle: target.box ? target : null }
  render()
  try {
    const { matches, box } = await classify(photo.blob, signal, target)
    if (signal.aborted) return
    const createdAt = Date.now()
    const id = `${createdAt}-${Math.random().toString(36).slice(2)}`
    const scan = {
      id, createdAt, photo, matches, isSample,
      ...(box && { box }),
      ...(vehicles?.length > 1 && { vehicles, selected: index }),
    }
    state.scans = [scan, ...(state.scans ?? [])]
    save([scan])
    finishAttempt(photo, sampleId, null, `scan-${id}`, 'Your scan is ready.')
  } catch (error) {
    if (signal.aborted) return
    console.error('Scan failed', error)
    finishAttempt(photo, sampleId, 'failed', 'identify', 'The scan failed.', failureReason(error))
  }
}

let rescanTimer
let rescanController

function stopRescan() {
  clearTimeout(rescanTimer)
  rescanTimer = null
  rescanController?.abort()
  rescanController = null
  state.rescan = null
}

async function startRescan(scan, index, vehicle) {
  rescanController?.abort()
  const { signal } = (rescanController = new AbortController())
  state.rescan = { scanId: scan.id, index, vehicle, status: 'scanning' }
  render()
  try {
    const { matches, box } = await classify(scan.photo.blob, signal, vehicle)
    if (signal.aborted) return
    const updated = { ...scan, matches, ...(box && { box }), selected: index }
    delete updated.correction
    state.scans = state.scans.map((s) => (s.id === scan.id ? updated : s))
    rescanController = null
    state.rescan = null
    save([updated])
    render()
  } catch (error) {
    if (signal.aborted) return
    console.error('Scan failed', error)
    rescanController = null
    state.rescan = null
    render()
    showToast("We couldn't scan that vehicle. Try tapping it again.")
  }
}

async function scanFile(file, sampleId) {
  if (!isModelReady()) return showModelNotReady()
  let photo
  try {
    photo = await readPhoto(file)
  } catch {
    return showToast("We couldn't open that file. Use a JPG, PNG or WebP photo.")
  }
  closeDialogs()
  scanPhoto(photo, sampleId)
}

// ---------- Saved scans ----------

function save(scans) {
  Promise.all(scans.map(storeScan)).catch(() =>
    showToast("This browser isn't saving scans. They will be gone when you close the page."))
}

function correctScan(scan, correction) {
  const changed = { ...scan, correction }
  state.scans = state.scans.map((s) => (s === scan ? changed : s))
  save([changed])
  render()
}

function deleteScans(removed) {
  closeDialogs()
  state.scans = state.scans.filter((scan) => !removed.includes(scan))
  render()
  for (const scan of removed) {
    removeScan(scan.id).catch(() => {})
    releasePhotoUrl(scan.photo)
  }
  showToast(`${plural(removed.length, 'scan')} deleted.`, 'Undo', () => {
    state.scans = newestFirst([...state.scans, ...removed])
    save(removed)
    render()
  })
}

// ---------- Messages and dialogs ----------

let toastTimer
let toastAction

function showToast(text, buttonText, action) {
  clearTimeout(toastTimer)
  toastTimer = setTimeout(hideToast, 7000)
  toastAction = action
  $('#toast-text').textContent = text
  $('#toast-button').textContent = buttonText
  $('#toast-button').hidden = !action
  $('#toast').hidden = false
}

function hideToast() {
  $('#toast').hidden = true
}

const closeDialogs = () => $$('dialog[open]').forEach((dialog) => dialog.close())

// ---------- Camera ----------

let cameraStream

async function openCamera() {
  // Browsers only allow a live camera on https and localhost. Elsewhere, ask for the phone's camera app.
  if (!navigator.mediaDevices) return $('#camera-input').click()

  const dialog = $('#camera-dialog')
  showCameraStatus('Starting the camera…')
  dialog.showModal()
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
    })
    stopCamera()
    cameraStream = stream
    if (!dialog.open) return stopCamera() // closed while the browser was asking for permission
    $('#camera-video').srcObject = stream
    showCameraStatus()
  } catch (error) {
    console.warn('No camera', error)
    showCameraStatus(error.name === 'NotAllowedError'
      ? 'Camera access is blocked. Allow it in your browser settings, or choose a photo instead.'
      : "We couldn't open a camera on this device. Choose a photo instead.")
  }
}

/** Shows a message in place of the picture. Without a message, shows the picture. */
function showCameraStatus(text = '') {
  $('#camera-status').textContent = text
  $('#camera-status').hidden = !text
  $('#camera-video').hidden = !!text
  $('#take-photo').disabled = true // until the picture arrives
}

function stopCamera() {
  cameraStream?.getTracks().forEach((track) => track.stop())
  cameraStream = null
  $('#camera-video').srcObject = null
}

$('#camera-video').addEventListener('loadeddata', () => { $('#take-photo').disabled = false })
$('#camera-dialog').addEventListener('close', stopCamera)

// ---------- Actions ----------
// A button with data-action="upload" runs actions.upload(button.dataset).

const actions = {
  camera: openCamera,
  takePhoto() {
    // Freeze the picture, and don't take a second photo while this one is prepared.
    $('#camera-video').pause()
    $('#take-photo').disabled = true
    scanFile($('#camera-video'))
  },
  upload() {
    closeDialogs()
    $('#upload-input').click()
  },
  openLink() {
    resetLinkForm($('#link-dialog form'))
    $('#link-dialog').showModal()
  },
  async paste() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'))
        if (type) return scanFile(await item.getType(type))
      }
      showToast('There is no photo on the clipboard.')
    } catch {
      showToast(`Press ${views.PASTE_KEYS} to paste a photo.`)
    }
  },
  async sample({ id, file }) {
    try {
      const response = await fetch(`samples/${file}`)
      scanPhoto(await readPhoto(await response.blob()), id)
    } catch {
      showToast("We couldn't load that sample photo.")
    }
  },
  retry: () => scanPhoto(state.attempt.photo, state.attempt.sampleId),
  scanAnyway() {
    const attempt = state.attempt
    if (attempt?.status !== 'failed' || attempt.reason !== 'no-car' || !isModelReady()) return
    scanWholePhoto(attempt.photo, attempt.sampleId)
  },
  pickVehicle({ index }) {
    const attempt = state.attempt
    if (attempt?.status !== 'choosing' || !running || running.signal.aborted) return
    const selected = Number(index)
    const vehicle = attempt.vehicles[selected]
    if (!vehicle) return

    clearTimeout(pickTimer)
    const moved = selected !== attempt.active
    attempt.active = selected
    const frame = $('.stage.choosing .aiming-frame')
    if (frame && moved) frame.style.inset = views.insetOf(vehicle.box)
    for (const button of $$('.vehicle-hit')) {
      button.classList.toggle('active', button.dataset.index === String(selected))
    }

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    const delay = moved && !reducedMotion ? FRAME_ANIMATION_MS : 0
    pickTimer = setTimeout(() => {
      pickTimer = null
      if (running?.signal.aborted || state.attempt !== attempt) return
      scanTarget(attempt.photo, attempt.sampleId, attempt.vehicles[selected], running.signal, {
        vehicles: attempt.vehicles,
        index: selected,
      })
    }, delay)
  },
  rescanVehicle({ index }) {
    if (!isModelReady()) return showModelNotReady()
    const scan = currentRoute().page === 'scan' ? currentScan() : null
    if (!scan?.vehicles?.length || state.rescan) return
    const selected = Number(index)
    const vehicle = scan.vehicles[selected]
    if (!vehicle || selected === (scan.selected ?? 0)) return

    clearTimeout(rescanTimer)
    let frame = $('.stage .aiming-frame')
    if (!frame) {
      state.stage.frame = true
      render()
      frame = $('.stage .aiming-frame')
    }
    for (const button of $$('.vehicle-hit')) {
      button.classList.toggle('active', button.dataset.index === String(selected))
    }

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (frame) {
      if (!reducedMotion) void frame.offsetWidth // animate from the old vehicle
      frame.style.inset = views.insetOf(vehicle.box)
    }
    const delay = frame && !reducedMotion ? FRAME_ANIMATION_MS : 0
    rescanTimer = setTimeout(() => {
      rescanTimer = null
      const latest = currentRoute().page === 'scan' ? currentScan() : null
      if (latest?.id !== scan.id) return
      startRescan(latest, selected, vehicle)
    }, delay)
  },
  cancelRescan() {
    stopRescan()
    render()
  },
  newScan() {
    stopRescan()
    clearTimeout(pickTimer)
    pickTimer = null
    running?.abort()
    state.attempt = null
    goTo('identify')
  },

  install() {
    const steps = install()
    if (steps) showToast(steps)
  },
  loadModel() {
    loadModel()
  },

  // Result screen
  toggleFrame() {
    state.stage.frame = !state.stage.frame
    render()
  },
  toggleZoom() {
    state.stage.zoomed = !state.stage.zoomed
    render()
    // Start in the middle when zooming in.
    const box = $('.stage-scroll')
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
    box.scrollTop = (box.scrollHeight - box.clientHeight) / 2
  },
  compare() {
    const scan = currentScan()
    const [first, second] = scan.matches.map(({ type }) => BODY_TYPES[type].name)
    $('#compare-title').textContent = `${first} vs. ${second}`
    $('#compare-body').innerHTML = views.compareBody(scan)
    $('#select-other').textContent = `Select ${second} Instead`
    $('#compare-dialog').showModal()
  },
  selectOther() {
    closeDialogs()
    const scan = currentScan()
    correctScan(scan, { type: scan.matches[1].type, note: '' })
  },
  openCorrect() {
    const { matches, correction } = currentScan()
    const form = $('#correct-form')
    form.reset()
    form.elements.type.value = correction?.type
    form.elements.note.value = correction?.note ?? ''
    $('#save-correction').disabled = !correction
    $('#correct-detected').textContent = `Currently detected as ${views.withConfidence(matches[0])}`
    $('#correct-dialog').showModal()
  },
  undoCorrection: () => correctScan(currentScan(), undefined),

  // Body Guide and History
  filter({ key, value }) {
    state.filters[key] = value
    render()
  },
  resetFilters() {
    state.filters = freshChoices().filters
    render()
  },
  openFilters: () => $('#filter-dialog').showModal(),
  showAll() {
    state.query = $('#search').value = ''
    actions.resetFilters()
  },
  loadMore() {
    state.limit += PAGE_SIZE
    render()
  },
  menu({ id }) {
    const scan = findScan(id)
    $('#menu-title').textContent = scan ? BODY_TYPES[typeOf(scan)].name : 'Scan History'
    $('#menu-body').innerHTML = views.menuButtons(scan)
    $('#menu-dialog').showModal()
  },
  delete: ({ id }) => deleteScans([findScan(id)]),
  clearAll: () => deleteScans(state.scans),

  close: closeDialogs,
  toast() {
    hideToast()
    toastAction()
  },
}

// ---------- Rendering ----------

let lastScreen

function render() {
  const { page, id } = currentRoute()
  const { attempt } = state
  const scans = state.scans ?? []

  // Opening another screen starts at the top, with fresh filters.
  const screen = [page, id, page === 'identify' && attempt?.status].join()
  const isNewScreen = screen !== lastScreen
  if (isNewScreen) {
    lastScreen = screen
    stopRescan()
    Object.assign(state, freshChoices())
    $('#search').value = ''
    $$('dialog[open]:not(#link-dialog)').forEach((dialog) => dialog.close())
  }

  document.body.dataset.page = page
  for (const link of $$('.top-nav a, .bottom-nav a')) {
    const isCurrent = link.hash === `#${page === 'scan' ? 'identify' : page}`
    if (isCurrent) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  for (const button of $$('[data-action="filter"]')) {
    button.setAttribute('aria-pressed', state.filters[button.dataset.key] === button.dataset.value)
  }

  // Until the saved scans have loaded, everything but the guide stays blank.
  const isReady = state.scans !== null
  const view = isReady ? viewHtml(page, id) : ''
  $('#start-screen').hidden = !isReady || page !== 'identify' || view !== ''
  $('#guide-screen').hidden = page !== 'guide'
  $('#history-screen').hidden = !isReady || page !== 'history'
  $('#view').hidden = view === ''

  setHtml($('#view'), view)
  if (page === 'guide') renderGuide()
  if (page === 'history') renderHistory(scans)
  renderRecent(scans, page, id)
  renderModel()

  if (isNewScreen) {
    $('#view').firstElementChild?.classList.add('enter')
    scrollTo(0, 0)
  }
}

/** The scanning, result and error screens. Empty when none of them is showing. */
function viewHtml(page, id) {
  if (page === 'scan') {
    const scan = findScan(id)
    if (!scan) return views.missingView()
    const rescan = state.rescan?.scanId === id ? state.rescan : null
    return views.resultView(scan, state.stage, rescan)
  }
  if (page !== 'identify' || !state.attempt) return ''
  const { status, photo, vehicles, active, vehicle, reason } = state.attempt
  if (status === 'choosing') return views.choosingView(photo, vehicles, active)
  if (status === 'scanning') return views.scanningView(photo, vehicle?.box)
  return views.failedView(photo, reason)
}

function renderGuide() {
  const { doors, roofline, cargo } = state.filters
  const types = filterBodyTypes(state.filters)
  const active = [doors, roofline, cargo].filter((value) => value !== 'any').length
  const matches = plural(types.length, 'match', 'matches')

  $$('.guide-count').forEach((el) => { el.textContent = active ? matches : plural(types.length, 'body type') })
  $('#filter-button-text').textContent = active ? `Filter (${active})` : 'Filter'
  $('#show-matches').textContent = active ? `Show ${matches}` : 'Show all'
  $('#reset-filters').hidden = !active
  $('#guide-empty').hidden = types.length > 0
  setHtml($('#guide-list'), types.map(views.guideCard).join(''))
}

function renderHistory(scans) {
  const found = searchScans(scans, state.query, state.filters.history)

  $('#history-screen').classList.toggle('empty', scans.length === 0)
  $('#history-count').textContent = plural(scans.length, 'scan')
  $$('.history-tools').forEach((el) => { el.hidden = scans.length === 0 })
  $('#history-empty').hidden = scans.length > 0
  $('#history-no-match').hidden = scans.length === 0 || found.length > 0
  $('#history-more').hidden = found.length <= state.limit
  $('#history-showing').textContent = `Showing ${state.limit} of ${found.length}`
  setHtml($('#history-list'), found.slice(0, state.limit).map(views.historyCard).join(''))
}

function renderRecent(scans, page, id) {
  $('#recent').hidden = scans.length === 0
  setHtml($('#recent-list'), scans.slice(0, 6).map((scan) => views.scanLink(scan)).join(''))

  // The filmstrip moves along with the open scan, so clicking an end one reveals more.
  const at = scans.findIndex((scan) => scan.id === id)
  const start = Math.max(0, Math.min(at - 1, scans.length - FILMSTRIP_SIZE))
  const strip = scans.slice(start, start + FILMSTRIP_SIZE)
  $('#filmstrip').hidden = scans.length === 0 || !['identify', 'scan'].includes(page)
  setHtml($('#filmstrip-list'), strip.map((scan) => `<li>${views.scanLink(scan, id)}</li>`).join(''))
}

let modelLoad = null
const lockedControls = new Set()
const SCAN_ACTIONS = new Set(['upload', 'camera', 'sample', 'openLink', 'paste', 'pickVehicle', 'rescanVehicle'])

function loadModel() {
  if (modelLoad) return modelLoad
  state.model = 'loading'
  render()
  modelLoad = prepareModel()
    .then(() => {
      modelLoad = null
      state.model = 'ready'
      render()
    })
    .catch((error) => {
      console.error('Model failed to load', error)
      modelLoad = null
      state.model = 'failed'
      render()
    })
  return modelLoad
}

/** Shows the loading banner and blocks every way to start a scan until the model is ready. */
function renderModel() {
  const banner = views.modelBanner(state.model)
  const element = $('#model-banner')
  element.hidden = !banner
  setHtml(element, banner)

  const ready = isModelReady()
  if (ready) {
    for (const control of lockedControls) control.disabled = false
    lockedControls.clear()
    return
  }
  const controls = [
    ...$$('[data-action]'),
    ...$$('.link-form input, .link-form button, .photo-input'),
  ].filter((control) => SCAN_ACTIONS.has(control.dataset.action) ||
    control.matches('.link-form input, .link-form button, .photo-input'))
  for (const control of controls) {
    if (!control.disabled) {
      control.disabled = true
      lockedControls.add(control)
    }
  }
}

const shownHtml = new WeakMap()

/** Replaces the contents only if they changed, and keeps the keyboard focus on the same button. */
function setHtml(element, html) {
  if (shownHtml.get(element) === html) return
  shownHtml.set(element, html)
  const focused = element.contains(document.activeElement) ? document.activeElement.dataset : {}
  element.innerHTML = html
  if (!focused.action) return
  const same = [...element.querySelectorAll('[data-action]')]
    .find(({ dataset }) => dataset.action === focused.action && dataset.id === focused.id)
  same?.focus({ preventScroll: true })
}

// ---------- Link forms ----------
// There are two: on the start screen and in the "Paste image link" dialog.

function setLinkStatus(form, status) {
  const box = form.closest('.link-box')
  const button = form.querySelector('[type="submit"]')
  const failed = status === 'failed'
  box.classList.toggle('failed', failed)
  box.querySelector('.link-error').hidden = !failed
  form.elements.link.setAttribute('aria-invalid', failed)
  button.disabled = status === 'loading'
  button.textContent = status === 'loading' ? 'Loading…' : failed && box.closest('dialog') ? 'Try Again' : 'Analyze'
}

function resetLinkForm(form) {
  form.reset()
  setLinkStatus(form, 'idle')
}

for (const form of $$('.link-form')) {
  form.addEventListener('input', () => setLinkStatus(form, 'idle'))
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (!isModelReady()) return showModelNotReady()
    const link = form.elements.link.value
    if (!link.trim()) return
    setLinkStatus(form, 'loading')
    try {
      const photo = await fetchPhoto(link)
      $('#link-dialog').close()
      resetLinkForm(form)
      scanPhoto(photo)
    } catch {
      setLinkStatus(form, 'failed')
    }
  })
}

// ---------- Other events ----------

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]')
  if (button) actions[button.dataset.action](button.dataset)
  else if (event.target.matches('dialog')) event.target.close() // a click beside the dialog
})

$('#search').addEventListener('input', (event) => {
  state.query = event.target.value
  render()
})

$('#correct-form').addEventListener('change', (event) => {
  if (event.target.name === 'type') $('#save-correction').disabled = false
})

$('#correct-form').addEventListener('submit', (event) => {
  event.preventDefault()
  const { type, note } = event.target.elements
  const scan = currentScan()
  closeDialogs()
  // Picking what the model already said is agreement, not a correction.
  const agrees = type.value === scan.matches[0].type
  correctScan(scan, agrees ? undefined : { type: type.value, note: note.value.trim() })
})

for (const input of $$('.photo-input')) {
  input.addEventListener('change', () => {
    const [file] = input.files
    input.value = '' // so the same photo can be picked twice
    if (file) scanFile(file)
  })
}

const isBusy = (target) => $('dialog[open]') !== null || target.matches?.('input')

addEventListener('keydown', (event) => {
  if (isBusy(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
  if (state.attempt?.status === 'scanning' || state.attempt?.status === 'choosing') {
    if (event.key === 'Escape') actions.newScan()
    return
  }
  if (state.rescan?.status === 'scanning') {
    if (event.key === 'Escape') actions.cancelRescan()
    return
  }
  // The arrow keys step through the scans.
  const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  const { page, id } = currentRoute()
  if (!by || !state.scans?.length || !['identify', 'scan'].includes(page)) return
  const at = state.scans.findIndex((scan) => scan.id === id)
  const next = at < 0 ? 0 : Math.min(state.scans.length - 1, Math.max(0, at + by))
  goTo(`scan-${state.scans[next].id}`)
})

addEventListener('paste', async (event) => {
  const file = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'))
  if (file) {
    event.preventDefault()
    return scanFile(file)
  }
  const text = event.clipboardData.getData('text').trim()
  if (isBusy(event.target) || !/^https?:\/\/\S+$/.test(text)) return
  try {
    scanPhoto(await fetchPhoto(text))
  } catch {
    showToast("We couldn't load an image from that link. Try uploading the photo.")
  }
})

const showDropOverlay = (show) => { $('#drop-overlay').hidden = !show }

addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  showDropOverlay(isModelReady())
})
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) showDropOverlay(false)
})
addEventListener('drop', (event) => {
  showDropOverlay(false)
  const [file] = event.dataTransfer.files
  if (!file) return
  event.preventDefault()
  if (!isModelReady()) return showModelNotReady()
  scanFile(file)
})

addEventListener('hashchange', render)

// ---------- Start ----------

$$('.paste-keys').forEach((el) => { el.textContent = views.PASTE_KEYS })
$$('.filters').forEach((el) => { el.innerHTML = views.guideFilters() })
$('#correct-types').innerHTML = views.typeChoices()
$('#preview-note').hidden = !isSample
render()
loadModel()

// Merged, because a scan can finish before the saved ones have loaded.
const saved = await loadScans().catch(() => [])
state.scans = [...(state.scans ?? []), ...saved.filter((scan) => !findScan(scan.id))]
render()
