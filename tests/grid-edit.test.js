import test from 'node:test'
import assert from 'node:assert/strict'
import { createPoint } from '../src/lib/storm.js'
import { GRID_COLS, applyRow, countChanged, draftRow, pickSelect, settleCell } from '../src/lib/gridEdit.js'

const base = () =>
  createPoint({ lat: 18.2, lon: 135.5, time: '2026-07-11T00:00', type: 'TC', intensity: 'C3', pressure: 950, wind: 105, note: '样本' })

test('草稿行把空值显示为空串，其余转字符串', () => {
  const p = createPoint({ lat: 18.2, lon: 135.5, time: '2026-07-11T00:00', intensity: 'UN', wind: null, pressure: null })
  const row = draftRow(p)
  assert.equal(row.wind, '')
  assert.equal(row.pressure, '')
  assert.equal(row.lat, '18.2')
  assert.equal(row.intensity, 'UN')
  assert.equal(GRID_COLS.length, 8)
})

test('强度列：选具体等级会填入代表风速；选 UN 清空风速', () => {
  let row = draftRow(base())
  row = pickSelect(row, 'intensity', 'C5')
  assert.equal(row.intensity, 'C5')
  assert.equal(row.wind, '150')
  row = pickSelect(row, 'intensity', 'UN')
  assert.equal(row.intensity, 'UN')
  assert.equal(row.wind, '')
})

test('强度列生效：选 C1 后应用，报点强度与风速都变了', () => {
  const point = base()
  let row = draftRow(point)
  row = pickSelect(row, 'intensity', 'C1')
  const next = applyRow(point, row)
  assert.equal(next.intensity, 'C1')
  assert.equal(next.wind, 75)
})

test('风速留空：应用后风速为 null，保留所选强度', () => {
  const point = base()
  let row = draftRow(point)
  row = { ...row, wind: '', intensity: 'TS' }
  const next = applyRow(point, row)
  assert.equal(next.wind, null)
  assert.equal(next.intensity, 'TS')
})

test('风速非空时以风速为准，应用时吸附 5 kt 档位并反推强度', () => {
  const point = base()
  const next = applyRow(point, { ...draftRow(point), wind: '70', intensity: 'C5' })
  assert.equal(next.wind, 70)
  assert.equal(next.intensity, 'C1')
  const snapped = applyRow(point, { ...draftRow(point), wind: '103' })
  assert.equal(snapped.wind, 105)
  assert.equal(snapped.intensity, 'C3')
})

test('失焦规整：风速 103 吸附为 105 并联动强度；清空风速不再回退', () => {
  const point = base()
  const row = { ...draftRow(point), wind: '103' }
  const settled = settleCell(row, point, 'wind')
  assert.equal(settled.wind, '105')
  assert.equal(settled.intensity, 'C3')

  const cleared = settleCell({ ...draftRow(point), wind: '', intensity: 'TS' }, point, 'wind')
  assert.equal(cleared.wind, '')
  assert.equal(cleared.intensity, 'TS')
})

test('失焦规整：无法解析的文本退回原值；越界夹紧', () => {
  const point = base()
  assert.equal(settleCell({ ...draftRow(point), wind: 'abc' }, point, 'wind').wind, '105')
  assert.equal(settleCell({ ...draftRow(point), pressure: 'abc' }, point, 'pressure').pressure, '950')
  assert.equal(settleCell({ ...draftRow(point), pressure: '700' }, point, 'pressure').pressure, '800')
  assert.equal(settleCell({ ...draftRow(point), wind: '999' }, point, 'wind').wind, '400')
  assert.equal(settleCell({ ...draftRow(point), lat: '95' }, point, 'lat').lat, '90')
})

test('失焦规整：气压可清空；纬度、时间不可清空', () => {
  const point = base()
  assert.equal(settleCell({ ...draftRow(point), pressure: '' }, point, 'pressure').pressure, '')
  assert.equal(settleCell({ ...draftRow(point), lat: '' }, point, 'lat').lat, '18.2')
  assert.equal(settleCell({ ...draftRow(point), time: '2026-07-11' }, point, 'time').time, '2026-07-11T00:00')
})

test('应用草稿：气压可清空为 null，备注/性质/坐标/时间正常写入', () => {
  const point = base()
  const next = applyRow(point, { ...draftRow(point), pressure: '', note: '改过', type: 'EX', lat: '20.5', lon: '130' })
  assert.equal(next.pressure, null)
  assert.equal(next.note, '改过')
  assert.equal(next.type, 'EX')
  assert.equal(next.lat, 20.5)
  assert.equal(next.lon, 130)
  assert.equal(next.id, point.id)
})

test('countChanged 统计有改动的报点数', () => {
  const a = base()
  const b = base()
  const rows = [draftRow(a), { ...draftRow(b), pressure: '940' }]
  assert.equal(countChanged(rows, [a, b]), 1)
  assert.equal(countChanged([draftRow(a), draftRow(b)], [a, b]), 0)
})
