/**
 * F13 风格气旋季成片的绘制层：把 f13-animation.js 算出的「一帧状态」画到 Canvas 上。
 *
 * 对照公开的 Force Thirteen 风季动画，成片的视觉语法是：
 *   NASA Blue Marble 卫星质感底图（压暗成深海军蓝）+ 城市名与经纬网度数
 *   所有已发生路径整季保留，实线按热带强度着色（TD 蓝 → TS 绿 → C1 黄 … C5 品红），
 *   温带 / 扰动 / 残余阶段画成灰白虚线；移动的图标只标在仍活跃的气旋上，名字贴在图标旁
 *   左上 ACE 进度条（荧光绿→黄填充）+ 当前风暴的 ACE 增量
 *   右上主风暴信息卡（名称、风速 mph、气压 mb、等级图标）
 *   左下月份 + 白色环形日期表盘
 *   片尾深蓝收官横条（峰值与 ACE 台账），不使用参考频道的名称或 Logo
 *
 * 图标沿用 storm-icons.js 的自绘三层 SVG；这里只负责逐帧旋转、发光与排版。
 * 依赖 DOM 的只有 Canvas 2D 与 Image；图标在浏览器里用 `await ensureIcons()` 一次加载。
 */

import { bboxCenterLon, bboxVisible, drawBackgroundImage, lonShift } from './basemap.js'
import { createViewport } from './projection.js'
import {
  F13_FPS_OPTIONS,
  aceLedger,
  levelOf,
  normalizeDelta,
  peakSummary,
  pickSummaryStorm,
  viewFromFrame,
} from './f13-animation.js'
import {
  ICON_MIN,
  ICON_ROTATION,
  ICON_VIEW,
  glyphMarkup,
  iconKeyFor,
  ringsMarkup,
  stormMarkup,
} from './storm-icons.js'

const FONT = "'Segoe UI', Arial, 'Microsoft YaHei', sans-serif"
const FONT_BLACK = "'Arial Black', 'Segoe UI Black', Arial, 'Microsoft YaHei', sans-serif"

/** 成片配色（以公开参考帧的观感为准，色值均为本项目自拟） */
export const F13_STYLE = {
  ocean: '#07122e',
  oceanDeep: '#020613',
  land: '#263c2b',
  coast: 'rgba(160, 195, 165, 0.42)',
  border: 'rgba(205, 220, 205, 0.18)',
  grid: 'rgba(122, 164, 226, 0.27)',
  gridLabel: 'rgba(198, 220, 255, 0.78)',
  placeLabel: 'rgba(232, 240, 232, 0.72)',
  text: '#ffffff',
  subText: 'rgba(255, 255, 255, 0.88)',
  accent: '#ffd400',
  barGreen: '#4bff16',
  barYellow: '#ffd600',
  barTrack: 'rgba(5, 13, 32, 0.72)',
  ringTrack: 'rgba(225, 238, 255, 0.24)',
  ringFill: 'rgba(250, 252, 255, 0.97)',
  panel: 'rgba(6, 18, 44, 0.82)',
  panelTop: 'rgba(15, 38, 68, 0.90)',
  panelBottom: 'rgba(5, 15, 34, 0.93)',
}

const GRID_STEPS = [2, 5, 10, 15, 20, 30, 45, 60, 90]
const KT_TO_MPH = 1.15078
const ICON_SIZE = 0.108

/* ------------------------------------------------------------------ 基础工具 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const rad = (deg) => (deg * Math.PI) / 180

export function hexAlpha(hex, alpha) {
  const value = String(hex || '#ffffff').replace('#', '')
  const channel = (i) => {
    const n = parseInt(value.slice(i, i + 2), 16)
    return Number.isFinite(n) ? n : 255
  }
  return `rgba(${channel(0)}, ${channel(2)}, ${channel(4)}, ${clamp(alpha, 0, 1)})`
}

function mixHex(from, to, t) {
  const a = String(from).replace('#', '')
  const b = String(to).replace('#', '')
  const channel = (i) => Math.round(
    parseInt(a.slice(i, i + 2), 16) + (parseInt(b.slice(i, i + 2), 16) - parseInt(a.slice(i, i + 2), 16)) * clamp(t, 0, 1),
  )
  return `rgb(${channel(0)}, ${channel(2)}, ${channel(4)})`
}

function setFont(ctx, px, weight = '700', family = FONT) {
  ctx.font = `${weight} ${Math.max(6, Math.round(px))}px ${family}`
}

/** 白色带黑晕的文字：卫星底图再复杂也能读清 */
function shadowText(ctx, text, x, y, {
  align = 'left',
  baseline = 'alphabetic',
  alpha = 1,
  color = F13_STYLE.text,
  blur = null,
} = {}) {
  if (!text) return
  const px = Number((/(\d+(?:\.\d+)?)px/.exec(ctx.font) || [])[1]) || 16
  const soft = blur === null ? clamp(px * 0.2, 2.5, 12) : blur
  ctx.save()
  ctx.globalAlpha *= alpha
  ctx.textAlign = align
  ctx.textBaseline = baseline
  ctx.shadowColor = 'rgba(0, 0, 0, 0.82)'
  ctx.shadowBlur = soft
  ctx.shadowOffsetY = Math.max(1, soft * 0.18)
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

function displayName(name) {
  const raw = String(name || '').trim()
  if (!raw || /^unnamed$/i.test(raw)) return ''
  if (raw.length > 2 && raw === raw.toUpperCase() && /[A-Z]/.test(raw) && !/\d/.test(raw)) {
    return raw.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, gap, ch) => gap + ch.toUpperCase())
  }
  return raw
}

/* ------------------------------------------------------------------ 地图 */

/** 网格间距：在成片尺度下约每 75 个成片像素一条，盆地取景正好落在 10° */
function pickGridStep(scale) {
  for (const step of GRID_STEPS) if (step * scale >= 72) return step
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

/** 无卫星图时的矢量回退：暗海洋 + 植被绿陆地 */
function drawLand(ctx, vp, basemap) {
  if (!basemap || !basemap.polygons) return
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
  ctx.lineWidth = Math.max(0.7, vp.height * 0.0012)
  ctx.stroke()
}

function drawBorders(ctx, vp, basemap, { onSatellite = false } = {}) {
  if (!basemap || !basemap.borders) return
  ctx.beginPath()
  for (const line of basemap.borders) {
    const shift = lonShift(bboxCenterLon(line.bbox), vp.centerLon)
    if (!bboxVisible(line.bbox, shift, vp)) continue
    if (!hasVisibleSize(line.bbox, vp)) continue
    traceFlat(ctx, line.flat, vp, shift)
  }
  ctx.strokeStyle = onSatellite ? 'rgba(214, 226, 214, 0.15)' : F13_STYLE.border
  ctx.lineWidth = Math.max(0.55, vp.height * (onSatellite ? 0.00072 : 0.001))
  ctx.stroke()
}

function degreeLabel(value, positive, negative) {
  const rounded = Math.round(value)
  if (rounded === 0) return '0°'
  if (Math.abs(rounded) === 180) return '180°'
  return `${Math.abs(rounded)}°${rounded > 0 ? positive : negative}`
}

function drawGraticule(ctx, vp, unit) {
  const step = pickGridStep(vp.scale * 720 / Math.max(1, vp.height))
  const minLon = Math.ceil(vp.lonMin / step) * step
  const maxLon = vp.lonMax
  const minLat = Math.max(-90, Math.ceil(vp.latMin / step) * step)
  const maxLat = Math.min(90, vp.latMax)

  ctx.save()
  ctx.strokeStyle = F13_STYLE.grid
  ctx.lineWidth = Math.max(0.75, vp.height * 0.00125)
  ctx.beginPath()
  for (let lon = minLon; lon <= maxLon; lon += step) {
    const x = vp.toXRaw(lon)
    ctx.moveTo(x, 0)
    ctx.lineTo(x, vp.height)
  }
  for (let lat = minLat; lat <= maxLat; lat += step) {
    const y = vp.toY(lat)
    ctx.moveTo(0, y)
    ctx.lineTo(vp.width, y)
  }
  ctx.stroke()

  // 度数标注沿网格重复出现（经度写在若干纬圈旁，纬度写在若干经线旁），与参考片一致
  const repeat = step * 2
  setFont(ctx, unit * 0.0195, '600', FONT)
  const color = F13_STYLE.gridLabel
  for (let lon = Math.ceil(vp.lonMin / step) * step; lon <= maxLon; lon += step) {
    const x = vp.toXRaw(lon)
    if (x < -unit * 0.05 || x > vp.width + unit * 0.05) continue
    const label = degreeLabel(normalizeDelta(lon), 'E', 'W')
    for (let lat = Math.ceil(minLat / repeat) * repeat; lat <= maxLat; lat += repeat) {
      const y = vp.toY(lat) + unit * 0.008
      if (y < unit * 0.035 || y > vp.height - unit * 0.02) continue
      shadowText(ctx, label, x + unit * 0.007, y, { color, baseline: 'top', blur: unit * 0.006 })
    }
  }
  for (let lat = minLat; lat <= maxLat; lat += step) {
    const y = vp.toY(lat)
    if (y < unit * 0.03 || y > vp.height - unit * 0.025) continue
    const label = degreeLabel(lat, 'N', 'S')
    for (let lon = Math.ceil(vp.lonMin / repeat) * repeat; lon <= maxLon; lon += repeat) {
      const x = vp.toXRaw(lon)
      if (x < unit * 0.012 || x > vp.width - unit * 0.07) continue
      shadowText(ctx, label, x + unit * 0.008, y - unit * 0.006, { color, baseline: 'bottom', blur: unit * 0.006 })
    }
  }
  ctx.restore()
}

/** Natural Earth 50m 城市名：按重要度分级显示，简单避让，避免互相压字 */
function drawPlaces(ctx, vp, places, unit) {
  if (!places || !places.length) return
  const zoom = vp.scale * 720 / Math.max(1, vp.height)
  const maxRank = zoom >= 14 ? 4 : zoom >= 7 ? 3 : zoom >= 4 ? 2 : 1
  const boxes = []
  ctx.save()
  ctx.textBaseline = 'middle'
  for (const place of places) {
    if (place.rank > maxRank) continue
    if (place.lat < vp.latMin || place.lat > vp.latMax) continue
    const delta = normalizeDelta(place.lon - vp.centerLon)
    if (Math.abs(delta) > vp.lonSpan / 2) continue
    const x = vp.width / 2 + delta * vp.scale
    const y = vp.toY(place.lat)
    if (x < 0 || x > vp.width || y < 0 || y > vp.height) continue
    const size = unit * (place.rank <= 1 ? 0.019 : place.rank === 2 ? 0.0178 : place.rank === 3 ? 0.0165 : 0.015)
    setFont(ctx, size, place.rank <= 1 ? '700' : '600', FONT)
    const width = ctx.measureText(place.name).width
    const box = { x0: x - unit * 0.003, y0: y - size * 0.55, x1: x + width + unit * 0.004, y1: y + size * 0.55 }
    if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue
    boxes.push(box)
    shadowText(ctx, place.name, x, y, {
      color: place.rank <= 1 ? 'rgba(240, 246, 238, 0.82)' : F13_STYLE.placeLabel,
      alpha: place.rank <= 1 ? 0.92 : 0.72,
      baseline: 'middle',
      blur: unit * 0.006,
    })
  }
  ctx.restore()
}

/** 底图：优先卫星影像（压暗调色），没有影像时退回矢量海陆 */
export function drawF13Base(ctx, vp, basemap, { satelliteImage = null, places = [] } = {}) {
  const unit = Math.min(vp.width, vp.height)
  ctx.save()
  ctx.fillStyle = F13_STYLE.oceanDeep
  ctx.fillRect(0, 0, vp.width, vp.height)

  let usedSatellite = false
  if (satelliteImage) {
    ctx.save()
    // 参考片的底图是偏暗的自然色卫星地球：保留植被绿、沙漠棕与格陵兰的雪白，压住海洋亮度
    ctx.filter = 'saturate(1.12) contrast(1.06) brightness(0.70)'
    usedSatellite = drawBackgroundImage(ctx, vp, satelliteImage)
    ctx.restore()
    if (usedSatellite) {
      const shade = ctx.createLinearGradient(0, 0, 0, vp.height)
      shade.addColorStop(0, 'rgba(2, 7, 20, 0.20)')
      shade.addColorStop(0.45, 'rgba(3, 9, 30, 0.05)')
      shade.addColorStop(1, 'rgba(8, 10, 48, 0.10)')
      ctx.fillStyle = shade
      ctx.fillRect(0, 0, vp.width, vp.height)
    }
  }
  if (!usedSatellite) {
    const ocean = ctx.createLinearGradient(0, 0, 0, vp.height)
    ocean.addColorStop(0, F13_STYLE.ocean)
    ocean.addColorStop(1, F13_STYLE.oceanDeep)
    ctx.fillStyle = ocean
    ctx.fillRect(0, 0, vp.width, vp.height)
    drawLand(ctx, vp, basemap)
  }
  drawBorders(ctx, vp, basemap, { onSatellite: usedSatellite })
  drawGraticule(ctx, vp, unit)
  drawPlaces(ctx, vp, places, unit)

  const vignette = ctx.createRadialGradient(
    vp.width / 2, vp.height / 2, Math.min(vp.width, vp.height) * 0.34,
    vp.width / 2, vp.height / 2, Math.max(vp.width, vp.height) * 0.78,
  )
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vignette.addColorStop(1, 'rgba(0, 2, 10, 0.42)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, vp.width, vp.height)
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
const iconValueCache = {}

/** 一次性加载某一等级的三层图标；rings 层低等级为 null。只在浏览器里可用。 */
export function ensureIcons(key) {
  if (iconPromiseCache.has(key)) return iconPromiseCache.get(key)
  const rings = ringsMarkup(key)
  const promise = (async () => {
    const item = {
      key,
      storm: await loadSvgImage(svgShell(stormMarkup(key)), `${key}:storm`),
      rings: rings ? await loadSvgImage(svgShell(rings), `${key}:rings`) : null,
      glyph: await loadSvgImage(svgShell(glyphMarkup(key)), `${key}:glyph`),
    }
    if (item.storm) iconValueCache[key] = item
    return item
  })()
  iconPromiseCache.set(key, promise)
  return promise
}

/** 预加载图标（成片导出前调用一次，避免导出中途等图片） */
export async function warmIcons(keys) {
  const list = keys && keys.length ? keys : Object.keys({ TD: 1, TS: 1, C1: 1, C2: 1, C3: 1, C4: 1, C5: 1 })
  return Promise.all(list.map((key) => ensureIcons(key)))
}

/** 已加载完成的图标（供只需要同步对象的调用方使用） */
export function iconImages() {
  return { ...iconValueCache }
}

/**
 * 绘制一枚风暴图标。
 *   x / y   圆心（屏幕像素）
 *   size    图标外接尺寸（对应 viewBox 的 ICON_VIEW，翼尖贴近这个方框）
 *   angle   主体层的旋转角（度）；弧线层按比例更快地转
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
  radialGlow(ctx, x, y, size * 0.60, level.color, 0.38)
  drawLayer(tier.storm, angle)
  if (tier.rings) drawLayer(tier.rings, angle * (ICON_ROTATION.ringsDegPerFrame / ICON_ROTATION.stormDegPerFrame))
  drawLayer(tier.glyph, 0)
  ctx.restore()
}

/* ------------------------------------------------------------------ 路径 */

function projectPoint(vp, point) {
  return { x: vp.toX(point.lon), y: vp.toY(point.lat) }
}

/**
 * 已发生的轨迹逐段上色：热带阶段实线用等级荧光色，温带 / 扰动 / 残余阶段用灰白虚线。
 * 经度沿路径连续展开，跨 180° 时不会被拆成横穿整张图的两截。
 */
function drawStormTrack(ctx, vp, sample, unit, { active = false } = {}) {
  const points = sample.points || []
  if (points.length < 2) return
  const maxGap = 24 * 3600000
  const solidWidth = unit * (active ? 0.00305 : 0.00255)
  let prevLon = null
  let prev = null
  for (const point of points) {
    const lat = Number(point.lat)
    const lon = Number(point.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      prevLon = null
      prev = null
      continue
    }
    const continuous = prevLon === null
      ? vp.centerLon + normalizeDelta(lon - vp.centerLon)
      : prevLon + normalizeDelta(lon - prevLon)
    const t = point.animHead ? Number(point.animTime) : Date.parse(point.time)
    const cur = { x: vp.toXRaw(continuous), y: vp.toY(lat), point, t }
    if (prev && Number.isFinite(prev.t) && Number.isFinite(cur.t) && cur.t - prev.t <= maxGap) {
      const type = prev.point.type || 'TC'
      const colored = type === 'TC' || type === 'ST'
      const level = levelOf(colored ? iconKeyFor(prev.point) : 'UN')
      ctx.save()
      ctx.globalAlpha *= active ? 1 : 0.86
      ctx.lineCap = colored ? 'round' : 'butt'
      ctx.lineJoin = 'round'
      ctx.lineWidth = colored ? solidWidth : solidWidth * 0.82
      ctx.strokeStyle = colored ? hexAlpha(level.color, 0.96) : 'rgba(205, 216, 235, 0.78)'
      if (!colored) ctx.setLineDash([unit * 0.0062, unit * 0.0068])
      ctx.beginPath()
      ctx.moveTo(prev.x, prev.y)
      ctx.lineTo(cur.x, cur.y)
      ctx.stroke()
      ctx.restore()
    }
    prevLon = continuous
    prev = cur
  }
}

/* ------------------------------------------------------------------ HUD */

/** 左下日期表盘：月份静态放在上方，大号日期居中，白色年度进度环缓慢绕行 */
function drawDateRing(ctx, w, h, frame) {
  const cal = frame.cal
  if (!cal) return
  const unit = Math.min(w, h)
  const r = unit * 0.051
  const cx = unit * 0.148
  const cy = h - unit * 0.100
  const alpha = (frame.lead01 ?? 1) * (frame.title01 ?? 1)
  if (alpha <= 0.01) return

  ctx.save()
  ctx.globalAlpha *= alpha
  radialGlow(ctx, cx, cy, r * 2.1, '#729cff', 0.16)

  // 深色表盘，保证白色日期压在亮色陆地或轨迹上仍清楚
  ctx.fillStyle = 'rgba(4, 13, 34, 0.62)'
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.97, 0, Math.PI * 2)
  ctx.fill()

  ctx.lineCap = 'round'
  ctx.strokeStyle = F13_STYLE.ringTrack
  ctx.lineWidth = Math.max(1.5, unit * 0.0085)
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = F13_STYLE.ringFill
  ctx.lineWidth = Math.max(1.8, unit * 0.0105)
  const sweep = clamp(cal.yearFraction ?? cal.dayFraction ?? 0, 0.012, 1) * Math.PI * 2
  ctx.beginPath()
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + sweep)
  ctx.stroke()

  // 细内环与少量刻度，保留参考片里表盘转动的机械感
  ctx.strokeStyle = 'rgba(225, 238, 255, 0.32)'
  ctx.lineWidth = Math.max(0.8, unit * 0.0018)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.80, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineCap = 'butt'

  setFont(ctx, unit * 0.047, '800', FONT)
  shadowText(ctx, cal.monthName, unit * 0.014, cy - r * 1.34, { alpha: 1 })
  setFont(ctx, unit * 0.070, '900', FONT)
  shadowText(ctx, String(cal.day), cx, cy + unit * 0.002, { align: 'center', baseline: 'middle' })
  ctx.restore()
}

/** 左上 ACE 进度条：白框、深色轨道、随进度由荧光绿转金黄的填充，数值写在条内右端 */
function drawAceBar(ctx, w, h, frame, maxAce) {
  const alpha = frame.lead01 ?? 1
  if (alpha <= 0.01) return
  const unit = Math.min(w, h)
  const x = unit * 0.016
  const y = unit * 0.047
  const barW = w * 0.318
  const barH = unit * 0.068
  const ratio = maxAce > 0 ? clamp(frame.ace / maxAce, 0, 1) : 0

  ctx.save()
  ctx.globalAlpha *= alpha
  setFont(ctx, unit * 0.030, '800', FONT)
  shadowText(ctx, 'Accumulated Cyclone Energy (ACE)', x, unit * 0.036)

  ctx.fillStyle = F13_STYLE.barTrack
  ctx.fillRect(x, y, barW, barH)
  if (ratio > 0) {
    const pad = Math.max(1.5, unit * 0.0045)
    const inner = barW - pad * 2
    ctx.fillStyle = mixHex(F13_STYLE.barGreen, F13_STYLE.barYellow, smoothRatio(ratio))
    ctx.fillRect(x + pad, y + pad, Math.max(pad, inner * ratio), barH - pad * 2)
  }
  ctx.strokeStyle = '#f6f9ff'
  ctx.lineWidth = Math.max(1.4, unit * 0.003)
  ctx.strokeRect(x, y, barW, barH)

  setFont(ctx, unit * 0.056, '900', FONT)
  shadowText(ctx, String(Math.round(frame.ace)), x + barW - unit * 0.014, y + barH * 0.50 + unit * 0.002, {
    align: 'right',
    baseline: 'middle',
  })
  ctx.restore()
}

function smoothRatio(x) {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

/** ACE 条下方：当前主风暴本季已贡献的 ACE，颜色跟随当前图标等级 */
function drawAceTicker(ctx, w, h, frame) {
  const sample = frame.main
  const alpha = (frame.title01 ?? 1) * (frame.lead01 ?? 1)
  if (!sample || alpha <= 0.01 || !(sample.ace >= 0.0001)) return
  const unit = Math.min(w, h)
  const level = levelOf(sample.iconKey)
  const color = ['EX', 'L', 'R', 'UN', 'SD', 'SS'].includes(sample.iconKey) ? '#d7e6ff' : level.color
  ctx.save()
  ctx.globalAlpha *= alpha
  setFont(ctx, unit * 0.041, '800', FONT)
  shadowText(ctx, `${String(sample.name || '').toUpperCase()}: +${sample.ace.toFixed(4)} ACE`, unit * 0.016, unit * 0.149, {
    color,
  })
  ctx.restore()
}

/** 右上主风暴信息卡：类别 + 名称、风速 mph、气压 mb、右侧等级图标 */
function drawActiveCard(ctx, w, h, frame, icons, angle) {
  const sample = frame.main
  const alpha = (frame.title01 ?? 1) * (frame.lead01 ?? 1)
  if (!sample || alpha <= 0.01) return
  if (sample.head.type !== 'TC' || !(sample.rank >= 1)) return
  // 性质切换的交叉淡入过半后 iconKey 已是 EX / SD 等，此时不再冒充热带气旋信息卡
  if (!/^(TD|TS|C[1-5])$/.test(sample.iconKey)) return
  const unit = Math.min(w, h)
  const level = levelOf(sample.iconKey)
  const boxW = w * 0.304
  const boxH = unit * 0.158
  const x = w - boxW
  const y = unit * 0.004

  ctx.save()
  ctx.globalAlpha *= alpha
  const fill = ctx.createLinearGradient(0, y, 0, y + boxH)
  fill.addColorStop(0, F13_STYLE.panelTop)
  fill.addColorStop(1, F13_STYLE.panelBottom)
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(x, y, boxW, boxH, unit * 0.004)
  ctx.fill()
  ctx.strokeStyle = 'rgba(150, 190, 240, 0.18)'
  ctx.lineWidth = Math.max(0.8, unit * 0.0015)
  ctx.stroke()

  const kind = sample.intensity === 'TS'
    ? 'Tropical Storm'
    : sample.intensity === 'TD' ? 'Tropical Depression' : 'Hurricane'
  const titleX = x + unit * 0.018
  const titleY = y + unit * 0.034
  setFont(ctx, unit * 0.029, '700', FONT)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f7faff'
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)'
  ctx.shadowBlur = unit * 0.006
  ctx.fillText(kind, titleX, titleY)
  const lead = ctx.measureText(`${kind} `).width
  ctx.fillStyle = level.color
  ctx.fillText(String(sample.name || '').toUpperCase(), titleX + lead, titleY)

  const wind = Number(sample.head.wind)
  const pressure = Number(sample.head.pressure)
  const colWind = x + boxW * 0.275
  const colPressure = x + boxW * 0.53
  const valueY = y + unit * 0.104
  const unitY = y + unit * 0.136
  setFont(ctx, unit * 0.064, '900', FONT)
  shadowText(ctx, Number.isFinite(wind) ? String(Math.round(wind * KT_TO_MPH)) : '—', colWind, valueY, {
    align: 'center', color: level.color, blur: unit * 0.008,
  })
  shadowText(ctx, Number.isFinite(pressure) && pressure > 0 ? String(Math.round(pressure)) : '—', colPressure, valueY, {
    align: 'center', color: level.color, blur: unit * 0.008,
  })
  setFont(ctx, unit * 0.027, '700', FONT)
  shadowText(ctx, 'mph', colWind, unitY, { align: 'center', color: level.color, blur: unit * 0.005 })
  shadowText(ctx, 'mb', colPressure, unitY, { align: 'center', color: level.color, blur: unit * 0.005 })

  drawStormIcon(ctx, {
    x: x + boxW * 0.845,
    y: y + boxH * 0.51,
    size: unit * 0.134,
    angle,
    key: sample.iconKey,
    alpha: 1,
    icons,
  })
  ctx.restore()
}

/** 活跃气旋的白色名字：贴在图标右侧；靠近右边界时自动翻到左侧 */
function drawIconLabels(ctx, vp, frame) {
  const alpha = frame.lead01 ?? 1
  if (alpha <= 0.01) return
  const w = vp.width
  const h = vp.height
  const unit = Math.min(w, h)
  const size = unit * ICON_SIZE
  const ordered = [...frame.samples].sort((a, b) => (a === frame.main ? 1 : 0) - (b === frame.main ? 1 : 0))
  ctx.save()
  ctx.globalAlpha *= alpha
  for (const sample of ordered) {
    const label = displayName(sample.name)
    if (!label) continue
    const { x, y } = projectPoint(vp, sample.head)
    if (x < -size || x > w + size || y < -size || y > h + size) continue
    const fontSize = unit * 0.047
    setFont(ctx, fontSize, '800', FONT)
    const width = ctx.measureText(label).width
    let tx = x + size * 0.63
    if (tx + width > w - unit * 0.012) tx = x - size * 0.63 - width
    shadowText(ctx, label, tx, y + fontSize * 0.34, { blur: unit * 0.012 })
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ 片尾 */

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

/** 片尾：深海军蓝收官横条，用峰值等级色点睛；ACE 台账在横条上方展开 */
function drawTailRibbon(ctx, w, h, frame, tail, { icons = {}, angle = 0 } = {}) {
  const alpha = frame.tail01
  if (alpha <= 0.01) return
  const unit = Math.min(w, h)
  const ribbonH = unit * 0.128
  const y = h - ribbonH - unit * 0.018
  const peak = tail && tail.peak
  const accent = peak ? levelOf(peak.intensity).color : F13_STYLE.accent

  ctx.save()
  ctx.globalAlpha *= alpha

  const ledger = tail && tail.ledger
  if (ledger && ledger.rows.length) {
    const rows = ledger.rows.slice(-6)
    const lineH = unit * 0.032
    const x = w * 0.045
    const headerY = y - unit * 0.022 - rows.length * lineH
    const panel = ctx.createLinearGradient(0, headerY - unit * 0.035, 0, y)
    panel.addColorStop(0, 'rgba(4, 12, 30, 0)')
    panel.addColorStop(0.25, 'rgba(4, 12, 30, 0.72)')
    panel.addColorStop(1, 'rgba(4, 12, 30, 0.88)')
    ctx.fillStyle = panel
    ctx.fillRect(0, headerY - unit * 0.035, w * 0.36, y - headerY + unit * 0.035)
    setFont(ctx, unit * 0.023, '800', FONT)
    shadowText(ctx, `ACE LEDGER · ${frame.cal ? frame.cal.year : ''}`, x, headerY, { color: F13_STYLE.accent })
    setFont(ctx, unit * 0.025, '600', FONT)
    let ry = headerY
    for (const row of rows) {
      ry += lineH
      shadowText(ctx, `${String(row.name).toUpperCase()}   ${row.ace.toFixed(2)}   →   ${row.cumulative.toFixed(2)}`, x, ry, {
        alpha: 0.94,
      })
    }
  }

  const grad = ctx.createLinearGradient(0, y, 0, y + ribbonH)
  grad.addColorStop(0, 'rgba(10, 29, 58, 0.96)')
  grad.addColorStop(1, 'rgba(3, 10, 26, 0.985)')
  ctx.fillStyle = grad
  ctx.fillRect(0, y, w, ribbonH)
  ctx.strokeStyle = hexAlpha(accent, 0.76)
  ctx.lineWidth = Math.max(1.2, unit * 0.0024)
  ctx.beginPath()
  ctx.moveTo(0, y)
  ctx.lineTo(w, y)
  ctx.stroke()
  ctx.fillStyle = accent
  ctx.fillRect(unit * 0.03, y + unit * 0.021, unit * 0.005, ribbonH - unit * 0.042)

  if (peak && peak.text) {
    if (icons && icons[peak.intensity]) {
      drawStormIcon(ctx, {
        x: w * 0.077, y: y + ribbonH * 0.51, size: unit * 0.137, angle, key: peak.intensity, alpha: 1, icons,
      })
    }
    setFont(ctx, unit * 0.032, '900', FONT)
    shadowText(ctx, `SEASON PEAK · ${String(peak.name).toUpperCase()}`, w * 0.12, y + ribbonH * 0.38, { color: accent })
    setFont(ctx, unit * 0.026, '700', FONT)
    shadowText(ctx, peak.text, w * 0.12, y + ribbonH * 0.69, { alpha: 0.96 })
  }
  if (ledger) {
    setFont(ctx, unit * 0.022, '700', FONT)
    shadowText(ctx, 'TOTAL ACE', w * 0.955, y + ribbonH * 0.33, { align: 'right', color: F13_STYLE.subText })
    setFont(ctx, unit * 0.052, '900', FONT)
    shadowText(ctx, ledger.total.toFixed(2), w * 0.955, y + ribbonH * 0.73, { align: 'right', color: F13_STYLE.barYellow })
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ 主入口 */

/**
 * 渲染一帧。
 *   ctx / width / height  目标 2D 上下文与画布像素
 *   frame      seasonFrame() 的返回值
 *   viewFrame  fitBounds() 的返回值（centerLon/centerLat/spanLon/spanLat）
 *   basemap    loadBasemap() 的返回值（可为 null，只有经纬网）
 *   satelliteImage  background.acquire/ensure 的 Image（可为 null，退回矢量底图）
 *   places     loadPlaces() 的城市名数组
 *   baseCanvas 已烘焙的底图（预览/导出缓存；传入时不再重画卫星图与城市名）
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
  places = [],
  baseCanvas = null,
  icons = {},
  tail = null,
  frameIndex = 0,
  fps = F13_FPS_OPTIONS[1],
  spinOffset = 0,
}) {
  const vp = viewportFromFrame(viewFrame, width, height)
  const unit = Math.min(width, height)

  ctx.save()
  if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, width, height)
  else drawF13Base(ctx, vp, basemap, { satelliteImage, places })

  const active = new Set(frame.samples || [])
  const tracks = frame.tracks || []
  for (const sample of tracks) if (!active.has(sample)) drawStormTrack(ctx, vp, sample, unit)
  for (const sample of tracks) if (active.has(sample)) drawStormTrack(ctx, vp, sample, unit, { active: true })

  // 图标：主气旋画在最上层；主体逐帧旋转，等级字保持正向
  const size = unit * ICON_SIZE
  const angle = spinOffset + (frameIndex / Math.max(1, fps)) * ICON_ROTATION.stormDegPerFrame * ICON_ROTATION.fps
  const ordered = [...(frame.samples || [])].sort((a, b) => (a === frame.main ? 1 : 0) - (b === frame.main ? 1 : 0))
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

  drawIconLabels(ctx, vp, frame)
  drawDateRing(ctx, width, height, frame)
  drawAceBar(ctx, width, height, frame, tail ? aceScaleFor(tail) : 0)
  drawAceTicker(ctx, width, height, frame)
  drawActiveCard(ctx, width, height, frame, icons, angle)
  drawTailRibbon(ctx, width, height, frame, tail, { icons, angle })
  ctx.restore()
}

/** 供 UI 复用的视角换算（与 renderF13Frame 内部一致）；viewFrame 为空时给出全球取景 */
export function viewportFromFrame(viewFrame, width, height) {
  const frame = viewFrame || {
    centerLon: 0,
    centerLat: 12,
    spanLon: 360,
    spanLat: 360 / Math.max(1e-6, width / Math.max(1, height)),
  }
  const vf = viewFromFrame(frame, width, height)
  return createViewport({
    width,
    height,
    centerLon: frame.centerLon,
    centerLat: frame.centerLat,
    scale: vf.scale,
    uiScale: height,
  })
}
