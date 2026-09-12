/**
 * Canvas 绘制层。
 *
 * 画布完全由等距圆柱投影计算，不依赖任何在线地图或地图库，
 * 因此同一套绘制代码既能画屏幕上的交互视图，也能按倍数放大后导出 PNG。
 *
 * 底图有两种模式：
 *   satellite —— NASA Blue Marble 卫星位图（维基台风路径图经典背景），配白色连线、报点无描边
 *   vector    —— 灰陆白海的矢量底图，配深色连线、报点带描边（白底上仍可辨）
 */

import { formatAce, stormAce, totalAce } from './ace.js'
import { INTENSITY_ORDER, intensityMeta, pointStyle } from './storm.js'
import { bboxCenterLon, bboxVisible, drawBackgroundImage, lonShift } from './basemap.js'
import { clamp } from './projection.js'

const FONT = '"Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif'

/** 矢量底图配色 */
export const MAP_STYLE = {
  ocean: '#ffffff',
  land: '#cccccc',
  coast: '#6f6f6f',
  border: '#a9a9a9',
  grid: '#dedede',
  gridLabel: '#9b9b9b',
  frame: '#8a8a8a',
  accent: '#3366cc',
}

/** 卫星底图配色：海面深色，网格与文字用半透明白 */
const SATELLITE_STYLE = {
  ocean: '#0b2545',
  grid: 'rgba(255, 255, 255, 0.28)',
  gridLabel: 'rgba(255, 255, 255, 0.88)',
  gridLabelHalo: 'rgba(0, 0, 0, 0.6)',
  border: 'rgba(255, 255, 255, 0.25)',
  frame: 'rgba(255, 255, 255, 0.5)',
  labelText: '#ffffff',
  labelHalo: 'rgba(0, 0, 0, 0.72)',
  markerOutline: null,
  line: '#ffffff',
}

/** 路径绘制风格，与底图配对 */
const VECTOR_TRACK_STYLE = {
  line: '#333333',
  markerOutline: 'rgba(0, 0, 0, 0.45)',
  labelText: '#2b2b2b',
  labelHalo: 'rgba(255, 255, 255, 0.92)',
}

function trackStyle(mode) {
  if (mode === 'satellite') {
    return {
      line: SATELLITE_STYLE.line,
      markerOutline: SATELLITE_STYLE.markerOutline,
      labelText: SATELLITE_STYLE.labelText,
      labelHalo: SATELLITE_STYLE.labelHalo,
    }
  }
  return VECTOR_TRACK_STYLE
}

const GRID_STEPS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90]

function sizeFactor(vp) {
  return vp.scale / vp.uiScale
}

function dotRadius(vp) {
  const f = sizeFactor(vp)
  return clamp(vp.uiScale * 0.34, 3.6, 9) * f
}

function trackLineWidth(vp) {
  return Math.max(1.1 * sizeFactor(vp), dotRadius(vp) * 0.44)
}

export function pickGridStep(scale) {
  for (const step of GRID_STEPS) {
    if (step * scale >= 58) return step
  }
  return GRID_STEPS[GRID_STEPS.length - 1]
}

function lonLabel(value) {
  let l = value
  while (l > 180) l -= 360
  while (l < -180) l += 360
  const a = Math.abs(l)
  if (a < 0.05) return '0°'
  if (Math.abs(a - 180) < 0.05) return '180°'
  return `${Number.isInteger(a) ? a.toFixed(0) : a.toFixed(1)}°${l > 0 ? 'E' : 'W'}`
}

function latLabel(value) {
  const a = Math.abs(value)
  if (a < 0.05) return '0°'
  return `${Number.isInteger(a) ? a.toFixed(0) : a.toFixed(1)}°${value > 0 ? 'N' : 'S'}`
}

/* ------------------------------------------------------------------ 底图 */

function drawGraticule(ctx, vp, style) {
  const f = sizeFactor(vp)
  const step = pickGridStep(vp.scale)
  const minLat = Math.max(vp.latMin, -90)
  const maxLat = Math.min(vp.latMax, 90)

  ctx.save()
  ctx.strokeStyle = style.grid
  ctx.lineWidth = 1 * f
  ctx.beginPath()
  for (let lon = Math.ceil(vp.lonMin / step) * step; lon <= vp.lonMax; lon += step) {
    const x = vp.toX(lon)
    ctx.moveTo(x, 0)
    ctx.lineTo(x, vp.height)
  }
  for (let lat = Math.ceil(minLat / step) * step; lat <= maxLat; lat += step) {
    const y = vp.toY(lat)
    ctx.moveTo(0, y)
    ctx.lineTo(vp.width, y)
  }
  ctx.stroke()
  ctx.restore()
}

/** 经纬度标注：经度贴下边、纬度贴左边（绘制在底图之上，避免被覆盖） */
function drawGraticuleLabels(ctx, vp, style) {
  const f = sizeFactor(vp)
  const step = pickGridStep(vp.scale)
  const labelEvery = step >= 5 ? 1 : 5
  const minLat = Math.max(vp.latMin, -90)
  const maxLat = Math.min(vp.latMax, 90)
  const halo = style.gridLabelHalo

  ctx.save()
  ctx.font = `${Math.round(11 * f)}px ${FONT}`
  ctx.fillStyle = style.gridLabel
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  if (halo) {
    ctx.lineWidth = 3 * f
    ctx.strokeStyle = halo
  }
  let i = 0
  for (let lon = Math.ceil(vp.lonMin / step) * step; lon <= vp.lonMax; lon += step, i++) {
    if (i % labelEvery !== 0) continue
    const text = lonLabel(lon)
    const x = vp.toX(lon)
    const y = vp.height - 3 * f
    if (halo) ctx.strokeText(text, x, y)
    ctx.fillText(text, x, y)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  i = 0
  for (let lat = Math.ceil(minLat / step) * step; lat <= maxLat; lat += step, i++) {
    if (i % labelEvery !== 0) continue
    const text = latLabel(lat)
    const x = 4 * f
    const y = vp.toY(lat) - 6 * f
    if (halo) ctx.strokeText(text, x, y)
    ctx.fillText(text, x, y)
  }
  ctx.restore()
}

function traceFlat(ctx, flat, vp, shift) {
  const n = flat.length
  for (let i = 0; i < n; i += 2) {
    const x = vp.toXRaw(flat[i] + shift)
    const y = vp.toY(flat[i + 1])
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
}

/** 单个要素在当前缩放下是否还有可见尺寸（用于剔除亚像素小岛） */
function hasVisibleSize(bbox, vp) {
  const w = (bbox[2] - bbox[0]) * vp.scale
  const h = (bbox[3] - bbox[1]) * vp.scale
  return w >= 1 || h >= 1
}

function drawVectorLand(ctx, vp, basemap) {
  const f = sizeFactor(vp)
  ctx.beginPath()
  for (const poly of basemap.polygons) {
    const shift = lonShift(bboxCenterLon(poly.bbox), vp.centerLon)
    if (!bboxVisible(poly.bbox, shift, vp)) continue
    if (!hasVisibleSize(poly.bbox, vp)) continue
    for (const ring of poly.rings) {
      traceFlat(ctx, ring, vp, shift)
      ctx.closePath()
    }
  }
  ctx.fillStyle = MAP_STYLE.land
  ctx.fill('evenodd')
  ctx.strokeStyle = MAP_STYLE.coast
  ctx.lineWidth = clamp(vp.uiScale * 0.045, 0.7, 1.5) * f
  ctx.stroke()
}

function drawBorders(ctx, vp, basemap, color) {
  const f = sizeFactor(vp)
  ctx.beginPath()
  for (const line of basemap.borders) {
    const shift = lonShift(bboxCenterLon(line.bbox), vp.centerLon)
    if (!bboxVisible(line.bbox, shift, vp)) continue
    if (!hasVisibleSize(line.bbox, vp)) continue
    traceFlat(ctx, line.flat, vp, shift)
  }
  ctx.strokeStyle = color
  ctx.lineWidth = clamp(vp.uiScale * 0.03, 0.5, 1) * f
  ctx.stroke()
}

/** 绘制海洋、经纬网、陆地和国界 */
export function drawBase(ctx, vp, basemap, { showGrid = true, mode = 'vector', backgroundImage = null } = {}) {
  const f = sizeFactor(vp)
  const satellite = mode === 'satellite'
  const style = satellite ? SATELLITE_STYLE : MAP_STYLE

  ctx.save()
  ctx.fillStyle = style.ocean
  ctx.fillRect(0, 0, vp.width, vp.height)

  if (satellite && backgroundImage) {
    const prevSmoothing = ctx.imageSmoothingEnabled
    const prevQuality = ctx.imageSmoothingQuality
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    drawBackgroundImage(ctx, vp, backgroundImage)
    ctx.imageSmoothingEnabled = prevSmoothing
    ctx.imageSmoothingQuality = prevQuality
  } else if (!satellite && basemap) {
    drawVectorLand(ctx, vp, basemap)
  }

  if (showGrid) drawGraticule(ctx, vp, style)

  if (basemap) drawBorders(ctx, vp, basemap, style.border)

  if (showGrid) drawGraticuleLabels(ctx, vp, style)

  ctx.strokeStyle = style.frame
  ctx.lineWidth = 1 * f
  ctx.strokeRect(0.5 * f, 0.5 * f, vp.width - f, vp.height - f)
  ctx.restore()
}

/* ------------------------------------------------------------------ 报点 */

export function drawMarker(ctx, x, y, r, meta, outline) {
  ctx.beginPath()
  if (meta.shape === 'square') {
    const s = r * 0.86
    ctx.rect(x - s, y - s, s * 2, s * 2)
  } else if (meta.shape === 'triangle') {
    const h = r * 1.85
    ctx.moveTo(x, y - h * 0.6)
    ctx.lineTo(x + h * 0.52, y + h * 0.36)
    ctx.lineTo(x - h * 0.52, y + h * 0.36)
    ctx.closePath()
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2)
  }
  ctx.fillStyle = meta.color
  ctx.fill()
  if (outline) {
    ctx.strokeStyle = outline
    ctx.lineWidth = Math.max(0.6, r * 0.2)
    ctx.stroke()
  }
}

/** 非正报时次（00/06/12/18Z 之外）的报点画得更小，例如登陆时刻、飞机探测 */
const OFF_SYNOPTIC_RATIO = 0.7

function isSynoptic(time) {
  const m = /T(\d{2})/.exec(String(time || ''))
  return !m || Number(m[1]) % 6 === 0
}

function drawOneTrack(ctx, vp, storm, ui, style) {
  const points = storm.points
  if (!points.length) return
  const r = dotRadius(vp)
  const f = sizeFactor(vp)

  // 连线：每段使用后一个报点的强度颜色
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = trackLineWidth(vp)
  ctx.strokeStyle = style.line
  ctx.beginPath()
  for (let i = 1; i < points.length; i++) {
    ctx.moveTo(vp.toX(points[i - 1].lon), vp.toY(points[i - 1].lat))
    ctx.lineTo(vp.toX(points[i].lon), vp.toY(points[i].lat))
  }
  ctx.stroke()
  ctx.restore()

  for (const p of points) {
    const pointRadius = isSynoptic(p.time) ? r : r * OFF_SYNOPTIC_RATIO
    drawMarker(ctx, vp.toX(p.lon), vp.toY(p.lat), pointRadius, pointStyle(p), style.markerOutline)
  }

  if (ui.hoverId) {
    const p = points.find((it) => it.id === ui.hoverId)
    if (p && p.id !== ui.selectedId) {
      ctx.beginPath()
      ctx.arc(vp.toX(p.lon), vp.toY(p.lat), r + 3.5 * f, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(51, 102, 204, 0.5)'
      ctx.lineWidth = 1.5 * f
      ctx.stroke()
    }
  }

  if (ui.selectedId) {
    const p = points.find((it) => it.id === ui.selectedId)
    if (p) {
      const x = vp.toX(p.lon)
      const y = vp.toY(p.lat)
      ctx.beginPath()
      ctx.arc(x, y, r + 3 * f, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
      ctx.lineWidth = 2.4 * f
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y, r + 4.5 * f, 0, Math.PI * 2)
      ctx.strokeStyle = MAP_STYLE.accent
      ctx.lineWidth = 2 * f
      ctx.stroke()
    }
  }
}

function drawPending(ctx, vp, ui) {
  if (!ui.pending) return
  const f = sizeFactor(vp)
  const r = dotRadius(vp)
  const x = vp.toX(ui.pending.lon)
  const y = vp.toY(ui.pending.lat)
  ctx.save()
  ctx.setLineDash([4 * f, 3 * f])
  ctx.beginPath()
  ctx.arc(x, y, r + 2 * f, 0, Math.PI * 2)
  ctx.strokeStyle = MAP_STYLE.accent
  ctx.lineWidth = 2 * f
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(x - (r + 8) * f, y)
  ctx.lineTo(x + (r + 8) * f, y)
  ctx.moveTo(x, y - (r + 8) * f)
  ctx.lineTo(x, y + (r + 8) * f)
  ctx.strokeStyle = 'rgba(51, 102, 204, 0.6)'
  ctx.lineWidth = 1 * f
  ctx.stroke()
  ctx.restore()
}

function drawHaloText(ctx, text, x, y, style, f, font) {
  ctx.font = font
  ctx.lineWidth = 3.4 * f
  ctx.strokeStyle = style.labelHalo
  ctx.strokeText(text, x, y)
  ctx.fillStyle = style.labelText
  ctx.fillText(text, x, y)
}

function drawPointLabels(ctx, vp, storms, style) {
  const f = sizeFactor(vp)
  if (f < 0.6) return
  const r = dotRadius(vp)
  const font = `${Math.round(10 * f)}px ${FONT}`
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const storm of storms) {
    storm.points.forEach((p, index) => {
      const text = `${index + 1} · ${p.time ? p.time.slice(5, 16).replace('T', ' ') + 'Z' : '未设时间'}`
      drawHaloText(ctx, text, vp.toX(p.lon) + r + 4 * f, vp.toY(p.lat), style, f, font)
    })
  }
  ctx.restore()
}

function drawTrackNames(ctx, vp, storms, style) {
  const f = sizeFactor(vp)
  if (f < 0.45) return
  const r = dotRadius(vp)
  const font = `600 ${Math.round(12 * f)}px ${FONT}`
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const storm of storms) {
    if (!storm.points.length) continue
    const anchor = storm.points[0]
    const name = storm.name || '未命名路径'
    const text = storm.season ? `${name}（${storm.season}）` : name
    drawHaloText(ctx, text, vp.toX(anchor.lon) + r + 5 * f, vp.toY(anchor.lat), style, f, font)
  }
  ctx.restore()
}

function drawTitle(ctx, vp, storms, style) {
  const f = sizeFactor(vp)
  const total = storms.reduce((sum, s) => sum + s.points.length, 0)
  const named = storms.filter((s) => s.name)
  const title = storms.length === 1 && named.length ? storms[0].name : '台风路径图'
  const sub = `${storms.length} 条路径 · 共 ${total} 个报点 · ACE 合计 ${formatAce(totalAce(storms))}`
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  drawHaloText(ctx, title, 16 * f, 14 * f, style, f, `600 ${Math.round(20 * f)}px ${FONT}`)
  ctx.save()
  ctx.globalAlpha = 0.85
  drawHaloText(ctx, sub, 16 * f, 40 * f, style, f, `${Math.round(12 * f)}px ${FONT}`)
  ctx.restore()
  ctx.restore()
}

function drawLegend(ctx, vp, storms, style) {
  const f = sizeFactor(vp)
  const all = storms.flatMap((s) => s.points)
  const used = INTENSITY_ORDER.filter((key) => all.some((p) => p.intensity === key))
  // 尚无报点时展示完整分级，保证勾选「强度图例」始终有可见效果
  const rows = used.length ? used : INTENSITY_ORDER
  const rowH = 20 * f
  const fontSize = Math.round(12 * f)
  const padX = 12 * f
  const padY = 10 * f
  const boxW = 132 * f
  const boxH = rows.length * rowH + padY * 2 + 16 * f
  const x = vp.width - boxW - 14 * f
  const y = 14 * f

  ctx.save()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.strokeStyle = '#b8b8b8'
  ctx.lineWidth = 1 * f
  ctx.beginPath()
  ctx.rect(x, y, boxW, boxH)
  ctx.fill()
  ctx.stroke()

  ctx.font = `600 ${fontSize}px ${FONT}`
  ctx.fillStyle = '#333333'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('强度图例', x + padX, y + padY + 8 * f)

  const r = clamp(vp.uiScale * 0.34, 3.6, 9) * f * 0.85
  ctx.font = `${fontSize}px ${FONT}`
  rows.forEach((key, index) => {
    const meta = intensityMeta(key)
    const cy = y + padY + 16 * f + rowH * (index + 0.5)
    drawMarker(ctx, x + padX + r, cy, r, { shape: 'circle', color: meta.color }, 'rgba(0, 0, 0, 0.4)')
    ctx.fillStyle = '#333333'
    ctx.fillText(`${meta.name} ${meta.short}`, x + padX + r * 2 + 8 * f, cy)
  })
  ctx.restore()
}

/** 文本超宽时截断并加省略号 */
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text
  let result = text
  while (result && ctx.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1)
  return result ? `${result}…` : ''
}

/** ACE 统计框：逐条路径的 ACE 与合计，绘制在左下角 */
function drawAceBox(ctx, vp, storms) {
  const f = sizeFactor(vp)
  if (!storms.length) return
  const entries = storms.map((storm) => ({ name: storm.name || '未命名路径', ace: stormAce(storm) }))
  const total = entries.reduce((sum, item) => sum + item.ace, 0)
  if (total <= 0) return

  const fontSize = Math.round(12 * f)
  const rowH = 18 * f
  const padX = 12 * f
  const padY = 10 * f
  const headH = 16 * f

  ctx.save()
  ctx.font = `${fontSize}px ${FONT}`
  let nameW = 0
  for (const item of entries) nameW = Math.max(nameW, ctx.measureText(item.name).width)
  const boxW = Math.min(nameW + padX * 2 + 64 * f, vp.width * 0.45)
  const boxH = padY * 2 + headH + (entries.length + 1) * rowH
  const x = 14 * f
  const y = Math.max(vp.height - boxH - 14 * f, 14 * f)

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.strokeStyle = '#b8b8b8'
  ctx.lineWidth = 1 * f
  ctx.beginPath()
  ctx.rect(x, y, boxW, boxH)
  ctx.fill()
  ctx.stroke()

  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#333333'
  ctx.font = `600 ${fontSize}px ${FONT}`
  ctx.textAlign = 'left'
  ctx.fillText('ACE 统计（10⁴ kt²）', x + padX, y + padY + headH / 2)

  ctx.font = `${fontSize}px ${FONT}`
  const maxNameW = boxW - padX * 2 - 58 * f
  entries.forEach((item, index) => {
    const cy = y + padY + headH + rowH * (index + 0.5)
    ctx.textAlign = 'left'
    ctx.fillStyle = '#333333'
    ctx.fillText(fitText(ctx, item.name, maxNameW), x + padX, cy)
    ctx.textAlign = 'right'
    ctx.fillStyle = MAP_STYLE.accent
    ctx.fillText(formatAce(item.ace), x + boxW - padX, cy)
  })

  const lineY = y + padY + headH + rowH * entries.length
  ctx.strokeStyle = '#d5d5d5'
  ctx.beginPath()
  ctx.moveTo(x + padX, lineY)
  ctx.lineTo(x + boxW - padX, lineY)
  ctx.stroke()

  ctx.font = `600 ${fontSize}px ${FONT}`
  ctx.textAlign = 'left'
  ctx.fillStyle = '#333333'
  ctx.fillText('合计', x + padX, lineY + rowH / 2)
  ctx.textAlign = 'right'
  ctx.fillStyle = MAP_STYLE.accent
  ctx.fillText(formatAce(total), x + boxW - padX, lineY + rowH / 2)
  ctx.restore()
}

export function drawOverlay(ctx, vp, storms, ui, style) {
  for (const storm of storms) drawOneTrack(ctx, vp, storm, ui, style)
  drawPending(ctx, vp, ui)
  if (ui.showTrackNames) drawTrackNames(ctx, vp, storms, style)
  if (ui.showLabels) drawPointLabels(ctx, vp, storms, style)
  if (ui.showTitle) drawTitle(ctx, vp, storms, style)
  if (ui.showLegend) drawLegend(ctx, vp, storms, style)
  if (ui.showAce) drawAceBox(ctx, vp, storms)
}

/** 完整渲染一帧；baseCanvas 为已缓存的底图，可避免重复绘制底图 */
export function renderScene(ctx, { vp, basemap, storms, ui, baseCanvas, mode = 'vector', backgroundImage = null }) {
  const style = trackStyle(mode)
  ctx.save()
  ctx.fillStyle = mode === 'satellite' ? SATELLITE_STYLE.ocean : MAP_STYLE.ocean
  ctx.fillRect(0, 0, vp.width, vp.height)
  if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, vp.width, vp.height)
  else drawBase(ctx, vp, basemap, { showGrid: ui.showGrid !== false, mode, backgroundImage })
  drawOverlay(ctx, vp, storms, ui, style)
  ctx.restore()
}

/** 命中测试：在所有路径中返回距离 (x, y) 最近的报点 */
export function hitTestPoint(storms, vp, x, y, tolerance) {
  const r = dotRadius(vp) + (tolerance || 4)
  let best = null
  let bestDist = Infinity
  for (const storm of storms) {
    for (const p of storm.points) {
      const dist = Math.hypot(vp.toX(p.lon) - x, vp.toY(p.lat) - y)
      if (dist <= r && dist < bestDist) {
        best = p
        bestDist = dist
      }
    }
  }
  return best
}
