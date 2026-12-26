import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { parseReply } from '../js/classifier.js'
import { dayLabel, filterBodyTypes } from '../js/data.js'
import { isUncertain, searchScans } from '../js/scans.js'
import { resultView } from '../js/views.js'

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
