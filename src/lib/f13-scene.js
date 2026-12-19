/**
 * F13 风格成片的绘制层：把 f13-animation.js 算出的「一帧状态」画到 Canvas 上。
 *
 * 画面构成（与参考片一致）：
 *   深蓝紫海洋 + 橄榄绿陆地 + 淡网格的地图（四周暗角、顶部压暗）
 *   左上：SAFFIR-SIMPSON HURRICANE CATEGORY (1-5) / FORCE THIRTEEN ANALYSIS
 *   左下：日期环 —— 月份小字沿环旋转、大号日期、年份、本日进度弧
 *   右上：每场活跃气旋的状态条（名称 · 等级 · 风速 · 气压），按强度从上往下排
 *   右下：ACE 进度条 —— 黄色描边的细轨 + 青色填充块 + 右端累计数
 *   片尾：紫色横条 PEAK ESTIMATE + 当季气旋 ACE 台账
 *
 * 地图沿用 draw.js 的投影约定（等距圆柱，vp.toX / vp.toY），但不画报点与连线；
 * 气旋图标沿用 storm-icons.js 的三层 SVG（主体 / 弧线 / 字母），逐帧旋转叠加。
 *
 * 依赖 DOM 的只有 Canvas 2D 与 Image；图标在浏览器里用 `await ensureIcons()` 一次加载。
 */

import { bboxCenterLon, bboxVisible, drawBackgroundImage, lonShift } from './basemap.js'
import { createViewport } from './projection.js'
import {
  F13_FPS_OPTIONS,
  levelOf,
  peakSummary,
  pickSummaryStorm,
  aceLedger,
  stormStatusLabel,
} from './f13-animation.js'
import {
  ICON_MIN,
  ICON_ROTATION,
  ICON_VIEW,
  glyphMarkup,
  ringsMarkup,
  stormMarkup,
} from './storm-icons.js'

const FONT = "'Arial Narrow', 'Segoe UI', Arial, 'Microsoft YaHei', sans-serif"
const FONT_BLACK = "'Arial Black', 'Segoe UI Black', Arial, 'Microsoft YaHei', sans-serif"

/** F13 成片的配色 */
export const F13_STYLE = {
  ocean: '#0b1133',
  oceanDeep: '#060a22',
  land: '#2f4a35',
  coast: 'rgba(168, 210, 180, 0.55)',
  border: 'rgba(200, 220, 205, 0.20)',
  grid: 'rgba(150, 180, 255, 0.10)',
  text: '#ffffff',
  subText: 'rgba(255, 255, 255, 0.86)',
  accent: '#ffd400',
  barFill: '#3fd6ef',
  barTrack: 'rgba(255, 255, 255, 0.12)',
  ringTrack: 'rgba(255, 255, 255, 0.16)',
  ribbonTop: 'rgba(107, 43, 216, 0.94)',
  ribbonBottom: 'rgba(40, 10, 90, 0.94)',
  ribbonEdge: 'rgba(255, 255, 255, 0.28)',
  panel: 'rgba(6, 10, 30, 0.52)',
}

const GRID_STEPS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90]

/* ------------------------------------------------------------------ 基础工具 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const rad = (deg) => (deg * Math.PI) / 180

function hexAlpha(hex, alpha) {
  const value = String(hex || '#ffffff').replace('#', '')
  const r = parseInt(value.slice(0, 2), 16) || 255
  const g = parseInt(value.slice(2, 4), 16) || 255
  const b = parseInt(value.slice(4, 6), 16) || 255
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`
}

function setFont(ctx, px, weight = '700', family = FONT) {
  ctx.font = `${weight} ${Math.max(6, Math.round(px))}px ${family}`
}

/** 带阴影的白色文字（参考片的字幕都有一层黑晕，保证任何底图上都可读） */
function shadowText(ctx, text, x, y, { align = 'left', baseline = 'alphabetic', alpha = 1, color = F13_STYLE.text } = {}) {
  if (!text) return
  ctx.save()
  ctx.globalAlpha *= alpha
  ctx.textAlign = align
  ctx.textBaseline = baseline
  ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 2
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
  ctx.restore()
}

function radialGlow(ctx, x, y, r, color, alpha) {
  if (r <= 0) return
  const g = ctx.createRadialGradient(x, y, r * 0.08, x, y, r)
  g.addColorStop(0, hexAlpha(color, alpha))
  g.addColorStop(0.5, hexAlpha(color, alpha * 0.42))
  g.addColorStop(1, hexAlpha(color, 0))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/* ------------------------------------------------------------------ 地图 */

function pickGridStep(scale) {
  for (const step of GRID_STEPS) if (step * scale >= 26) return step
  return 90
}

/** basemap 里的环线是扁平数组 [lon, lat, lon, lat, ...]，照 draw.js 的 traceFlat 绘制 */
function traceFlat(ctx, flat, vp, shift) {
  for (let i = 0; i < flat.length; i += 2) {
    const x = vp.toXRaw(flat[i] + shift)
    const y = vp.toY(flat[i + 1])
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
}

function hasVisibleSize(bbox, vp) {
  return (bbox[2] - bbox[0]) * vp.scale >= 1 || (bbox[3] - bbox[1]) * vp.scale >= 1
}

function drawLand(ctx, vp, basemap) {
  if (!basemap || !basemap.polygons) return
  const f = vp.scale / vp.uiScale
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
  ctx.fillStyle = F13_STYLE.land
  ctx.fill('evenodd')
  ctx.strokeStyle = F13_STYLE.coast
  ctx.lineWidth = clamp(vp.uiScale * 0.045, 0.7, 1.5) * f
  ctx.stroke()
}

function drawBorders(ctx, vp, basemap) {
  if (!basemap || !basemap.borders) return
  const f = vp.scale / vp.uiScale
  ctx.beginPath()
  for (const line of basemap.borders) {
    const shift = lonShift(bboxCenterLon(line.bbox), vp.centerLon)
    if (!bboxVisible(line.bbox, shift, vp)) continue
    if (!hasVisibleSize(line.bbox, vp)) continue
    traceFlat(ctx, line.flat, vp, shift)
  }
  ctx.strokeStyle = F13_STYLE.border
  ctx.lineWidth = clamp(vp.uiScale * 0.03, 0.5, 1) * f
  ctx.stroke()
}

function drawGraticule(ctx, vp) {
  const step = pickGridStep(vp.scale)
  const f = vp.scale / vp.uiScale
  ctx.save()
  ctx.strokeStyle = F13_STYLE.grid
  ctx.lineWidth = 1 * f
  ctx.beginPath()
  for (let lon = Math.ceil(vp.lonMin / step) * step; lon <= vp.lonMax; lon += step) {
    const x = vp.toXRaw(lon)
    ctx.moveTo(x, 0)
    ctx.lineTo(x, vp.height)
  }
  const minLat = Math.max(vp.latMin, -90)
  const maxLat = Math.min(vp.latMax, 90)
  for (let lat = Math.ceil(minLat / step) * step; lat <= maxLat; lat += step) {
    const y = vp.toY(lat)
    ctx.moveTo(0, y)
    ctx.lineTo(vp.width, y)
  }
  ctx.stroke()
  ctx.restore()
}

/** 底图：暗色海洋、陆地、国界、网格、暗角 */
export function drawF13Base(ctx, vp, basemap, { satelliteImage = null } = {}) {
  ctx.save()
  const ocean = ctx.createLinearGradient(0, 0, 0, vp.height)
  ocean.addColorStop(0, F13_STYLE.ocean)
  ocean.addColorStop(1, F13_STYLE.oceanDeep)
  ctx.fillStyle = ocean
  ctx.fillRect(0, 0, vp.width, vp.height)

  if (satelliteImage) {
    // 卫星底图压暗成角色调，作为「云图质感」，不影响陆海配色
    ctx.save()
    ctx.globalAlpha = 0.3
    ctx.filter = 'saturate(0.35) brightness(0.72)'
    drawBackgroundImage(ctx, vp, satelliteImage)
    ctx.restore()
  }

  drawLand(ctx, vp, basemap)
  drawBorders(ctx, vp, basemap)
  drawGraticule(ctx, vp)

  const vignette = ctx.createRadialGradient(
    vp.width / 2, vp.height / 2, Math.min(vp.width, vp.height) * 0.28,
    vp.width / 2, vp.height / 2, Math.max(vp.width, vp.height) * 0.78,
  )
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.55)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, vp.width, vp.height)

  const top = ctx.createLinearGradient(0, 0, 0, vp.height * 0.2)
  top.addColorStop(0, 'rgba(4, 6, 24, 0.6)')
  top.addColorStop(1, 'rgba(4, 6, 24, 0)')
  ctx.fillStyle = top
  ctx.fillRect(0, 0, vp.width, vp.height * 0.2)
  ctx.restore()
}

/* ------------------------------------------------------------------ 图标 */

const SVG_SIZE = 512
const svgShell = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ICON_MIN} ${ICON_MIN} ${ICON_VIEW} ${ICON_VIEW}" width="${SVG_SIZE}" height="${SVG_SIZE}">${inner}</svg>`

const imageCache = new Map()

function loadSvgImage(svg, cacheKey) {
  if (imageCache.has(cacheKey)) return imageCache.get(cacheKey)
  const promise = new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
  imageCache.set(cacheKey, promise)
  return promise
}

const iconPromiseCache = new Map()

/** 一次性加载某一等级的三层图标；rings 层低等级为 null。只在浏览器里可用。 */
export function ensureIcons(key) {
  if (iconPromiseCache.has(key)) return iconPromiseCache.get(key)
  const rings = ringsMarkup(key)
  const promise = (async () => ({
    key,
    storm: await loadSvgImage(svgShell(stormMarkup(key)), `${key}:storm`),
    rings: rings ? await loadSvgImage(svgShell(rings), `${key}:rings`) : null,
    glyph: await loadSvgImage(svgShell(glyphMarkup(key)), `${key}:glyph`),
  }))()
  iconPromiseCache.set(key, promise)
  return promise
}

/** 预加载所有等级（成片导出前调用一次，避免导出中途等图片） */
export async function warmIcons(keys) {
  const list = keys && keys.length ? keys : Object.keys({ TD: 1, TS: 1, C1: 1, C2: 1, C3: 1, C4: 1, C5: 1 })
  return Promise.all(list.map((key) => ensureIcons(key)))
}

/** 已加载的图标（未加载完成的等级返回 null） */
export function iconImages() {
  const out = {}
  for (const [key, promise] of iconPromiseCache.entries()) {
    const value = promise.value
    if (value) out[key] = value
  }
  return out
}

/**
 * 绘制一枚风暴图标。
 *   x / y   圆心（屏幕像素）
 *   size    图标外接尺寸（对应 viewBox 的 ICON_VIEW，翼尖贴近这个方框）
 *   angle   主体层的旋转角（度）；弧线层按 flood 比例更快地转
 *   key     等级键
 *   alpha   整体不透明度
 *   icons   ensureIcons 的结果（同步对象）
 */
export function drawStormIcon(ctx, { x, y, size, angle = 0, key = 'TS', alpha = 1, icons = {} }) {
  const tier = icons[key]
  if (!tier || !tier.storm || alpha <= 0.003) return
  const level = levelOf(key)
  const scale = size / ICON_VIEW
  const drawLayer = (img, rotation) => {
    if (!img) return
    ctx.save()
    ctx.translate(x, y)
    if (rotation) ctx.rotate(rad(rotation))
    ctx.scale(scale, scale)
    ctx.translate(-ICON_VIEW / 2, -ICON_VIEW / 2)
    ctx.drawImage(img, 0, 0, ICON_VIEW, ICON_VIEW)
    ctx.restore()
  }
  ctx.save()
  ctx.globalAlpha *= alpha
  radialGlow(ctx, x, y, size * 0.58, level.color, 0.32)
  drawLayer(tier.storm, angle)
  if (tier.rings) drawLayer(tier.rings, angle * (ICON_ROTATION.ringsDegPerFrame / ICON_ROTATION.stormDegPerFrame))
  drawLayer(tier.glyph, 0)
  ctx.restore()
}

/* ------------------------------------------------------------------ 路径 */

function projectPoint(vp, point) {
  return { x: vp.toX(point.lon), y: vp.toY(point.lat) }
}

function strokePolyline(ctx, points, { alpha = 1, width = 2, dash = null, color = '#ffffff' } = {}) {
  if (!points || points.length < 2) return
  ctx.save()
  ctx.globalAlpha *= alpha
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  if (dash) ctx.setLineDash(dash)
  ctx.beginPath()
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.stroke()
  ctx.restore()
}

function drawStormTrack(ctx, vp, sample, unit) {
  const fade = sample.fade ?? 1
  const baseWidth = unit * 0.0032

  // 已经划过的完整路径：淡淡的细线
  const passed = sample.points.map((p) => projectPoint(vp, p))
  strokePolyline(ctx, passed, { alpha: 0.34 * fade, width: baseWidth, color: 'rgba(220, 235, 255, 0.9)' })

  // 尾迹：从旧到新逐段加粗、加亮
  const trail = []
  for (const p of sample.trail || []) trail.push(p ? projectPoint(vp, p) : null)
  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1]
    const b = trail[i]
    if (!a || !b) continue
    const f = i / Math.max(1, trail.length - 1)
    strokePolyline(ctx, [a, b], {
      alpha: (0.2 + 0.7 * f * f) * fade,
      width: baseWidth * (1.2 + 4.2 * f),
    })
  }
}

/* ------------------------------------------------------------------ 悬浮要素 */

function drawCornerTitle(ctx, w, h, alpha) {
  const small = Math.round(w / 58)
  const big = Math.round(w / 40)
  ctx.save()
  setFont(ctx, small, '600')
  shadowText(ctx, 'SAFFIR-SIMPSON HURRICANE CATEGORY (1-5)', w * 0.045, h * 0.082, { alpha })
  setFont(ctx, big, '700')
  shadowText(ctx, 'FORCE THIRTEEN ANALYSIS', w * 0.045, h * 0.082 + big * 1.35, { alpha })
  ctx.restore()
}

/** 左下日期环：月份小字沿环旋转，中心是大号日期 */
function drawDateRing(ctx, w, h, frame) {
  const cal = frame.cal
  if (!cal) return
  const unit = Math.min(w, h)
  const r = unit * 0.07
  const cx = w * 0.088
  const cy = h * 0.775
  const alpha = frame.lead01
  if (alpha <= 0.01) return

  ctx.save()
  ctx.globalAlpha *= alpha
  radialGlow(ctx, cx, cy, r * 2.3, '#5b7cff', 0.2)

  // 环：底轨 + 本日进度（黄色）
  const ringR = r * 1.2
  ctx.lineCap = 'round'
  ctx.lineWidth = Math.max(1.6, r * 0.07)
  ctx.strokeStyle = F13_STYLE.ringTrack
  ctx.beginPath()
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = F13_STYLE.accent
  ctx.beginPath()
  ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cal.dayFraction)
  ctx.stroke()
  ctx.lineCap = 'butt'

  // 旋转的月份字：同一个月名重复 3 圈，裁掉下半圈，模拟参考片里绕环的文字
  const label = String(cal.monthName || '').toUpperCase()
  if (label) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(cx - r * 2.2, cy - r * 2.2, r * 4.4, r * 3.1)
    ctx.clip()
    const textR = r * 1.46
    const stepAngle = (Math.PI * 2) / label.length / 3
    setFont(ctx, r * 0.36, '600')
    ctx.fillStyle = F13_STYLE.subText
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let item = 0; item < 3; item++) {
      for (let i = 0; i < label.length; i++) {
        const a = -Math.PI / 2 + (item * label.length + i) * stepAngle
        ctx.save()
        ctx.translate(cx + Math.cos(a) * textR, cy + Math.sin(a) * textR)
        ctx.rotate(a + Math.PI / 2)
        ctx.fillText(label[i], 0, 0)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  // 日期与年份
  setFont(ctx, r * 1.75, '900', FONT_BLACK)
  shadowText(ctx, String(cal.day).padStart(2, '0'), cx, cy + r * 0.36, { align: 'center', baseline: 'middle' })
  setFont(ctx, r * 0.56, '700')
  shadowText(ctx, String(cal.year), cx, cy + r * 1.78, { align: 'center', baseline: 'middle' })
  ctx.restore()
}

/** 右上状态条：每场活跃气旋一条，主气旋用等级色描边 */
function drawStatusStack(ctx, w, h, frame) {
  const unit = Math.min(w, h)
  const alpha = (frame.title01 ?? 1) * (frame.lead01 ?? 1)
  if (alpha <= 0.01 || !frame.samples.length) return
  const boxW = w * 0.33
  const boxH = unit * 0.062
  const gap = unit * 0.012
  const right = w * 0.955
  const samples = [...frame.samples].sort((a, b) => b.rank - a.rank).slice(0, 3)

  ctx.save()
  ctx.globalAlpha *= alpha
  samples.forEach((sample, index) => {
    const isMain = sample === frame.main || (!frame.main && index === 0)
    const level = levelOf(sample.iconKey)
    const y = h * 0.055 + index * (boxH + gap)
    const x = right - (isMain ? boxW : boxW * 0.82)
    const bw = isMain ? boxW : boxW * 0.82
    const sampleAlpha = isMain ? 1 : 0.72
    ctx.globalAlpha = alpha * sampleAlpha

    ctx.fillStyle = F13_STYLE.panel
    ctx.strokeStyle = hexAlpha(level.color, isMain ? 0.9 : 0.5)
    ctx.lineWidth = Math.max(1.2, unit * 0.0032)
    ctx.beginPath()
    ctx.roundRect(x, y, bw, boxH, boxH * 0.26)
    ctx.fill()
    ctx.stroke()

    // 左侧等级色块
    ctx.fillStyle = level.color
    ctx.beginPath()
    ctx.roundRect(x + boxH * 0.16, y + boxH * 0.2, boxH * 0.14, boxH * 0.6, boxH * 0.06)
    ctx.fill()

    setFont(ctx, boxH * 0.4, '900', FONT_BLACK)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = F13_STYLE.text
    ctx.fillText(String(sample.name || '').toUpperCase(), x + boxH * 0.44, y + boxH * 0.37)
    setFont(ctx, boxH * 0.28, '600')
    ctx.fillStyle = F13_STYLE.subText
    ctx.fillText(stormStatusLabel(sample), x + boxH * 0.44, y + boxH * 0.74)
  })
  ctx.restore()
}

/** 右下 ACE 进度条 */
function drawAceBar(ctx, w, h, frame, maxAce) {
  const alpha = frame.lead01
  if (alpha <= 0.01) return
  const unit = Math.min(w, h)
  const barW = w * 0.28
  const barH = unit * 0.024
  const x = w * 0.955 - barW
  const y = h * 0.9
  const ratio = maxAce > 0 ? clamp(frame.ace / maxAce, 0, 1) : 0

  ctx.save()
  ctx.globalAlpha *= alpha
  setFont(ctx, unit * 0.023, '700')
  shadowText(ctx, 'ACCUMULATED CYCLONE ENERGY (ACE)', x, y - unit * 0.014)

  ctx.strokeStyle = F13_STYLE.accent
  ctx.lineWidth = Math.max(1, unit * 0.0024)
  ctx.beginPath()
  ctx.rect(x, y, barW, barH)
  ctx.stroke()

  const cell = barH * 0.62
  const gap = cell * 0.36
  const cells = Math.max(1, Math.floor((barW - gap) / (cell + gap)))
  const filled = Math.round(cells * ratio)
  for (let i = 0; i < cells; i++) {
    ctx.fillStyle = i < filled ? F13_STYLE.barFill : F13_STYLE.barTrack
    ctx.fillRect(x + gap + i * (cell + gap), y + (barH - cell) / 2, cell, cell)
  }

  setFont(ctx, unit * 0.035, '900', FONT_BLACK)
  shadowText(ctx, frame.ace.toFixed(2), x + barW + unit * 0.016, y + barH * 1.02, { color: F13_STYLE.accent })
  ctx.restore()
}

/** 片尾：紫色峰值横条 + ACE 台账 */
function drawTailRibbon(ctx, w, h, frame, tail) {
  const alpha = frame.tail01
  if (alpha <= 0.01) return
  const unit = Math.min(w, h)
  const ribbonH = unit * 0.09
  const y = h * 0.72

  ctx.save()
  ctx.globalAlpha *= alpha
  const grad = ctx.createLinearGradient(0, y, 0, y + ribbonH)
  grad.addColorStop(0, F13_STYLE.ribbonTop)
  grad.addColorStop(1, F13_STYLE.ribbonBottom)
  ctx.fillStyle = grad
  ctx.fillRect(0, y, w, ribbonH)
  ctx.strokeStyle = F13_STYLE.ribbonEdge
  ctx.lineWidth = Math.max(1, unit * 0.002)
  ctx.beginPath()
  ctx.moveTo(0, y)
  ctx.lineTo(w, y)
  ctx.moveTo(0, y + ribbonH)
  ctx.lineTo(w, y + ribbonH)
  ctx.stroke()

  const peak = tail && tail.peak
  if (peak && peak.text) {
    setFont(ctx, ribbonH * 0.42, '900', FONT_BLACK)
    shadowText(ctx, peak.text, w / 2, y + ribbonH * 0.46, { align: 'center' })
    const stamp = peak.at ? new Date(peak.at) : null
    const date = stamp && Number.isFinite(stamp.getTime()) ? stamp.toISOString().slice(0, 10) : ''
    setFont(ctx, ribbonH * 0.24, '600')
    shadowText(ctx, `${peak.name}${date ? ` · ${date}` : ''}`, w / 2, y + ribbonH * 0.82, {
      align: 'center',
      alpha: 0.88,
    })
  }

  const ledger = tail && tail.ledger
  if (ledger && ledger.rows.length) {
    const rows = ledger.rows.slice(-6)
    const lineH = unit * 0.03
    const x = w * 0.045
    let ry = y - unit * 0.022 - rows.length * lineH
    setFont(ctx, unit * 0.023, '700')
    shadowText(ctx, `SEASON ${frame.cal ? frame.cal.year : ''} · TOTAL ACE ${ledger.total.toFixed(2)}`, x, ry)
    setFont(ctx, unit * 0.025, '600')
    for (const row of rows) {
      ry += lineH
      shadowText(ctx, `${String(row.name).toUpperCase()}   ${row.ace.toFixed(2)}   →   ${row.cumulative.toFixed(2)}`, x, ry, {
        alpha: 0.92,
      })
    }
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ 主入口 */

/** 整季片尾数据（每季算一次即可） */
export function seasonTail(storms) {
  const summary = pickSummaryStorm(storms)
  return {
    peak: summary ? peakSummary(summary) : null,
    ledger: aceLedger(storms),
  }
}

/** 整季 ACE 上限（进度条的满格），按当前路径全部结束后的总和取整 */
export function aceScaleFor(tail) {
  const total = tail && tail.ledger ? tail.ledger.total : 0
  if (!(total > 0)) return 0
  const step = total > 200 ? 50 : total > 50 ? 10 : 5
  return Math.ceil(total / step) * step
}

/**
 * 渲染一帧。
 *   ctx / width / height  目标 2D 上下文与画布像素
 *   frame      seasonFrame() 的返回值
 *   viewFrame  fitBounds() 的返回值（centerLon/centerLat/spanLon/spanLat）
 *   basemap    loadBasemap() 的返回值（可为 null，只有经纬网）
 *   icons      ensureIcons() 结果组成的对象 { TD: {...}, TS: {...} }
 *   tail       seasonTail() 的返回值
 *   frameIndex 第几帧（用于旋转相位）
 */
export function renderF13Frame(ctx, {
  width,
  height,
  frame,
  viewFrame,
  basemap = null,
  satelliteImage = null,
  icons = {},
  tail = null,
  frameIndex = 0,
  fps = F13_FPS_OPTIONS[1],
  spinOffset = 0,
}) {
  const scale = viewFrame
    ? Math.min(
        height / Math.max(1e-9, viewFrame.spanLat * rd(1.55)),
        width / Math.max(1e-9, viewFrame.spanLon * rd(1)),
      )
    : width / (Math.PI * 2)
  const vp = createViewport({
    width,
    height,
    centerLon: viewFrame ? viewFrame.centerLon : 0,
    centerLat: viewFrame ? viewFrame.centerLat : 12,
    scale: Number.isFinite(scale) && scale > 0 ? scale : width / (Math.PI * 2),
    uiScale: Math.min(width, height),
  })
  const unit = Math.min(width, height)

  ctx.save()
  drawF13Base(ctx, vp, basemap, { satelliteImage })

  for (const sample of frame.samples) drawStormTrack(ctx, vp, sample, unit)

  // 图标：主气旋画在最上层
  const size = unit * 0.085 * 2 * 1.9
  const angle = spinOffset + (frameIndex / Math.max(1, fps)) * ICON_ROTATION.stormDegPerFrame * fps * 0.35
  const ordered = [...frame.samples].sort((a, b) => (a === frame.main ? 0 : 1) - (b === frame.main ? 0 : 1))
  for (const sample of ordered) {
    const { x, y } = projectPoint(vp, sample.head)
    const fade = sample.fade ?? 1
    const glide = sample.glide || {}
    const toNext = glide.toNext || 0
    if (toNext > 0.001 && glide.from && glide.from !== glide.to) {
      drawStormIcon(ctx, { x, y, size, angle, key: glide.from, alpha: fade * (1 - toNext), icons })
      drawStormIcon(ctx, { x, y, size, angle, key: glide.to, alpha: fade * toNext, icons })
    } else {
      drawStormIcon(ctx, { x, y, size, angle, key: sample.iconKey, alpha: fade, icons })
    }
  }

  drawCornerTitle(ctx, width, height, frame.title01 ?? 1)
  drawDateRing(ctx, width, height, frame)
  drawStatusStack(ctx, width, height, frame)
  drawAceBar(ctx, width, height, frame, tail ? aceScaleFor(tail) : 0)
  drawTailRibbon(ctx, width, height, frame, tail)
  ctx.restore()
}

function rd(deg) {
  return (deg * Math.PI) / 180
}

/** 供 UI 复用的视角换算（与 renderF13Frame 内部一致） */
export function viewportFromFrame(viewFrame, width, height) {
  const scale = viewFrame
    ? Math.min(height / Math.max(1e-9, viewFrame.spanLat * rd(1.55)), width / Math.max(1e-9, viewFrame.spanLon * rd(1)))
    : width / (Math.PI * 2)
  return createViewport({
    width,
    height,
    centerLon: viewFrame ? viewFrame.centerLon : 0,
    centerLat: viewFrame ? viewFrame.centerLat : 12,
    scale: Number.isFinite(scale) && scale > 0 ? scale : width / (Math.PI * 2),
    uiScale: Math.min(width, height),
  })
}
