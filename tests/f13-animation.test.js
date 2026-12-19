import test from 'node:test'
import assert from 'node:assert/strict'

import {
  F13_DEFAULTS,
  aceAtTime,
  aceLedger,
  activeStorms,
  basinFrame,
  buildSeasonTimeline,
  calendarInfo,
  elapsedAtSeasonTime,
  fitBounds,
  flattenLon,
  frameBounds,
  mainDurationSeconds,
  normalizeDelta,
  peakSummary,
  pickSummaryStorm,
  preparedStorm,
  sampleStorm,
  seasonFrame,
  seasonTimeAt,
  seasonWindow,
  stormBounds,
  stormStatusLabel,
  totalAceAt,
  unionBounds,
} from '../src/lib/f13-animation.js'

/** 造一条 6 小时正报的路径 */
function makeStorm(id, name, points, season = '2026') {
  return { id, name, season, points: points.map((p) => ({ type: 'TC', ...p })) }
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
}

/** 2026-09-12 06:00 起，每 6 小时一个报点 */
function hourlyPoints(startIso, specs) {
  const start = Date.parse(startIso)
  return specs.map((spec, i) => ({
    time: iso(start + i * 6 * 3600000),
    lat: spec.lat,
    lon: spec.lon,
    wind: spec.wind,
    pressure: spec.pressure ?? null,
    intensity: spec.intensity ?? 'TD',
    type: spec.type ?? 'TC',
  }))
}

const B1IA = makeStorm(
  's_b1ia',
  'B1Ia',
  hourlyPoints('2026-09-12T06:00:00Z', [
    { lat: 15.0, lon: 160.0, wind: 30, intensity: 'TD' },
    { lat: 16.5, lon: 150.0, wind: 45, intensity: 'TS' },
    { lat: 18.0, lon: 140.0, wind: 60, intensity: 'TS' },
    { lat: 19.2, lon: 131.0, wind: 90, intensity: 'C2' },
    { lat: 20.0, lon: 125.0, wind: 120, intensity: 'C4' },
    { lat: 21.5, lon: 118.0, wind: 60, intensity: 'TS' },
    { lat: 24.0, lon: 112.0, wind: 50, intensity: 'TS' },
  ]),
)

const MILTON = makeStorm(
  's_milton',
  'MILTON',
  hourlyPoints('2024-10-04T18:00:00Z', [
    { lat: 22.0, lon: -94.6, wind: 35, intensity: 'TS' },
    { lat: 22.5, lon: -90.0, wind: 60, intensity: 'TS' },
    { lat: 23.4, lon: -86.0, wind: 100, intensity: 'C3' },
    { lat: 24.6, lon: -82.0, wind: 140, intensity: 'C5', pressure: 897 },
    { lat: 26.5, lon: -78.0, wind: 70, intensity: 'TS' },
  ]),
  '2024',
)

const STORMS = [B1IA, MILTON]

test('flattenLon / normalizeDelta 处理负数与跨 180° 的经度', () => {
  assert.equal(flattenLon(-94.6), 265.4)
  assert.equal(flattenLon(370), 10)
  assert.equal(normalizeDelta(190), -170)
  assert.equal(normalizeDelta(-180), 180)
})

test('stormBounds 对跨 180° 的路径取最短弧段', () => {
  const crossing = makeStorm('x', 'X', [
    { lat: 20, lon: 170, wind: 50, intensity: 'TS' },
    { lat: 21, lon: 178, wind: 50, intensity: 'TS' },
    { lat: 22, lon: -175, wind: 50, intensity: 'TS' },
    { lat: 23, lon: -168, wind: 50, intensity: 'TS' },
  ])
  const bounds = stormBounds(crossing)
  assert.equal(bounds.minLat, 20)
  assert.equal(bounds.maxLat, 23)
  const span = bounds.maxLon - bounds.minLon
  assert.ok(span > 22 - 1e-9 && span < 22 + 1e-9, `跨 180° 的弧长应约 22°，实际 ${span}`)
  assert.ok(bounds.minLon > 160 && bounds.minLon < 180)
})

test('stormBounds 对普通跨洋路径给出单调的经度区间', () => {
  // MILTON 的经度都是负值，包围盒保持负经度的等价表示（也可写成 265.4..282）
  const b = stormBounds(MILTON)
  assert.ok(b.maxLon > b.minLon, `maxLon(${b.maxLon}) 应大于 minLon(${b.minLon})`)
  const span = b.maxLon - b.minLon
  assert.ok(Math.abs(span - 16.6) < 0.01, `MILTON 经度跨度应约 16.6°，实际 ${span}`)
  assert.ok(Math.abs(flattenLon(b.minLon) - 265.4) < 0.01)
})

test('unionBounds 合并多个框，忽略不完整的数据', () => {
  const a = { minLat: 10, maxLat: 20, minLon: 120, maxLon: 170 }
  const b = { minLat: 25, maxLat: 40, minLon: 180, maxLon: 200 }
  const merged = unionBounds([a, b])
  assert.equal(merged.minLat, 10)
  assert.equal(merged.maxLat, 40)
  assert.equal(merged.minLon, 120)
  assert.equal(merged.maxLon, 200)
  assert.equal(unionBounds([]), null)
  assert.equal(unionBounds([null, { minLat: 1 }]), null)
})

test('fitBounds 让内容完整落在取景框内，并保持宽高比', () => {
  const box = { minLat: 12.8, maxLat: 62.2, minLon: 125.6, maxLon: 202.1 }
  const frame = fitBounds(box, null, 16 / 9, { pad: 1.2, minSpan: 16 })
  assert.ok(frame.lonMin <= box.minLon && frame.lonMax >= box.maxLon)
  assert.ok(frame.centerLat - frame.spanLat / 2 <= box.minLat)
  assert.ok(Math.abs(frame.spanLon / frame.spanLat - 16 / 9) < 1e-9)
})

test('fitBounds 用 refLon 把跨 180° 的范围归位到同一侧', () => {
  const box = { minLat: 10, maxLat: 40, minLon: 10, maxLon: 30 }
  // 参考经度 20 → 画面中心落在 +20 而不是全球取景
  const frame = fitBounds(box, null, 16 / 9, { pad: 1.2, minSpan: 16, refLon: 20 })
  assert.ok(Math.abs(frame.centerLon - 20) < 5, `中心应在 20 附近，实际 ${frame.centerLon}`)
  assert.ok(frame.lonMin <= 10 && frame.lonMax >= 30)
  // 跨 180° 的框 + 参考经度 200 → 中心在 200（即 -160）一侧，而不是被拆成两段
  const crossing = { minLat: 10, maxLat: 40, minLon: 170, maxLon: 230 }
  const shifted = fitBounds(crossing, null, 16 / 9, { pad: 1.2, minSpan: 16, refLon: 200 })
  assert.ok(Math.abs(shifted.centerLon - -160) < 5, `中心应在 -160 附近，实际 ${shifted.centerLon}`)
})

test('fitBounds 对空输入退回全球取景', () => {
  const frame = fitBounds(null, null, 2)
  assert.equal(frame.spanLon, 360)
  assert.equal(frame.spanLat, 180)
  assert.equal(frame.centerLon, 0)
})

test('frameBounds 把洋区框转成包围盒', () => {
  const wp = frameBounds(basinFrame('WP'))
  assert.deepEqual(wp, { minLat: 0, maxLat: 55, minLon: 100, maxLon: 190 })
  assert.equal(basinFrame('nope'), null)
})

test('seasonWindow 覆盖首尾路径所在的整年', () => {
  const season = seasonWindow(STORMS)
  assert.equal(season.startYear, 2024)
  assert.equal(season.endYear, 2026)
  assert.equal(season.startMs, Date.UTC(2024, 0, 1))
  assert.equal(season.endMs, Date.UTC(2027, 0, 1))
  assert.equal(season.days, 1096)
})

test('calendarInfo 给出月份、日期与当日进度', () => {
  const cal = calendarInfo(Date.UTC(2026, 8, 25, 6))
  assert.equal(cal.year, 2026)
  assert.equal(cal.monthName, 'September')
  assert.equal(cal.day, 25)
  assert.equal(cal.monthLength, 30)
  assert.ok(Math.abs(cal.dayFraction - 25 / 30) < 1e-9)
})

test('aceAtTime 只在 6 小时正报的 TS 及以上报点累加', () => {
  // 报点累计：06:00 TD 不计 → 12:00 0.2025 → 18:00 +0.36 → 09-13 00:00 +0.81
  // aceAtTime 取「最后一个报点的累计 + 与下一报点之间的线性摊开」：12:00 恰在第二个报点上，
  // 下一报点 18:00 的 +0.36 在它之前已经到位，所以显示 0.5625（与片尾台账口径一致）。
  assert.ok(Math.abs(aceAtTime(B1IA, Date.parse('2026-09-12T12:00:00Z')) - 0.5625) < 1e-9)
  assert.ok(Math.abs(aceAtTime(B1IA, Date.parse('2026-09-12T09:00:00Z')) - 0.10125) < 1e-9)
  assert.ok(Math.abs(aceAtTime(B1IA, Date.parse('2026-09-12T15:00:00Z')) - 0.5625) < 1e-9)
  assert.ok(Math.abs(aceAtTime(B1IA, Date.parse('2026-09-13T03:00:00Z')) - 2.8125) < 1e-9)
  assert.equal(aceAtTime(B1IA, Date.parse('2026-09-12T00:00:00Z')), 0)
  // 片尾（季末）累计等于台账口径
  const end = Date.parse('2027-01-01T00:00:00Z')
  assert.ok(Math.abs(totalAceAt(STORMS, end) - aceLedger(STORMS).total) < 1e-9)
  // 非 6 小时整点的报点不计分
  const odd = makeStorm('odd', 'ODD', [
    { time: '2026-01-01T03:00', lat: 10, lon: 130, wind: 100, intensity: 'C3' },
    { time: '2026-01-01T04:00', lat: 10, lon: 130, wind: 100, intensity: 'C3' },
  ])
  assert.equal(aceAtTime(odd, Date.parse('2026-01-02T00:00:00Z')), 0)
})

test('aceAtTime 片尾与台账口径一致', () => {
  const ledger = aceLedger(STORMS)
  const end = Date.parse('2027-01-01T00:00:00Z')
  assert.ok(Math.abs(totalAceAt(STORMS, end) - ledger.total) < 1e-9)
  assert.equal(ledger.rows.length, 2)
  assert.ok(ledger.rows[0].cumulative <= ledger.rows[1].cumulative)
  // 2024 年先结束的 MILTON 排在前面
  assert.equal(ledger.rows[0].name, 'MILTON')
})

test('preparedStorm 缓存同一对象', () => {
  assert.equal(preparedStorm(B1IA), preparedStorm(B1IA))
  assert.equal(preparedStorm(B1IA).entries.length, 7)
})

test('activeStorms 在风暴结束后按 holdHours 保留，之后清空', () => {
  const during = Date.parse('2026-09-12T20:00:00Z')
  assert.deepEqual(activeStorms(STORMS, during).map((s) => s.id), ['s_b1ia'])
  // B1Ia 最后一个报点是 09-13 18:00，holdHours=12 → 09-14 06:00 之后收场
  const held = Date.parse('2026-09-14T03:00:00Z')
  assert.deepEqual(activeStorms(STORMS, held, { holdHours: 12 }).map((s) => s.id), ['s_b1ia'])
  const expired = Date.parse('2026-09-14T09:00:00Z')
  assert.deepEqual(activeStorms(STORMS, expired, { holdHours: 12 }).map((s) => s.id), [])
})

test('sampleStorm 的头点随时间插值、强度平滑过渡', () => {
  const storm = B1IA
  const ms = Date.parse('2026-09-13T03:00:00Z') // 第四、五点之间
  const sample = sampleStorm(storm, ms)
  assert.ok(sample)
  assert.equal(sample.name, 'B1Ia')
  // 头点在 19.2 (C2) 与 20.0 (C4) 之间
  assert.ok(sample.head.lat > 19.2 && sample.head.lat < 20.0, `头点纬度 ${sample.head.lat}`)
  // 过渡中 rank 落在 3..5
  assert.ok(sample.rank > 3 && sample.rank < 5, `rank ${sample.rank}`)
  // 由于 sceneAtTime 给插值头点沿用上一报点的等级，过渡从已发生点的等级(3) 起算
  assert.equal(sample.glide.from, 'C3')
  assert.ok(['C3', 'C4', 'C5'].includes(sample.glide.to))
  assert.ok(sample.trail.length >= 2)
  // 尾迹按 tailWindowHours 窗口回溯
  const span = sample.trail[sample.trail.length - 1].t - sample.trail[0].t
  assert.ok(span <= 18 * 3600000 + 6 * 3600000)
})

test('sampleStorm 在报点之间不伪造超过 maxGapHours 的直线', () => {
  const gappy = makeStorm('g', 'Gap', [
    { time: '2026-01-01T00:00', lat: 10, lon: 130, wind: 60, intensity: 'TS' },
    { time: '2026-01-03T00:00', lat: 14, lon: 128, wind: 60, intensity: 'TS' },
  ])
  const sample = sampleStorm(gappy, Date.parse('2026-01-03T00:00:00Z'))
  assert.ok(sample.trail.includes(null), '超过 24 小时的间隔应断开')
})

test('mainDurationSeconds 按帧长取整', () => {
  const d = mainDurationSeconds(365, 4.8, 30)
  assert.equal(d, Math.ceil((365 * 4.8) * 30) / 30)
  assert.equal(mainDurationSeconds(0, 4.8, 30), 0)
})

test('buildSeasonTimeline 拼出片头 + 主轴 + 片尾', () => {
  const season = buildSeasonTimeline(STORMS, { daySeconds: 4.8, fps: 30 })
  assert.ok(season)
  assert.equal(season.duration, 1 + season.mainDuration + 3)
  assert.ok(Math.abs(season.mainDuration - 1096 * 4.8) <= 1 / 30)
  assert.equal(buildSeasonTimeline([], {}) , null)
})

test('seasonTimeAt / elapsedAtSeasonTime 互为逆运算', () => {
  const season = buildSeasonTimeline(STORMS, { daySeconds: 4.8, fps: 30 })
  const t = season.leadHold + season.mainDuration * 0.4
  const ms = seasonTimeAt(season, t)
  assert.ok(Math.abs(elapsedAtSeasonTime(season, ms) - t) < 1e-6)
  assert.equal(seasonTimeAt(season, 0), season.startMs)
  assert.equal(seasonTimeAt(season, season.duration), season.endMs)
})

test('seasonFrame 在风暴活跃期给出主气旋与 ACE', () => {
  const season = buildSeasonTimeline(STORMS, { daySeconds: 4.8, fps: 30 })
  const t = elapsedAtSeasonTime(season, Date.parse('2026-09-13T00:00:00Z'))
  const frame = seasonFrame(STORMS, season, t)
  assert.equal(frame.cal.monthName, 'September')
  assert.equal(frame.cal.day, 13)
  assert.equal(frame.samples.length, 1)
  assert.equal(frame.main.name, 'B1Ia')
  assert.ok(frame.ace > 0)
  assert.equal(frame.tail01, 0)
})

test('seasonFrame 片尾展开摘要，主气旋为空', () => {
  const season = buildSeasonTimeline(STORMS, { daySeconds: 4.8, fps: 30 })
  const frame = seasonFrame(STORMS, season, season.duration)
  assert.equal(frame.tail01, 1)
  assert.equal(frame.ledger01, 1)
  assert.equal(frame.samples.length, 0)
  assert.equal(frame.ended, true)
})

test('stormStatusLabel 与 peakSummary 组织英文文案', () => {
  const sample = sampleStorm(B1IA, Date.parse('2026-09-12T12:00:00Z'))
  assert.match(stormStatusLabel(sample), /^B1Ia · Tropical Storm · \d+ kt/)
  const summary = peakSummary(MILTON)
  assert.equal(summary.mb, 897)
  assert.match(summary.text, /^PEAK ESTIMATE: \d+mph 897mb \/ \d+kph \d+\.\d\dInHg$/)
})

test('pickSummaryStorm 取峰值等级最高的路径', () => {
  assert.equal(pickSummaryStorm(STORMS).id, 's_milton')
  assert.equal(pickSummaryStorm([]), null)
})

test('F13_DEFAULTS 的默认参数完整', () => {
  assert.equal(F13_DEFAULTS.fps, 30)
  assert.ok(F13_DEFAULTS.leadHold > 0)
  assert.ok(F13_DEFAULTS.iconRadius > 0 && F13_DEFAULTS.iconRadius < 0.3)
})
