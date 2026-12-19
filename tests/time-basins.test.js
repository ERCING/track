import test from 'node:test'
import assert from 'node:assert/strict'
import { addHours, formatTimeFull, latestSynopticTime, splitTime } from '../src/lib/time.js'
import { basinOf, clipStormsToBasin, countByBasin } from '../src/lib/basins.js'

test('时间工具按 UTC 运算', () => {
  assert.equal(addHours('2024-12-31T18:00', 12), '2025-01-01T06:00')
  assert.equal(addHours('2024-02-28T18:00', 12), '2024-02-29T06:00')
  assert.equal(addHours('bad', 6), 'bad')
  assert.deepEqual(splitTime('2024-10-04T18:00'), { date: '2024-10-04', hour: 18 })
  assert.equal(formatTimeFull('2024-10-04T18:00'), '2024-10-04 18:00 UTC')
  assert.match(latestSynopticTime(), /^\d{4}-\d{2}-\d{2}T(00|06|12|18):00$/)
})

test('basinOf 主要分区', () => {
  assert.equal(basinOf(21, 130), 'WP')
  assert.equal(basinOf(15, 80), 'NI')
  assert.equal(basinOf(21, -94.6), 'AL')
  assert.equal(basinOf(15, -130), 'NEP')
  assert.equal(basinOf(-15, 50), 'SI')
  assert.equal(basinOf(-15, 170), 'SWP')
  assert.equal(basinOf(-15, 120), 'AU')
  assert.equal(basinOf(-40, -100), 'SEP')
  assert.equal(basinOf(-20, -20), 'SA')
})

test('按洋区裁剪只保留该洋区报点', () => {
  const storm = {
    id: 's1',
    points: [
      { id: 'p1', lat: 21, lon: 130 },
      { id: 'p2', lat: 21, lon: -94.6 },
    ],
  }
  const clipped = clipStormsToBasin([storm], 'WP')
  assert.equal(clipped.length, 1)
  assert.deepEqual(clipped[0].points.map((p) => p.id), ['p1'])
  assert.equal(clipStormsToBasin([storm], 'ALL').length, 1)
  const counts = countByBasin([storm])
  assert.equal(counts.WP, 1)
  assert.equal(counts.AL, 1)
  assert.equal(counts.NI, 0)
})
