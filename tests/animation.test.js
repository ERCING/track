import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ANIMATION_DEFAULTS,
  buildTimeline,
  durationSeconds,
  formatTimeMs,
  isFinished,
  parseTimeMs,
  progressPercent,
  sceneAtElapsed,
  sceneAtTime,
  stormAtTime,
  timeAtElapsed,
} from '../src/lib/animation.js'

const makeStorm = (id, points) => ({ id, name: id, points })

const P = (time, lat, lon, extra = {}) => ({
  id: `${time}-${lat}-${lon}`,
  time,
  lat,
  lon,
  type: 'TC',
  intensity: 'TS',
  pressure: 990,
  wind: 45,
  note: '',
  ...extra,
})

const storm = makeStorm('a', [
  P('2026-09-01T00:00', 10, 130, { intensity: 'TS', wind: 45, pressure: 1000 }),
  P('2026-09-01T12:00', 16, 136, { intensity: 'C1', wind: 70, pressure: 980 }),
  P('2026-09-02T00:00', 20, 140, { intensity: 'C2', wind: 90, pressure: 960 }),
])

test('parseTimeMs 按 UTC 解析、formatTimeMs 往返一致', () => {
  const ms = parseTimeMs('2026-09-01T06:00')
  assert.equal(ms, Date.UTC(2026, 8, 1, 6, 0))
  assert.equal(formatTimeMs(ms), '2026-09-01 06:00')
  assert.equal(parseTimeMs('2026-09-01'), Date.UTC(2026, 8, 1))
  assert.equal(parseTimeMs('not a time'), null)
  assert.equal(parseTimeMs(null), null)
})

test('buildTimeline 取所有路径报点的最早 / 最晚时间', () => {
  const other = makeStorm('b', [P('2026-08-31T18:00', 5, 125), P('2026-09-01T18:00', 8, 128)])
  const tl = buildTimeline([storm, other])
  assert.equal(tl.start, Date.UTC(2026, 7, 31, 18))
  assert.equal(tl.end, Date.UTC(2026, 8, 2, 0))
  assert.equal(tl.spanHours, 30)
  assert.equal(buildTimeline([]), null)
  assert.equal(buildTimeline([makeStorm('c', [])]), null)
  // 只有一个时刻变不成动画
  assert.equal(buildTimeline([makeStorm('d', [P('2026-09-01T00:00', 1, 1)])]), null)
})

test('stormAtTime：没开始返回 null，结束后返回完整路径', () => {
  const t0 = Date.UTC(2026, 8, 1, 0)
  assert.equal(stormAtTime(storm, t0 - 1), null)
  const done = stormAtTime(storm, Date.UTC(2026, 8, 2, 6))
  assert.equal(done.points.length, 3)
  assert.deepEqual(done.points.map((p) => p.time), storm.points.map((p) => p.time))
  assert.equal(done.points.some((p) => p.animHead), false)
})

test('stormAtTime：两根报点之间线性插值头点，强度沿用前一个报点', () => {
  const mid = Date.UTC(2026, 8, 1, 6)
  const sampled = stormAtTime(storm, mid)
  assert.equal(sampled.points.length, 2)
  const head = sampled.points[1]
  assert.equal(head.animHead, true)
  assert.equal(head.lon, 133)
  assert.equal(head.lat, 13)
  assert.equal(head.wind, 57.5)
  assert.equal(head.pressure, 990)
  assert.equal(head.intensity, 'TS')
  assert.equal(head.type, 'TC')
  assert.equal(head.id, `${storm.points[0].id}::head`)
  // 原始数组不被改动
  assert.equal(storm.points.length, 3)
})

test('stormAtTime：正好落在报点时刻时不重复画头点', () => {
  const atSecond = stormAtTime(storm, Date.UTC(2026, 8, 1, 12))
  assert.equal(atSecond.points.length, 2)
  assert.equal(atSecond.points.some((p) => p.animHead), false)
  assert.equal(atSecond.points[1].intensity, 'C1')
})

test('stormAtTime：跨 180° 经线走较短一侧', () => {
  const s = makeStorm('w', [
    P('2026-09-01T00:00', 15, 179, { type: 'TC' }),
    P('2026-09-01T06:00', 15, -179, { type: 'TC' }),
  ])
  const mid = stormAtTime(s, Date.UTC(2026, 8, 1, 3))
  // 179 → 180（而不是绕地球另一边绕 358°）
  assert.equal(mid.points[1].lon, 180)
  const quarter = stormAtTime(s, Date.UTC(2026, 8, 1, 1, 30)).points[1]
  assert.equal(quarter.lon, 179.5)
})

test('stormAtTime：缺测的风速 / 气压不编造', () => {
  const s = makeStorm('m', [
    P('2026-09-01T00:00', 10, 130, { wind: null, pressure: null }),
    P('2026-09-01T06:00', 12, 132, { wind: 60, pressure: 990 }),
  ])
  const head = stormAtTime(s, Date.UTC(2026, 8, 1, 3)).points[1]
  assert.equal(head.wind, null)
  assert.equal(head.pressure, null)
})

test('sceneAtTime：还没开始的路径不出现，已经开始的部分出现', () => {
  const other = makeStorm('b', [P('2026-09-01T18:00', 5, 125), P('2026-09-02T00:00', 8, 128)])
  const morning = sceneAtTime([storm, other], Date.UTC(2026, 8, 1, 6))
  assert.deepEqual(morning.map((s) => s.id), ['a'])
  const evening = sceneAtTime([storm, other], Date.UTC(2026, 8, 1, 18))
  assert.deepEqual(evening.map((s) => s.id), ['a', 'b'])
  assert.equal(evening[1].points.length, 1)
  assert.deepEqual(sceneAtTime([storm], Date.UTC(2026, 7, 1)), [])
})

test('durationSeconds / timeAtElapsed：首尾停留与夹紧', () => {
  const tl = buildTimeline([storm]) // 24 小时
  const hps = 6
  assert.equal(tl.spanHours, 24)
  const d = durationSeconds(tl, hps, { leadHold: 0.5, tailHold: 2 })
  assert.equal(d, 0.5 + 24 / 6 + 2)
  assert.equal(timeAtElapsed(tl, 0, hps, { leadHold: 0.5, tailHold: 2 }), tl.start)
  assert.equal(timeAtElapsed(tl, 0.5, hps, { leadHold: 0.5, tailHold: 2 }), tl.start)
  assert.equal(timeAtElapsed(tl, 0.5 + 2, hps, { leadHold: 0.5, tailHold: 2 }), tl.start + 12 * 3600000)
  // 播过头也夹在 end
  assert.equal(timeAtElapsed(tl, 999, hps, { leadHold: 0.5, tailHold: 2 }), tl.end)
  assert.equal(isFinished(tl, d - 0.01, hps, { leadHold: 0.5, tailHold: 2 }), false)
  assert.equal(isFinished(tl, d, hps, { leadHold: 0.5, tailHold: 2 }), true)
  // 默认参数
  assert.ok(durationSeconds(tl) > 0)
  assert.equal(timeAtElapsed(null, 1), null)
})

test('sceneAtElapsed 与 progressPercent', () => {
  const tl = buildTimeline([storm])
  // 默认 params：leadHold=0.6 → 第 0.6 秒在起点；再过 1 秒 = 6 小时
  const s = sceneAtElapsed([storm], tl, ANIMATION_DEFAULTS.leadHold + 1)
  assert.equal(s.length, 1)
  assert.equal(s[0].points.length, 2)
  assert.equal(s[0].points[1].lat, 13)
  assert.equal(s[0].points[1].lon, 133)
  assert.equal(progressPercent(tl, tl.start), 0)
  assert.equal(progressPercent(tl, (tl.start + tl.end) / 2), 50)
  assert.equal(progressPercent(tl, tl.end), 100)
  assert.equal(progressPercent(tl, tl.end + 1), 100)
  assert.equal(sceneAtElapsed([storm], null, 3).length, 0)
})
