import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clamp,
  constrainView,
  createViewport,
  minScaleFor,
  normalizeLon,
  wrapLon,
} from '../src/lib/projection.js'

test('wrapLon 把经度折到参考经度附近', () => {
  assert.equal(wrapLon(190, 0), -170)
  assert.equal(wrapLon(-190, 0), 170)
  assert.equal(wrapLon(0, 170), 0)
  assert.equal(wrapLon(350, 170), -10)
})

test('normalizeLon 归一化到 [-180, 180)', () => {
  assert.equal(normalizeLon(180), -180)
  assert.equal(normalizeLon(-180), -180)
  assert.equal(normalizeLon(540), -180)
})

test('constrainView 限制缩放与纬度范围', () => {
  const min = minScaleFor(1000, 700)
  assert.equal(min, Math.max(1000 / 360, 700 / 180, 0.5))
  const v = constrainView({ centerLon: 370, centerLat: 89, scale: 0.01 }, 1000, 700)
  assert.equal(v.scale, min)
  assert.ok(Math.abs(v.centerLon) <= 180)
  assert.ok(v.centerLat <= 90 - 700 / min / 2 + 1e-9)
})

test('视口投影与反投影互为逆运算', () => {
  const vp = createViewport({ width: 1000, height: 700, centerLon: 135, centerLat: 20, scale: 30 })
  for (const [lon, lat] of [[135, 20], [100, -10], [179.5, 45], [-179.5, 0]]) {
    const x = vp.toX(lon)
    const y = vp.toY(lat)
    assert.ok(Math.abs(wrapLon(vp.fromX(x), lon) - lon) < 1e-9, `lon ${lon}`)
    assert.ok(Math.abs(vp.fromY(y) - lat) < 1e-9, `lat ${lat}`)
  }
  // 跨日界线：179.5E 与 179.5W 应分居中心两侧
  assert.ok(vp.toX(-179.5) > vp.toX(179.5))
})

test('导出用的 uiScale 不影响投影，只影响视觉尺寸', () => {
  const a = createViewport({ width: 1000, height: 700, centerLon: 0, centerLat: 0, scale: 20 })
  const b = createViewport({ width: 4000, height: 2800, centerLon: 0, centerLat: 0, scale: 80, uiScale: 20 })
  // 导出画布是屏幕的 4 倍，同一经纬度的相对位置应一致
  assert.equal(a.toX(10) / a.width, b.toX(10) / b.width)
  assert.equal(a.toY(-10) / a.height, b.toY(-10) / b.height)
  assert.equal(b.uiScale, 20)
  assert.equal(clamp(5, 0, 3), 3)
})
