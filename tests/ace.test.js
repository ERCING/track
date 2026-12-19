import test from 'node:test'
import assert from 'node:assert/strict'
import { formatAce, stormAce, totalAce } from '../src/lib/ace.js'
import { createPoint } from '../src/lib/storm.js'

const pt = (over) => createPoint({ lat: 20, lon: 130, time: '2024-10-01T00:00', type: 'TC', intensity: 'TS', wind: 40, ...over })

test('ACE 只计 TC、TS–C5、整点时次、风速 ≥ 35 kt', () => {
  assert.equal(stormAce({ points: [pt({ wind: 40, intensity: 'TS' })] }), 0.16)
  assert.equal(stormAce({ points: [pt({ wind: 30, intensity: 'TD' })] }), 0)
  assert.equal(stormAce({ points: [pt({ type: 'ST', wind: 60, intensity: 'TS' })] }), 0)
  assert.equal(stormAce({ points: [pt({ time: '2024-10-01T03:00', wind: 60 })] }), 0)
  assert.equal(stormAce({ points: [pt({ wind: 34, intensity: 'TS' })] }), 0)
  assert.equal(stormAce({ points: [pt({ wind: 35, intensity: 'TS' })] }), 0.1225)
  assert.equal(stormAce({ points: [pt({ intensity: 'TS', wind: 60, time: '2024-10-01T06:00' })] }), 0.36)
  assert.equal(stormAce({ points: [pt({ wind: 137, intensity: 'C5' })] }), 137 * 137 / 10000)
})

test('totalAce 与 formatAce', () => {
  const storms = [{ points: [pt({ wind: 40 })] }, { points: [pt({ wind: 50 })] }]
  assert.equal(totalAce(storms), 0.16 + 0.25)
  assert.equal(formatAce(1.23456), '1.2346')
  assert.equal(formatAce(0.5), '0.5')
  assert.equal(formatAce(NaN), '—')
})
