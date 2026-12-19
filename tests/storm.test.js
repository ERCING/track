import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createPoint,
  intensityFromWind,
  snapWind,
  windForIntensity,
  windRangeLabel,
} from '../src/lib/storm.js'

test('intensityFromWind 的等级边界', () => {
  const cases = [
    [-1, null],
    [0, 'TD'],
    [33, 'TD'],
    [34, 'TS'],
    [63, 'TS'],
    [64, 'C1'],
    [82, 'C1'],
    [83, 'C2'],
    [95, 'C2'],
    [96, 'C3'],
    [112, 'C3'],
    [113, 'C4'],
    [136, 'C4'],
    [137, 'C5'],
    [200, 'C5'],
  ]
  for (const [wind, expected] of cases) {
    assert.equal(intensityFromWind(wind), expected, `wind=${wind}`)
  }
})

test('风速缺失时强度应为未知，而不是被 Number(null) 当成 0 kt', () => {
  assert.equal(intensityFromWind(null), null)
  assert.equal(intensityFromWind(''), null)
  assert.equal(intensityFromWind(undefined), null)
  assert.equal(intensityFromWind('abc'), null)
})

test('snapWind 吸附到 5 kt 档位', () => {
  assert.equal(snapWind(103), 105)
  assert.equal(snapWind(102), 100)
  assert.equal(snapWind(0), 0)
  assert.equal(snapWind('47'), 45)
})

test('代表性风速与区间文案', () => {
  assert.equal(windForIntensity('C5'), 150)
  assert.equal(windForIntensity('UN'), null)
  assert.equal(windRangeLabel('C1'), '64 – 82 kt')
  assert.equal(windRangeLabel('C5'), '≥ 137 kt')
  assert.equal(windRangeLabel('UN'), null)
})

test('createPoint 把空气压/风速归一为 null', () => {
  const point = createPoint({ lat: 21, lon: -94.6, time: '2024-10-04T18:00', pressure: '', wind: null })
  assert.equal(point.pressure, null)
  assert.equal(point.wind, null)
  assert.equal(point.type, 'TC')
  assert.equal(point.intensity, 'TD')
})
