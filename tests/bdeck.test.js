import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { formatBdeck, parseBdeck } from '../src/lib/bdeck.js'

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const fields = (line) => line.split(',')

test('解析示例 HAIKUI', () => {
  const r = parseBdeck(read('samples/2026-WP-13-HAIKUI.bst'))
  assert.equal(r.storms.length, 1)
  assert.equal(r.skipped, 0)
  assert.equal(r.duplicates, 0)
  const [storm] = r.storms
  assert.equal(storm.name, 'HAIKUI')
  assert.equal(storm.basin, 'WP')
  assert.equal(storm.number, '13')
  assert.equal(storm.points.length, 30)
  const p = storm.points[0]
  assert.equal(p.time, '2026-09-01T00:00')
  assert.equal(p.lat, 12.9)
  assert.equal(p.lon, 151.6)
  assert.equal(p.wind, 25)
  assert.equal(p.pressure, 1004)
  assert.equal(p.type, 'TC')
  assert.equal(p.intensity, 'TD')
})

test('解析 MILTON：短行与完整行同时次去重，结果 33 个点', () => {
  const r = parseBdeck(read('al142024.txt'))
  assert.equal(r.storms.length, 1)
  assert.equal(r.storms[0].name, 'MILTON')
  assert.equal(r.storms[0].points.length, 33)
  assert.equal(r.duplicates, 41)
  assert.equal(r.skipped, 0)
})

test('同时次数值冲突要被记录，而不是无声丢弃', () => {
  const r = parseBdeck(read('al142024.txt'))
  assert.equal(r.conflicts.length, 1)
  assert.equal(r.conflicts[0].time, '2024-10-10T00:00')
  assert.equal(r.conflicts[0].kept.wind, 105)
  assert.equal(r.conflicts[0].dropped.wind, 100)
  // 仍然保留先出现的一行
  const p = r.storms[0].points.find((x) => x.time === '2024-10-10T00:00')
  assert.equal(p.wind, 105)
  assert.equal(p.pressure, 956)
})

test('只接受 BEST 技术列的行', () => {
  const best = 'WP, 13, 2026090100,   , BEST,   0,  129N, 1516E,  25, 1004, TD,   0,    ,    0,    0,    0,    0,    0,    0,   0,   0,   0,   L,   0,    ,   0,   0,    HAIKUI, X, '
  const carq = 'WP, 13, 2026090100,   , CARQ,   0,  135N, 1500E,  90,  950, TY,   0,    ,    0,    0,    0,    0,    0,    0,   0,   0,   0,   L,   0,    ,   0,   0,    HAIKUI, X, '
  const r = parseBdeck([carq, best].join('\n'))
  assert.equal(r.storms[0].points.length, 1)
  assert.equal(r.storms[0].points[0].wind, 25)
  assert.equal(r.nonBest, 1)
  assert.equal(r.duplicates, 0)
})

test('缺少风速时强度为 UN，而不是 TD', () => {
  const line = 'WP, 13, 2026090100,   , BEST,   0,  129N, 1516E,    , 1004, TD,   0,    ,    0,    0,    0,    0,    0,    0,   0,   0,   0,   L,   0,    ,   0,   0,    HAIKUI, X, '
  const r = parseBdeck(line)
  assert.equal(r.storms[0].points[0].wind, null)
  assert.equal(r.storms[0].points[0].intensity, 'UN')
})

test('格式与解析往返一致', () => {
  const raw = read('samples/2026-WP-18-MULAN.bst')
  const first = parseBdeck(raw)
  const out = formatBdeck(first.storms)
  assert.equal(out.skipped, 0)
  const lines = out.text.split(/\r?\n/).filter(Boolean)
  assert.equal(lines.length, 66)
  for (const line of lines) assert.equal(fields(line).length, 30)
  const second = parseBdeck(out.text)
  assert.deepEqual(
    second.storms[0].points.map((p) => [p.time, p.lat, p.lon, p.type, p.intensity, p.pressure, p.wind]),
    first.storms[0].points.map((p) => [p.time, p.lat, p.lon, p.type, p.intensity, p.pressure, p.wind]),
  )
})

test('导出状态码按性质/强度/洋区决定', () => {
  const mk = (over) => ({ id: 's', name: 'T', basin: 'WP', number: '1', points: [{ id: 'p', lat: 20, lon: 130, time: '2024-10-01T00:00', type: 'TC', intensity: 'C1', pressure: 970, wind: 70, ...over }] })
  const status = (over, basin) => {
    const s = mk(over)
    s.basin = basin || s.basin
    return fields(formatBdeck([s]).text.trim())[10].trim()
  }
  assert.equal(status({}), 'TY')
  assert.equal(status({}, 'AL'), 'HU')
  assert.equal(status({ intensity: 'C5', wind: 140 }), 'ST')
  assert.equal(status({ type: 'ST', intensity: 'TS', wind: 50 }), 'SS')
  assert.equal(status({ type: 'ST', intensity: 'TD', wind: 30 }), 'SD')
  assert.equal(status({ intensity: 'TS', wind: 50 }), 'TS')
  assert.equal(status({ type: 'EX' }), 'EX')
  assert.equal(status({ type: 'LO', intensity: 'TD', wind: 20 }), 'LO')
})

test('导出跳过无法识别时间的报点', () => {
  const s = { id: 's', name: 'T', basin: 'WP', number: '1', points: [
    { id: 'a', lat: 20, lon: 130, time: '', type: 'TC', intensity: 'TD', pressure: null, wind: null },
    { id: 'b', lat: 21, lon: 131, time: '2024-10-01T00:00', type: 'TC', intensity: 'TD', pressure: 1000, wind: 25 },
  ] }
  const out = formatBdeck([s])
  assert.equal(out.skipped, 1)
  assert.equal(out.text.trim().split(/\r?\n/).length, 1)
})
