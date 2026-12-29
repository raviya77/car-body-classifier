// HTML templates. Each function takes data and returns a string of HTML.

import { BODY_TYPES, GUIDE_FILTERS, dayLabel, percent, timeLabel } from './data.js'
import { photoUrl } from './photo.js'
import { confidenceOf, isUncertain, typeOf } from './scans.js'

export const PASTE_KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘V' : 'Ctrl+V'

// Small pieces

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`

const car = (type, width) =>
  `<svg class="car ${width < 44 ? 'small' : ''}" style="width: ${width}px" aria-hidden="true"><use href="icons.svg#car-${type}"/></svg>`

const tag = (text, style = '') => `<span class="tag ${style}">${text}</span>`

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** "SUV (74%)", or just "SUV" when the model gives no confidence. */
export const withConfidence = ({ type, confidence }) =>
  BODY_TYPES[type].name + (confidence == null ? '' : ` (${percent(confidence)})`)

const badge = (label, content) => `
  <div class="badge">
    <svg aria-hidden="true"><use href="icons.svg#badge"/></svg>
    <div>${content}</div>
    <span class="label">${label}</span>
  </div>`

/** CSS inset value for a box given as fractions of the photo. */
export const insetOf = (box) => {
  const pct = (fraction) => `${Math.round(Math.max(0, fraction) * 10000) / 100}%`
  return `${pct(box.y)} ${pct(1 - box.x - box.width)} ${pct(1 - box.y - box.height)} ${pct(box.x)}`
}

/**
 * Corner frame for the photo. With a detected vehicle box (fractions of the photo)
 * it fits those bounds; without one it falls back to a fixed inset aiming guide.
 */
const frameInset = (box) => (box ? ` style="inset: ${insetOf(box)}"` : '')

const aimingFrame = (label = '', dashed = false, box = null) => `
  <div class="aiming-frame ${dashed ? 'dashed' : ''}"${frameInset(box)}>
    <i></i><i></i><i></i><i></i>
    ${label && `<span>${label}</span>`}
  </div>`

/** The photo, sized to fit the panel without cropping. */
const stagePhoto = (photo, alt, overlay) => `
  <div class="stage-scroll">
    <div class="stage-photo" style="--ratio: ${photo.width / photo.height}; --zoom-width: ${photo.width * 1.25}px">
      <img src="${photoUrl(photo)}" alt="${alt}">
      ${overlay}
    </div>
  </div>`

// Screens

/** Banner shown above the page while the AI scanner is loading or failed to load. */
export function modelBanner(status) {
  if (status === 'loading') {
    return `
      <span class="spinner" aria-hidden="true"></span>
      <span><strong>Loading scanner…</strong> Downloading the AI model. Scanning unlocks when it's ready.</span>`
  }
  if (status === 'failed') {
    return `
      <span><strong>The scanner couldn't load.</strong> Check your internet connection and try again.</span>
      <button class="button white" data-action="loadModel">Retry</button>`
  }
  return ''
}

const blank = (width, height) => `<div class="blank" style="width: ${width}px; height: ${height}px"></div>`
const wave = (style = '') => `<div class="wave ${style}" role="progressbar" aria-label="Analyzing photo"></div>`

const vehicleHits = (vehicles, active, action) => vehicles.map((vehicle, index) => `
  <button type="button" class="vehicle-hit${index === active ? ' active' : ''}"
    data-action="${action}" data-index="${index}"
    style="inset: ${insetOf(vehicle.box)}" aria-label="Scan vehicle ${index + 1}"></button>`).join('')

const scanningCard = (heading = 'Detecting body type') => `
  <section class="card result-card" aria-hidden="true">
    <div class="result-head">
      <div>
        <span class="label">${heading}</span>
        <div class="result-name">${blank(48, 48)}<div class="stack">${blank(96, 24)}${blank(144, 16)}</div></div>
      </div>
      ${badge('Scan', blank(48, 24))}
    </div>
    <div class="tags">${blank(112, 28)}${blank(128, 28)}${blank(96, 28)}</div>
    <div class="matches">
      <div class="matches-head label"><span>Top matches</span><span>Pending</span></div>
      ${[80, 112, 128].map((width) => `
        <div class="match"><div class="match-name">${blank(width, 16)}${blank(32, 16)}</div><div class="bar"></div></div>`).join('')}
    </div>
  </section>`

export function scanningView(photo, box = null) {
  return `
    <div class="split" aria-busy="true">
      <section class="stage scanning" aria-label="Photo">
        ${wave('wide-only')}
        ${stagePhoto(photo, 'The photo being scanned', `${aimingFrame('', false, box)}<span class="scanning-label label" role="status">Analyzing photo...</span>`)}
        <div class="toolbar wide-only"><button class="button" data-action="newScan">Cancel <kbd>Esc</kbd></button></div>
      </section>
      ${wave('narrow-only')}
      <button class="button narrow-only" data-action="newScan">Cancel</button>
      ${scanningCard()}
    </div>`
}

/** Lets the person pick which of several detected vehicles to scan. */
export function choosingView(photo, vehicles, active = 0) {
  const hits = vehicleHits(vehicles, active, 'pickVehicle')
  return `
    <div class="split">
      <section class="stage choosing" aria-label="Choose a vehicle to scan">
        ${stagePhoto(photo, 'Photo with several vehicles', `${hits}${aimingFrame('', false, vehicles[active]?.box)}`)}
      </section>
      <div class="result-side">
        <section class="card choice-card" aria-label="Choose a vehicle">
          <span class="label">${vehicles.length} vehicles found</span>
          <h1>Which vehicle should we scan?</h1>
          <p class="muted">Tap a vehicle in the photo. The frame will move to it, then the model will identify its body type.</p>
          <button class="button" data-action="newScan">${icon('gallery')}Choose another photo</button>
        </section>
      </div>
    </div>`
}

function rescanningView(scan, rescan) {
  return `
    <div class="split result" aria-busy="true">
      <button class="button quiet back desktop-only" data-action="newScan">${icon('back')}Back</button>
      <section class="stage scanning" aria-label="Photo">
        ${stagePhoto(scan.photo, 'The photo you scanned', `${aimingFrame('', false, rescan.vehicle.box)}<span class="scanning-label label" role="status">Analyzing vehicle...</span>`)}
        <div class="toolbar wide-only" role="toolbar" aria-label="Photo tools">
          <button data-action="cancelRescan">Cancel</button>
        </div>
      </section>
      <button class="button narrow-only" data-action="cancelRescan">Cancel</button>
      <div class="result-side">${scanningCard('Scanning selected vehicle')}</div>
    </div>`
}

/** stage is { frame, zoomed }: whether the aiming frame is shown and the photo is enlarged. */
export function resultView(scan, stage, rescan = null) {
  if (rescan?.status === 'scanning') return rescanningView(scan, rescan)

  const { correction, matches } = scan
  const vehicles = scan.vehicles ?? []
  const selected = scan.selected ?? 0
  const canSwitch = vehicles.length > 1
  const hits = canSwitch ? vehicleHits(vehicles, selected, 'rescanVehicle') : ''
  const type = BODY_TYPES[typeOf(scan)]
  const confidence = confidenceOf(scan)
  const uncertain = isUncertain(scan)
  const [first, second] = matches

  // The wording for the three kinds of result.
  const text = correction
    ? { heading: 'Corrected by you', detail: `First detected as ${withConfidence(first)}`, badge: 'Yours' }
    : uncertain
      ? { heading: 'Borderline candidate', detail: 'Closest candidate, check top matches', badge: 'Likely' }
      : { heading: 'Detected body type', detail: type.fullName, badge: 'Match' }

  const frameLabel = (uncertain ? 'Uncertain' : type.name) + (confidence == null ? '' : ` · ${percent(confidence)}`)

  return `
    <div class="split result">
      <button class="button quiet back desktop-only" data-action="newScan">${icon('back')}Back</button>

      <section class="stage ${stage.zoomed ? 'zoomed' : ''}" aria-label="Photo">
        ${stagePhoto(scan.photo, 'The photo you scanned', `${hits}${stage.frame ? aimingFrame(frameLabel, uncertain, scan.box) : ''}`)}
        <div class="toolbar wide-only" role="toolbar" aria-label="Photo tools">
          <button data-action="toggleFrame" aria-pressed="${stage.frame}">Frame</button>
          <button data-action="paste">Paste <kbd>${PASTE_KEYS}</kbd></button>
          <button data-action="toggleZoom" class="round" aria-label="${stage.zoomed ? 'Zoom out' : 'Zoom in'}">${icon(stage.zoomed ? 'zoom-out' : 'zoom-in')}</button>
        </div>
      </section>

      <div class="result-side">
        ${scan.isSample ? `<p class="sample-note" role="note"><strong>Sample result.</strong> The AI model isn't connected yet, so these numbers are made up.</p>` : ''}
        ${uncertain ? `
          <div class="low-confidence">
            <span class="red-dot"></span>
            <span>Low confidence. Try a side or three-quarter angle.</span>
            <button class="button phone-only" data-action="camera">Retake</button>
            <button class="button desktop-only" data-action="upload">New photo</button>
          </div>` : ''}
        <section class="card result-card" aria-label="Result">
          <div class="result-head">
            <div>
              <span class="label">${text.heading}</span>
              <div class="result-name">
                <span class="car-tile">${car(typeOf(scan), 36)}</span>
                <div><h1>${type.name}</h1><p class="muted">${text.detail}</p></div>
              </div>
            </div>
            ${badge(text.badge, confidence == null ? icon('check') : `<span class="dots">${percent(confidence)}</span>`)}
          </div>
          ${canSwitch ? '<p class="muted vehicle-hint">Tap another vehicle in the photo to scan it.</p>' : ''}
          ${correction?.note ? `<p class="muted">Your note: ${escapeHtml(correction.note)}</p>` : ''}
          ${uncertain ? '' : `
            <div class="stack">
              <h2 class="label">Typical for this type</h2>
              <div class="tags">${Object.entries(type.typical).map(([key, value]) => tag(`${key}: ${value}`)).join('')}</div>
            </div>`}
          ${topMatches(matches.slice(0, 3))}
          <div class="result-actions">
            ${!correction && second ? `
              <button class="button ${uncertain ? 'bright' : ''}" data-action="compare">
                ${icon('compare')}Compare ${BODY_TYPES[first.type].name} vs. ${BODY_TYPES[second.type].name}
              </button>` : ''}
            ${correction ? '<button class="button" data-action="undoCorrection">Undo correction</button>' : ''}
            <button class="text-button label" data-action="openCorrect">${correction ? 'Change correction' : 'Wrong body type?'}</button>
          </div>
        </section>
        <button class="button red big phone-only" data-action="newScan">${icon('camera')}New Scan</button>
      </div>
    </div>`
}

function topMatches(matches) {
  // One bare body type has nothing more to list than the title already says.
  if (matches.length === 1 && matches[0].confidence == null) return ''
  return `
    <div class="matches">
      <div class="matches-head label"><h2>Top matches</h2><span>${matches.length} ${matches.length === 1 ? 'candidate' : 'candidates'}</span></div>
      ${matches.map(({ type, confidence }) => `
        <div class="match">
          <div class="match-name">
            ${car(type, 36)}<span>${BODY_TYPES[type].name}</span>
            ${confidence == null ? '' : `<span class="match-percent">${percent(confidence)}</span>`}
          </div>
          ${confidence == null ? '' : `<div class="bar"><div style="width: ${percent(confidence)}"></div></div>`}
        </div>`).join('')}
    </div>`
}

const problemView = ({ label, title, text, photo, buttons }) => `
  <div class="problem ${photo ? '' : 'no-photo'}" role="alert">
    <span class="label"><span class="red-dot"></span> ${label}</span>
    ${photo ? `<img src="${photoUrl(photo)}" alt="The photo you scanned">` : ''}
    <div><h1>${title}</h1><p class="muted">${text}</p></div>
    <div class="problem-buttons">${buttons}</div>
  </div>`

export const failedView = (photo, reason = 'connection') => reason === 'no-car'
  ? problemView({
    photo,
    label: 'No car found',
    title: 'No car detected in this photo.',
    text: 'Please upload a clear photo of a vehicle.',
    buttons: `
      <button class="button white" data-action="scanAnyway">Scan whole photo anyway</button>
      <button class="button" data-action="newScan">Try another photo</button>
      <a class="button quiet" href="#guide">Use the Body Guide</a>`,
  })
  : problemView({
    photo,
    label: 'Scan failed',
    title: "We couldn't scan this photo",
    text: 'Check your internet connection and try again. Your photo is still here.',
    buttons: `
      <button class="button white" data-action="retry">Try Again</button>
      <button class="button" data-action="newScan">Use another photo</button>
      <a class="button quiet" href="#guide">Use the Body Guide</a>`,
  })

export const missingView = () => problemView({
  label: 'Scan not found',
  title: "This scan isn't here",
  text: 'It was deleted, or it was made in another browser. Scans are kept only in the browser that made them.',
  buttons: '<button class="button white" data-action="newScan">Identify a car</button>',
})

// List items

export const guideCard = (id) => {
  const { name, aliases, tags } = BODY_TYPES[id]
  return `
    <li class="card guide-card">
      <span class="car-tile">${car(id, 138)}</span>
      <div><h2>${name}</h2><p class="muted">${aliases}</p></div>
      <div class="tags">${tags.map((text) => tag(text)).join('')}</div>
    </li>`
}

export function historyCard(scan) {
  const { id, correction, photo, createdAt, isSample } = scan
  const { name } = BODY_TYPES[typeOf(scan)]
  const confidence = confidenceOf(scan)
  const score = confidence == null ? '' : percent(confidence)
  return `
    <li class="card history-card">
      <a class="history-photo" href="#scan-${id}" tabindex="-1" aria-hidden="true">
        <img src="${photoUrl(photo)}" alt="" loading="lazy">
        <span class="desktop-only">${car(typeOf(scan), 34)}${correction ? 'Corrected by you' : score}</span>
      </a>
      <div class="history-info">
        <h2><a href="#scan-${id}">${name}</a></h2>
        ${correction ? tag('Corrected', 'bright') : tag(isSample ? 'Sample' : 'AI result')}
        <p>${dayLabel(createdAt)} · ${timeLabel(createdAt)}${score && `<span class="phone-only"> · <b>${score}</b></span>`}</p>
      </div>
      <button class="icon-button plain phone-only" data-action="menu" data-id="${id}" aria-label="Options for ${name}">${icon('more')}</button>
      <div class="history-buttons desktop-only">
        <a href="#scan-${id}" aria-label="Open ${name}">${icon('open')}Open</a>
        <button data-action="delete" data-id="${id}" aria-label="Delete ${name}">${icon('delete')}Delete</button>
      </div>
    </li>`
}

/** A small photo link, used in the desktop filmstrip and the phone's "Recent" row. */
export const scanLink = (scan, currentId) => `
  <a class="scan-link" href="#scan-${scan.id}" ${scan.id === currentId ? 'aria-current="true"' : ''}>
    <img src="${photoUrl(scan.photo)}" alt=""><span>${BODY_TYPES[typeOf(scan)].name}</span>
  </a>`

// Filters and dialogs

export const guideFilters = () => GUIDE_FILTERS.map(([key, title, choices]) => `
  <div class="stack">
    <span class="label">${title}</span>
    <div class="segments" role="group" aria-label="${title}">
      ${['any', ...choices].map((value) => `<button data-action="filter" data-key="${key}" data-value="${value}">${value}</button>`).join('')}
    </div>
  </div>`).join('')

export const menuButtons = (scan) => scan
  ? `<a class="button white" href="#scan-${scan.id}">${icon('open')}Open</a>
     <button class="button danger" data-action="delete" data-id="${scan.id}">${icon('delete')}Delete</button>`
  : `<button class="button danger" data-action="clearAll">${icon('delete')}Clear all scans</button>`

export function compareBody({ photo, matches }) {
  const pair = matches.slice(0, 2)
  const [a, b] = pair.map(({ type }) => BODY_TYPES[type].compare)
  return `
    <img src="${photoUrl(photo)}" alt="The photo you scanned">
    <div class="compare-pair">
      ${pair.map(({ type, confidence }) => `
        <div>
          ${car(type, 56)}
          <p><strong>${BODY_TYPES[type].name}</strong>${confidence == null ? '' : `<span class="dots">${percent(confidence)}</span>`}</p>
        </div>`).join('')}
    </div>
    <dl>
      ${Object.keys(a).map((key) => `
        <dt class="label">${key}</dt>
        <dd><span>${a[key]}</span><span class="muted">${b[key]}</span></dd>`).join('')}
    </dl>`
}

export const typeChoices = () => Object.entries(BODY_TYPES).map(([id, { name }]) => `
  <label><input type="radio" name="type" value="${id}">${car(id, 66)}${name}</label>`).join('')
