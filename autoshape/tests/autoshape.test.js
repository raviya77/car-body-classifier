import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { parseReply } from '../js/classifier.js'
import { dayLabel, filterBodyTypes } from '../js/data.js'
import { isUncertain, searchScans } from '../js/scans.js'
import { choosingView, failedView, modelBanner, resultView } from '../js/views.js'

const now = new Date(2026, 11, 24, 12)
const scan = (over) => ({ id: 'a', createdAt: now.getTime(), matches: [{ type: 'suv', confidence: 0.74 }], isSample: false, ...over })

describe('model replies', () => {
  const types = (matches) => parseReply({ matches }).map((m) => m.type)

  it('sorts matches, most likely first', () => {
    assert.deepEqual(types([{ type: 'suv', confidence: 0.2 }, { type: 'van', confidence: 0.8 }]), ['van', 'suv'])
  })
  it('accepts a bare body type', () => {
    assert.deepEqual(parseReply({ matches: [{ type: 'coupe' }] }), [{ type: 'coupe' }])
  })
  it('accepts "pick-up" and "SUV" spellings', () => {
    assert.deepEqual(types([{ type: 'pick-up' }, { type: 'SUV' }]), ['pickup', 'suv'])
  })
  it('rejects unknown types and percentages outside 0 to 1', () => {
    assert.throws(() => types([{ type: 'truck', confidence: 1 }]), /Unknown body type/)
    assert.throws(() => types([{ type: 'constructor' }]), /Unknown body type/)
    assert.throws(() => types([{ type: 'suv', confidence: 74 }]), /0 to 1/)
    assert.throws(() => types([null]))
    assert.throws(() => types([]))
    assert.throws(() => parseReply('suv'))
    assert.throws(() => parseReply(null))
  })
})

describe('body guide', () => {
  it('filters like the design: flat-roofed types', () => {
    assert.deepEqual(filterBodyTypes({ doors: 'any', roofline: 'flat', cargo: 'any' }), ['suv', 'pickup', 'van'])
  })
  it('can match nothing', () => {
    assert.deepEqual(filterBodyTypes({ doors: '3', roofline: 'any', cargo: 'bed' }), [])
  })
})

describe('history', () => {
  const scans = [
    scan({ id: 'suv' }),
    scan({ id: 'high', matches: [{ type: 'pickup', confidence: 0.92 }], createdAt: new Date(2026, 11, 22, 9).getTime() }),
    scan({ id: 'fixed', correction: { type: 'van', note: '' }, matches: [{ type: 'suv', confidence: 0.9 }] }),
  ]
  const ids = (query, filter = 'any') => searchScans(scans, query, filter, now).map((s) => s.id)

  it('searches by corrected type, other names and date', () => {
    assert.deepEqual(ids('suv'), ['suv'])
    assert.deepEqual(ids('minivan'), ['fixed'])
    assert.deepEqual(ids('dec 22'), ['high'])
  })
  it('filters', () => {
    assert.deepEqual(ids('', 'high'), ['high'])
    assert.deepEqual(ids('', 'corrected'), ['fixed'])
  })
  it('labels days', () => {
    assert.equal(dayLabel(new Date(2026, 11, 23, 23, 59).getTime(), now), 'Yesterday')
    assert.equal(dayLabel(new Date(2025, 11, 22).getTime(), now), 'Dec 22, 2025')
  })
  it('is uncertain only for a low confidence nobody corrected', () => {
    const matches = [{ type: 'suv', confidence: 0.46 }]
    assert.equal(isUncertain(scan({ matches })), true)
    assert.equal(isUncertain(scan({ matches: [{ type: 'suv' }] })), false)
    assert.equal(isUncertain(scan({ matches, correction: { type: 'van', note: '' } })), false)
  })
})

describe('result frame', () => {
  const photo = { blob: new Blob(), width: 200, height: 100 }
  const frameHtml = (box) => resultView(scan({ photo, ...(box && { box }) }), { frame: true, zoomed: false })

  it('fits the detected vehicle instead of the whole photo', () => {
    assert.match(frameHtml({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 }), /class="aiming-frame[^"]*" style="inset: 20% 40% 40% 10%"/)
  })
  it('falls back to the default inset when there is no vehicle box', () => {
    assert.doesNotMatch(frameHtml(null), /style="inset:/)
  })
})

describe('vehicle choice', () => {
  const photo = { blob: new Blob(), width: 200, height: 100 }
  const vehicles = [
    { box: { x: 0, y: 0, width: 0.5, height: 1 } },
    { box: { x: 0.5, y: 0.2, width: 0.4, height: 0.6 } },
  ]

  it('shows a tappable area over every detected vehicle', () => {
    const html = choosingView(photo, vehicles, 1)
    assert.equal((html.match(/data-action="pickVehicle"/g) || []).length, 2)
    assert.match(html, /class="vehicle-hit active"[^>]*style="inset: 20% 10% 20% 50%"/)
  })
  it('puts the frame on the active vehicle', () => {
    const html = choosingView(photo, vehicles, 1)
    assert.match(html, /class="aiming-frame\s*" style="inset: 20% 10% 20% 50%"/)
  })
})

describe('scan another vehicle', () => {
  const photo = { blob: new Blob(), width: 200, height: 100 }
  const vehicles = [
    { box: { x: 0, y: 0, width: 0.5, height: 1 } },
    { box: { x: 0.5, y: 0.2, width: 0.4, height: 0.6 } },
  ]
  const multi = scan({ id: 'b', photo, box: vehicles[0].box, vehicles, selected: 0 })
  const stage = { frame: true, zoomed: false }

  it('lets a finished scan switch to another vehicle in the same photo', () => {
    const html = resultView(multi, stage)
    assert.equal((html.match(/data-action="rescanVehicle"/g) || []).length, 2)
    assert.match(html, /class="vehicle-hit active"[^>]*data-index="0"/)
    assert.match(html, /Tap another vehicle in the photo to scan it\./)
  })
  it('keeps single-vehicle and older scans without choices', () => {
    const html = resultView({ ...multi, vehicles: undefined, selected: undefined }, stage)
    assert.doesNotMatch(html, /rescanVehicle/)
    assert.doesNotMatch(html, /Tap another vehicle/)
  })
  it('frames the vehicle being rescanned and can be cancelled', () => {
    const rescan = { scanId: multi.id, index: 1, vehicle: vehicles[1], status: 'scanning' }
    const html = resultView(multi, stage, rescan)
    assert.match(html, /class="aiming-frame\s*" style="inset: 20% 10% 20% 50%"/)
    assert.match(html, /Scanning selected vehicle/)
    assert.match(html, /data-action="cancelRescan"/)
  })
})

describe('model loading banner', () => {
  it('says the model is downloading and scanning is locked', () => {
    const html = modelBanner('loading')
    assert.match(html, /Loading scanner/)
    assert.match(html, /Scanning unlocks when it's ready/)
    assert.match(html, /class="spinner"/)
    assert.doesNotMatch(html, /data-action="loadModel"/)
  })
  it('offers a retry when the model fails to load', () => {
    const html = modelBanner('failed')
    assert.match(html, /couldn't load/)
    assert.match(html, /data-action="loadModel"/)
  })
  it('disappears once the model is ready', () => {
    assert.equal(modelBanner('ready'), '')
  })
})

describe('failed scan messages', () => {
  const photo = { blob: new Blob(), width: 200, height: 100 }

  it('says when no vehicle was found instead of blaming the connection', () => {
    const html = failedView(photo, 'no-car')
    assert.match(html, /No car detected in this photo\./)
    assert.match(html, /Please upload a clear photo of a vehicle\./)
    assert.doesNotMatch(html, /internet connection/)
    assert.doesNotMatch(html, /data-action="retry"/)
    assert.match(html, /data-action="scanAnyway"/)
  })
  it('offers a retry for connection or scanner failures', () => {
    const html = failedView(photo, 'connection')
    assert.match(html, /internet connection/)
    assert.match(html, /data-action="retry"/)
  })
})

describe('installed app', () => {
  const root = new URL('../', import.meta.url)
  const listed = readFileSync(new URL('sw.js', root), 'utf8').match(/const FILES = \[(.*?)\]/s)[1]
    .match(/'(.*?)'/g).map((file) => file.slice(1, -1))

  it('saves every file it needs for offline use', () => {
    const needed = ['js', 'fonts', 'samples', 'app-icons'].flatMap((folder) =>
      readdirSync(new URL(folder, root)).filter((file) => !file.endsWith('.txt')).map((file) => `${folder}/${file}`))
    assert.deepEqual(needed.filter((file) => !listed.includes(file)), [])
  })
  it('only lists files that exist, because one missing file turns offline use off', () => {
    assert.deepEqual(listed.filter((file) => !existsSync(new URL(file, root))), [])
  })
})
