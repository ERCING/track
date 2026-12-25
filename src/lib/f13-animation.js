/**
 * F13 风格「气旋季」动画的纯逻辑层（不依赖 DOM，node:test 可直接测）。
 *
 * 与 animation.js（单条路径的进度式回放）的区别：这里把所有路径放进同一条**季节时间轴**，
 * 在任意真实时刻 t 一次性算出整帧需要的全部状态——日期、当前活跃的气旋、各自拖出的尾迹、
 * 强度平滑过渡、累计 ACE、取景范围——由 components/F13AnimationPanel.jsx 只负责把这些状态画出来。
 *
 * 时间轴由季节主轴和片头/片尾两段停留拼成：
 *   片头（leadHold）        首帧定格，先交代第一场气旋与日期
 *   主轴（mainDuration）    从本季首个报点线性推进到最后一个报点；每天的成片时长由
 *                          daySeconds 决定（主轴 = 实际跨度 × daySeconds，再按帧长取整）
 *   片尾（tailHold）        季节末帧定格，峰值摘要与 ACE 台账淡入
 *
 * 多条路径并存时，帧里最多有 maxActive 条「活跃」路径带图标移动（包括低压、扰动与
 * 温带残余）；所有已经开始的路径都以强度分色的轨迹留在图上，直到本季结束。
 *
 * 经度约定：数据里的经度可能是 -180..180，也可能是 0..360（例如 190 = 170°W），
 * 本模块一律先换算成 0..360 的「铺平」值再比较，最后交给 draw.js 的 wrapLon 投影。
 */

import { buildTimeline, parseTimeMs, sceneAtTime } from './animation.js'
import { ICON_LEVELS, iconKeyFor } from './storm-icons.js'
import { normalizeLon } from './projection.js'

/** 帧率候选（导出用；预览跟随屏幕刷新） */
export const F13_FPS_OPTIONS = [24, 30, 60]

/** 导出尺寸候选（16:9，均为偶数，便于编码器对齐） */
export const F13_SIZE_OPTIONS = [
  { width: 1280, height: 720, label: '720p' },
  { width: 1920, height: 1080, label: '1080p' },
]

/**
 * 节奏候选：1 天风暴时间对应多少秒成片。
 * 时间轴只覆盖本季实际有报点的时段（不再空转整年），默认 2.4 秒/天时，
 * 一场十天左右的气旋约占 24 秒，半年的洋区风季约六分钟，接近参考成片的观看节奏。
 */
export const F13_TEMPO_OPTIONS = [
  { daySeconds: 4.8, label: '慢速' },
  { daySeconds: 2.4, label: '标准' },
  { daySeconds: 1.2, label: '快速' },
]

export const F13_DEFAULTS = {
  leadHold: 1.0,
  tailHold: 3.0,
  /** 每个活跃气旋在成片里占据的半径（占短边的比例） */
  iconRadius: 0.085,
  /** 尾迹向前回溯的小时数 */
  tailWindowHours: 18,
  /** 报点之间的最大间隔：超过它就不再把空缺时段画成直线 */
  maxGapHours: 24,
  fps: 30,
  daySeconds: 2.4,
  width: 1920,
  height: 1080,
  /** 同时出现在画面上的活跃气旋上限（参考片会同时保留多个扰动、低压与命名风暴） */
  maxActive: 6,
  /** 已经结束的路径图标在成片里再保留多少小时；轨迹本身整季保留 */
  holdHours: 36,
}

export const F13_BASINS = [
  { key: 'AUTO', label: '自动（跟随路径）' },
  { key: 'ALL', label: '全球' },
  { key: 'WP', label: '西北太平洋' },
  { key: 'EP', label: '东北太平洋' },
  { key: 'NA', label: '北大西洋' },
  { key: 'NI', label: '北印度洋' },
  { key: 'SI', label: '南印度洋' },
  { key: 'SP', label: '南太平洋' },
]

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const MONTH_KEYS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
]
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** 等级 → 小数强度，用于图标等级、发光强度在报点之间平滑过渡 */
const INTENSITY_RANK = { TD: 0, TS: 1, C1: 2, C2: 3, C3: 4, C4: 5, C5: 6 }
const RANK_INTENSITY = ['TD', 'TS', 'C1', 'C2', 'C3', 'C4', 'C5']

/** 峰值摘要用的单位换算 */
const KT_TO_MPH = 1.15078
const KT_TO_KPH = 1.852
const MB_TO_INHG = 0.02953

export const ACE_DIVISOR = 10000
/** 经度跨度比较的容差：铺平后的弧长可能带浮点误差（如 138.90000000000009） */
const LON_SPAN_EPS = 1e-6

/* ------------------------------------------------------------------ 基础工具 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const lerp = (a, b, f) => a + (b - a) * f

export function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

/** 把任意经度写法铺平到 [0, 360) */
export function flattenLon(lon) {
  if (!Number.isFinite(lon)) return lon
  // 取模后再收掉浮点尾巴：多数负经度（如 -94.6 + 360）会算出 265.40000000000003
  const value = ((lon % 360) + 360) % 360
  const snapped = Math.round(value * 1e9) / 1e9
  return snapped >= 360 ? 0 : snapped
}

/** 角度差归一到 (-180, 180] */
export function normalizeDelta(delta) {
  let d = delta
  while (d > 180) d -= 360
  while (d <= -180) d += 360
  return d
}

/** 某年某月（0 起）的天数 */
export function monthLength(year, month) {
  if (month === 1 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0)) return 29
  return MONTH_DAYS[month]
}

/**
 * 本季的播放窗口：从第一条有效报点到最后一个有效报点。
 * 旧实现把首尾年份的 1 月 1 日之间全部铺进主轴，单条 20 天的路径也会空转一整年，
 * 混入另一风季后更会膨胀到数年；成片应只跟随实际有数据的时间段。
 */
export function seasonWindow(storms) {
  const timeline = buildTimeline(storms)
  if (!timeline) return null
  const startMs = timeline.start
  const endMs = timeline.end
  return {
    startYear: new Date(startMs).getUTCFullYear(),
    endYear: new Date(endMs).getUTCFullYear(),
    startMs,
    endMs,
    days: (endMs - startMs) / 86400000,
  }
}

/** 风暴所属风季：优先用数据里的 season，缺失时退回首个有效报点的年份 */
export function seasonKeyOf(storm) {
  const label = storm && storm.season != null ? String(storm.season).trim() : ''
  if (label) return label
  const prepared = preparedStorm(storm)
  return prepared.start === null ? '' : String(new Date(prepared.start).getUTCFullYear())
}

/**
 * 按风季分组，只保留至少有一个有效报点的路径。面板用它让用户选择要看哪一季，
 * 避免把不同年份的工程数据误当成同一条连续风季。
 */
export function groupStormsBySeason(storms) {
  const groups = new Map()
  for (const storm of storms || []) {
    const prepared = preparedStorm(storm)
    if (!prepared.entries.length) continue
    const key = seasonKeyOf(storm)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(storm)
  }
  return [...groups.entries()]
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .map(([key, list]) => ({ key, label: key, storms: list }))
}

/** 日期环用的日历信息 */
export function calendarInfo(ms) {
  const d = new Date(ms)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth()
  const day = d.getUTCDate()
  const len = monthLength(year, month)
  return {
    year,
    month,
    monthName: MONTHS[month],
    monthKey: MONTH_KEYS[month],
    day,
    monthLength: len,
    /** 本日在本月中已经走过的比例 0–1（日期环的填充弧） */
    dayFraction: day / len,
    /** 本日在一年中已经走过的比例 0–1 */
    yearFraction: (ms - Date.UTC(year, 0, 1)) / (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)),
  }
}

/* ------------------------------------------------------------------ 路径预处理 */

/** 预先把每条路径的报点按时间排好（带缓存，避免每帧重复解析时间串） */
const preparedCache = new WeakMap()

/** 单点 ACE：热带性质、TS 及以上、6 小时正报、风速 ≥ 35 kt 时记 wind² / 10⁴ */
function pointAce(point, t) {
  if ((point.type || 'TC') !== 'TC') return 0
  const rank = INTENSITY_RANK[point.intensity]
  if (rank === undefined || rank < 1) return 0
  if (new Date(t).getUTCHours() % 6 !== 0) return 0
  const wind = Number(point.wind)
  if (!Number.isFinite(wind) || wind < 35) return 0
  return (wind * wind) / ACE_DIVISOR
}

export function preparedStorm(storm) {
  const cached = preparedCache.get(storm)
  if (cached) return cached
  const entries = (storm.points || [])
    .map((point) => ({ point, t: parseTimeMs(point.time) }))
    .filter((item) => item.t !== null)
    .sort((a, b) => a.t - b.t)
  let cumulative = 0
  for (const entry of entries) {
    entry.ace = pointAce(entry.point, entry.t)
    cumulative += entry.ace
    entry.cumulative = cumulative
  }
  const prepared = {
    storm,
    entries,
    start: entries.length ? entries[0].t : null,
    end: entries.length ? entries[entries.length - 1].t : null,
    totalAce: cumulative,
    peakRank: entries.reduce((best, e) => Math.max(best, INTENSITY_RANK[e.point.intensity] ?? 0), -1),
  }
  preparedCache.set(storm, prepared)
  return prepared
}

/* ------------------------------------------------------------------ ACE */

/**
 * t 时刻该路径累计的 ACE。两点之间按强度权重（TS 以上为 1，否则 0）线性摊开，
 * 因此进度条在成片里是「逐渐长出来」的，而整季总和与 ace.js 的台账口径一致。
 */
export function aceAtTime(storm, ms) {
  const { entries } = preparedStorm(storm)
  if (!entries.length || ms <= entries[0].t) return 0
  let index = -1
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].t <= ms) index = i
    else break
  }
  if (index < 0) return 0
  const cur = entries[index]
  const next = entries[index + 1]
  if (!next) return cur.cumulative
  const span = next.t - cur.t
  if (span <= 0) return cur.cumulative
  const w0 = (INTENSITY_RANK[cur.point.intensity] ?? 0) >= 1 ? 1 : 0
  const w1 = (INTENSITY_RANK[next.point.intensity] ?? 0) >= 1 ? 1 : 0
  return cur.cumulative + (next.cumulative - cur.cumulative) * lerp(w0, w1, (ms - cur.t) / span)
}

/** 全部路径在 t 时刻的累计 ACE */
export function totalAceAt(storms, ms) {
  let sum = 0
  for (const storm of storms || []) sum += aceAtTime(storm, ms)
  return sum
}

/**
 * 片尾台账：一季里每条路径的 ACE（含结束时间），累计值递增。
 * 只列出 ace ≥ minAce 的路径（默认 0.0001，即至少有一次成台报点）。
 */
export function aceLedger(storms, { minAce = 0.0001 } = {}) {
  const rows = []
  for (const storm of storms || []) {
    const prepared = preparedStorm(storm)
    if (prepared.totalAce < minAce) continue
    rows.push({
      id: storm.id,
      name: storm.name || 'UNNAMED',
      ace: prepared.totalAce,
      end: prepared.end,
      peakRank: prepared.peakRank,
    })
  }
  rows.sort((a, b) => a.end - b.end)
  let running = 0
  for (const row of rows) {
    running += row.ace
    row.cumulative = running
  }
  return { rows, total: running }
}

/* ------------------------------------------------------------------ 取景 */

/** 取最短的环形增量（度），与 normalizeDelta 相同 */
function wrapDelta(delta) {
  return ((((delta + 180) % 360) + 360) % 360) - 180
}

/**
 * 单条路径的经纬度包围盒。经度会被铺平，再沿经度圈找最大的空档切开，
 * 结果是最短的那段弧——跨 180° 线的路径不会因此被拉成半个地球。
 * 返回的 minLon / maxLon 之间总是「不绕远路」的那一段，供 fitBounds 直接使用。
 */
export function stormBounds(storm) {
  let minLat = Infinity
  let maxLat = -Infinity
  const lons = []
  let prevLon = null
  for (const point of storm.points || []) {
    const lat = Number(point.lat)
    const lon = Number(point.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    // 按报点顺序累积经度：先铺平，再取最短增量，得到一条连续的经度游程
    if (prevLon === null) {
      prevLon = flattenLon(lon)
      lons.push(prevLon)
    } else {
      prevLon += wrapDelta(flattenLon(lon) - prevLon)
      lons.push(prevLon)
    }
  }
  if (!lons.length) return null
  const lo = Math.min(...lons)
  const hi = Math.max(...lons)
  const spanArc = hi - lo
  // 整季的路径是一条连续游程：占满 360° 时退回全球取景
  if (spanArc >= 360) return { minLat, maxLat, minLon: -180, maxLon: 180 }
  // 归一到「离原点最近的等价表示」，保持弧长的方向与长度
  const startLon = flattenLon(lo)
  return {
    minLat,
    maxLat,
    minLon: startLon,
    maxLon: Math.round((startLon + spanArc) * 1e9) / 1e9,
  }
}

/** 多个包围盒合并；每个框先各自铺平到 0..360 再取并集 */
export function unionBounds(list) {
  let out = null
  const finite = (v) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  for (const raw of list) {
    if (!raw) continue
    const minLat = finite(raw.minLat)
    const maxLat = finite(raw.maxLat)
    const minLon = finite(raw.minLon)
    const maxLon = finite(raw.maxLon)
    if (minLat === null || maxLat === null || minLon === null || maxLon === null) continue
    const lo = flattenLon(minLon)
    // 允许中央子午线向西回绕：铺平后的 hi 可以 > 360；全球框的 360° 跨度不能被取模成 0
    const rawDiff = maxLon - minLon
    const fullCircle = Math.abs(rawDiff) >= 360 - LON_SPAN_EPS
    const hi = lo + (fullCircle ? 360 : (((rawDiff % 360) + 360) % 360))
    if (!out) {
      out = { minLat, maxLat, minLon: lo, maxLon: hi }
    } else {
      out.minLat = Math.min(out.minLat, minLat)
      out.maxLat = Math.max(out.maxLat, maxLat)
      out.minLon = Math.min(out.minLon, lo)
      out.maxLon = Math.max(out.maxLon, hi)
    }
  }
  return out
}

/**
 * 洋区固定取景框（经度用 [west, east]，可以跨越 180°；东经写成正数，190 就是 170°W）。
 * 返回的是「未铺平」的度数，交给 fitBounds 时统一处理。
 */
export function basinFrame(key) {
  switch (String(key || '').toUpperCase()) {
    case 'WP':
      return { west: 100, east: 190, south: 0, north: 55 }
    case 'EP':
      return { west: -155, east: -80, south: 0, north: 40 }
    case 'NA':
      return { west: -100, east: 10, south: 0, north: 55 }
    case 'NI':
      return { west: 30, east: 110, south: 0, north: 35 }
    case 'SI':
      return { west: 20, east: 105, south: -40, north: 5 }
    case 'SP':
      return { west: 150, east: 240, south: -40, north: 0 }
    case 'ALL':
      return { west: -180, east: 180, south: -45, north: 55 }
    default:
      return null
  }
}

/** 洋区框 → 包围盒（交给 fitBounds / unionBounds） */
export function frameBounds(frame) {
  if (!frame) return null
  return { minLat: frame.south, maxLat: frame.north, minLon: frame.west, maxLon: frame.east }
}

/**
 * 取景：把 a、b 两个包围盒（可以为 null）按 viewAspect（画布宽/高）塞满。
 *   refLon —— 参考经度（可跨 180°），null 表示直接按最短弧段取景
 *   pad    —— 四周留白倍数
 *   minSpan —— 经纬跨度的下限（度），太短的路径不会被放大到失真
 * 返回 { centerLon（-180..180）, centerLat, spanLon, spanLat, lonMin, lonMax }，单位是度；
 * lonMin / lonMax 是铺平后的范围，投影时用 wrapLon 归一即可。
 */
export function fitBounds(a, b, viewAspect, { pad = 1.25, minSpan = 24, refLon = null } = {}) {
  const merged = unionBounds([a, b].filter(Boolean))
  if (!merged) {
    return { centerLon: 0, centerLat: 12, spanLon: 360, spanLat: 360 / viewAspect, lonMin: -180, lonMax: 180 }
  }
  const plainLo = flattenLon(merged.minLon)
  // 铺平后的原始跨度；>= 360 表示已经绕了一圈（全球取景）
  const rawWidth = merged.maxLon - merged.minLon
  const wrapPastEnd = merged.maxLon - 360
  const spanLonRaw = rawWidth >= 360 - LON_SPAN_EPS ? 360 : Math.max(rawWidth, wrapPastEnd - plainLo)
  // 原始范围的中心（铺平坐标系里）
  let center0 = plainLo + Math.min(rawWidth, 360) / 2
  if (refLon !== null && Number.isFinite(refLon) && spanLonRaw < 360) {
    // 中心按参考经度归位，使内容落在参考经度附近（跨 180° 的洋区不被拆成两段）
    center0 = refLon + normalizeDelta(center0 - refLon)
  }
  // 先按内容留白，再把较短的一边补到画布宽高比；返回的跨度就是最终可见跨度。
  const fitLon = spanLonRaw >= 360 ? 360 : Math.max(minSpan, spanLonRaw * pad)
  const fitLat = Math.max(minSpan, (merged.maxLat - merged.minLat) * pad)
  let spanLon = fitLon
  let spanLat = fitLat
  if (fitLon / fitLat < viewAspect) spanLon = fitLat * viewAspect
  else spanLat = fitLon / viewAspect
  if (spanLonRaw >= 360) {
    spanLon = 360
    spanLat = 360 / viewAspect
  }
  const centerLon = refLonNote(center0)
  // 16:9 下要装下 360° 经度，纬度可见跨度会超过 180°；此时必须对称居中于赤道，
  // 不能把倒置的上下界再交给 clamp（否则中心会跑到 -16°）。
  const latLimit = 85 - spanLat / 2
  const centerLat = latLimit <= 0 ? 0 : clamp((merged.maxLat + merged.minLat) / 2, -latLimit, latLimit)
  return {
    centerLon,
    centerLat,
    spanLon,
    spanLat,
    lonMin: centerLon - spanLon / 2,
    lonMax: centerLon + spanLon / 2,
  }
}

function refLonNote(centerLon) {
  let l = centerLon
  while (l > 180) l -= 360
  while (l <= -180) l += 360
  return l
}

/**
 * 视口参数 → createViewport 需要的 centerLon / centerLat / scale（像素/度）。
 * frame 的跨度已经是度数，直接 height/spanLat、width/spanLon 即可。
 * 旧实现又乘了弧度换算，把每度像素数缩到约 1/57，整幅画面被放大成一小块陆地。
 */
export function viewFromFrame(frame, width, height) {
  if (!frame) return null
  const scaleLat = height / Math.max(1e-9, frame.spanLat)
  const scaleLon = width / Math.max(1e-9, frame.spanLon)
  return { centerLon: frame.centerLon, centerLat: frame.centerLat, scale: Math.min(scaleLat, scaleLon) }
}

/** 取景框中心在屏幕上的像素坐标 */
export function frameCenterPixel(frame, width, height) {
  const vp = viewFromFrame(frame, width, height)
  if (!vp) return { x: width / 2, y: height / 2 }
  return {
    x: width / 2 + normalizeDelta(frame.centerLon - vp.centerLon) * vp.scale,
    y: height / 2 + (vp.centerLat - frame.centerLat) * vp.scale,
  }
}

/* ------------------------------------------------------------------ 活跃路径 */

/**
 * 挑选 t 时刻带图标的活跃路径。
 * 活跃 = 已经开始、尚未结束（结束后 holdHours 内仍算）。参考片里不仅显示命名风暴，
 * 扰动 L、低压 TD 与温带残余 EX 也都有自己的图标，因此不再用 TS 等级过滤。
 * 按最近一次报点时间从新到旧排序，取前 maxActive 条；两场风暴之间保留最近结束的一条。
 */
export function activeStorms(storms, ms, { maxActive = F13_DEFAULTS.maxActive, holdHours = F13_DEFAULTS.holdHours } = {}) {
  const holdMs = holdHours * 3600000
  const live = []
  let recentEnded = null
  let recentEndedAt = -Infinity
  for (const storm of storms || []) {
    const prepared = preparedStorm(storm)
    if (!prepared.entries.length || prepared.start > ms) continue
    if (prepared.end <= ms - holdMs) continue
    if (prepared.end <= ms) {
      if (prepared.end > recentEndedAt) {
        recentEndedAt = prepared.end
        recentEnded = storm
      }
      continue
    }
    let lastT = -Infinity
    let lastRank = 0
    for (const entry of prepared.entries) {
      if (entry.t > ms) break
      lastT = entry.t
      lastRank = Math.max(INTENSITY_RANK[entry.point.intensity] ?? 0, 0)
    }
    live.push({ storm, lastT, lastRank })
  }
  live.sort((a, b) => b.lastT - a.lastT || b.lastRank - a.lastRank)
  const picked = live.slice(0, Math.max(1, maxActive)).map((item) => item.storm)
  if (!picked.length && recentEnded) picked.push(recentEnded)
  return picked
}

/* ------------------------------------------------------------------ 采样 */

/**
 * t 时刻单条路径的完整状态：
 *   points   已经发生的报点（sceneAtTime 的截断 + 线性插值头点）
 *   head     最后一个位置
 *   rank     平滑过渡后的小数强度（0=TD，1..6=TS..C5）
 *   glide    等级交叉淡入：{ from, to, toNext }，toNext ∈ [0,1]
 *   trail    尾迹折线（跨部长间隔处插入 null 断开）
 *   bounds   到目前为止划过的包围盒
 *   fade     淡入程度 0..1（开始后 1 小时内淡入）
 */
export function sampleStorm(storm, ms, {
  tailWindowHours = F13_DEFAULTS.tailWindowHours,
  maxGapHours = F13_DEFAULTS.maxGapHours,
} = {}) {
  const prepared = preparedStorm(storm)
  if (!prepared.entries.length || prepared.start > ms) return null
  const scene = sceneAtTime([storm], ms)[0]
  if (!scene) return null
  const visible = scene.points

  // 头点上的数值全部来自 sceneAtTime（已按时间线性插值），这里只取用
  const headPoint = visible[visible.length - 1]
  const head = {
    lat: Number(headPoint.lat),
    lon: Number(headPoint.lon),
    time: headPoint.time,
    wind: headPoint.wind,
    pressure: headPoint.pressure,
    intensity: headPoint.intensity,
    type: headPoint.type || 'TC',
  }

  // 强度平滑：以头点之前的最后一个真实报点为中心，在它到下一个报点之间过渡
  let before = null
  let after = null
  for (let i = visible.length - 1; i >= 0; i--) {
    if (!visible[i].animHead) {
      before = visible[i]
      break
    }
  }
  const beforeT = before ? parseTimeMs(before.time) : prepared.start
  for (const entry of prepared.entries) {
    if (entry.t > (beforeT ?? -Infinity)) {
      after = entry
      break
    }
  }
  const rank0 = before ? (INTENSITY_RANK[before.intensity] ?? 0) : 0
  let rank = rank0
  let toNext = 0
  let fromKey = before ? iconKeyFor(before) : 'TD'
  let toKey = fromKey
  let iconKey = fromKey
  let intensity = RANK_INTENSITY[clamp(Math.round(rank), 0, 6)]
  if (after) {
    const span = after.t - beforeT
    const f = span > 0 ? clamp((ms - beforeT) / span, 0, 1) : 0
    const beforeType = before?.type || 'TC'
    const afterType = after.point.type || 'TC'
    if (beforeType === 'TC' && afterType === 'TC') {
      // 热带气旋内部：小数强度在相邻报点之间平滑，过半级时交叉淡入下一档图标
      const rank1 = INTENSITY_RANK[after.point.intensity] ?? 0
      rank = lerp(rank0, rank1, f)
      const floorRank = Math.floor(rank)
      const frac = rank - floorRank
      toNext = frac > 0.5 ? clamp((frac - 0.5) / 0.5, 0, 1) : 0
      fromKey = RANK_INTENSITY[clamp(floorRank, 0, 6)]
      toKey = floorRank >= 6 ? fromKey : RANK_INTENSITY[Math.min(6, floorRank + 1)]
      iconKey = toNext >= 0.5 ? toKey : fromKey
      intensity = RANK_INTENSITY[clamp(Math.round(rank), 0, 6)]
    } else {
      // 性质切换（扰动 L / 低压 / 副热带 / 温带 EX 等）：两枚真实图标按进度交叉淡入
      toKey = iconKeyFor(after.point)
      toNext = fromKey === toKey ? 0 : smoothstep(0.3, 0.7, f)
      iconKey = toNext >= 0.5 ? toKey : fromKey
    }
  }

  // 尾迹：从 tailStart 之前的那一个报点开始，到已经发生的最后一个报点为止
  const tailStart = ms - tailWindowHours * 3600000
  let firstIdx = 0
  for (let i = 0; i < visible.length; i++) {
    if (parseTimeMs(visible[i].time) >= tailStart) {
      firstIdx = Math.max(0, i - 1)
      break
    }
  }
  const trail = []
  let prevT = null
  for (const point of visible.slice(firstIdx)) {
    const t = point.animHead ? ms : parseTimeMs(point.time)
    if (t === null) continue
    if (prevT !== null && t - prevT > maxGapHours * 3600000) trail.push(null)
    trail.push({ lat: Number(point.lat), lon: Number(point.lon), t, head: Boolean(point.animHead) })
    prevT = t
  }

  return {
    id: storm.id,
    name: storm.name || 'UNNAMED',
    season: storm.season || '',
    storm,
    points: visible,
    head,
    intensity,
    iconKey,
    type: head.type,
    rank,
    rank01: clamp(rank / 6, 0, 1),
    glide: { from: fromKey, to: toKey, toNext },
    ace: aceAtTime(storm, ms),
    trail,
    bounds: stormBounds({ points: visible }),
    startedAt: prepared.start,
    endedAt: prepared.end,
    ended: prepared.end <= ms,
    fade: 1,
  }
}

/* ------------------------------------------------------------------ 季节时间轴 */

/** 主轴长度（秒）：季节天数 × daySeconds，再按帧长向上取整，保证片长与帧率错位不累计 */
export function mainDurationSeconds(days, daySeconds, fps = F13_DEFAULTS.fps) {
  if (!Number.isFinite(days) || days <= 0 || !Number.isFinite(daySeconds) || daySeconds <= 0) return 0
  const frame = 1 / Math.max(1, fps)
  return Math.max(frame, Math.ceil((days * daySeconds) / frame) * frame)
}

/**
 * 构建整条季节时间轴。没有可播放的报点 → null。
 *   daySeconds 每天成片时长；fps 决定主轴按帧取整的分辨率
 */
export function buildSeasonTimeline(storms, {
  fps = F13_DEFAULTS.fps,
  daySeconds = F13_DEFAULTS.daySeconds,
  leadHold = F13_DEFAULTS.leadHold,
  tailHold = F13_DEFAULTS.tailHold,
} = {}) {
  const timeline = buildTimeline(storms)
  const season = seasonWindow(storms)
  if (!timeline || !season) return null
  const mainDuration = mainDurationSeconds(season.days, daySeconds, fps)
  return {
    timeline,
    season,
    fps,
    daySeconds,
    leadHold,
    tailHold,
    mainDuration,
    duration: leadHold + mainDuration + tailHold,
    startMs: season.startMs,
    endMs: season.endMs,
    /** 每个真实秒推进多少毫秒的季节时间 */
    msPerSecond: (season.endMs - season.startMs) / Math.max(mainDuration, 1e-9),
  }
}

/** 播放到第 t 秒（真实时间）时对应的季节时刻 */
export function seasonTimeAt(season, t) {
  if (!season) return null
  const { leadHold, mainDuration, startMs, endMs } = season
  if (t <= leadHold) return startMs
  if (t >= leadHold + mainDuration) return endMs
  return startMs + (t - leadHold) * season.msPerSecond
}

/** 某个季节时刻在成片里位于第几秒（用于「跳到某场风暴」） */
export function elapsedAtSeasonTime(season, ms) {
  if (!season) return 0
  const f = clamp((ms - season.startMs) / (season.endMs - season.startMs), 0, 1)
  return season.leadHold + f * season.mainDuration
}

export function seasonFinished(season, t) {
  return !season || t >= season.duration
}

/**
 * 某一帧的全部状态。绘制层只消费它，不重复做任何时间计算。
 * lead01 片头淡入，title01 片尾装饰淡出，tail01 片尾摘要，ledger01 ACE 台账展开。
 */
export function seasonFrame(storms, season, t, options = {}) {
  const empty = {
    t, ms: null, cal: null, samples: [], tracks: [], main: null, ace: 0,
    lead01: 0, title01: 1, tail01: 0, ledger01: 0, ended: false,
  }
  if (!season) return empty
  const ms = seasonTimeAt(season, t)
  const cal = calendarInfo(ms)
  const active = new Set(activeStorms(storms, ms, options))
  const samples = []
  const tracks = []
  for (const storm of storms || []) {
    const prepared = preparedStorm(storm)
    if (!prepared.entries.length || prepared.start > ms) continue
    const sample = sampleStorm(storm, ms, options)
    if (!sample) continue
    // 每条已经开始的路径都留下完整已走轨迹；只有仍活跃的才带图标与标签。
    tracks.push(sample)
    if (active.has(storm)) samples.push(sample)
  }
  let main = null
  const score = (sample) => (['TC', 'ST'].includes(sample.head.type) ? sample.rank : -1)
  for (const sample of samples) {
    if (!main) main = sample
    else if (score(sample) > score(main)) main = sample
  }
  const tailStart = season.leadHold + season.mainDuration
  return {
    t,
    ms,
    cal,
    samples,
    tracks,
    main,
    ace: totalAceAt(storms, ms),
    // 片头是完整首帧的定格（不是从空白淡入），否则预览停在 0 秒时看不到任何 HUD。
    lead01: 1,
    title01: 1 - smoothstep(tailStart + 0.2, season.duration, t),
    tail01: smoothstep(tailStart, tailStart + 0.8, t),
    ledger01: smoothstep(tailStart, tailStart + 1.2, t),
    ended: seasonFinished(season, t),
  }
}

/* ------------------------------------------------------------------ 文案 */

const RANK_NAME = {
  TD: 'Tropical Depression', TS: 'Tropical Storm', C1: 'Category 1', C2: 'Category 2',
  C3: 'Category 3', C4: 'Category 4', C5: 'Category 5',
}

/** 当前帧里主气旋的状态文案（英文，与参考片一致） */
export function stormStatusLabel(sample) {
  if (!sample) return ''
  const parts = [RANK_NAME[sample.intensity] || sample.intensity]
  const wind = Number(sample.head.wind)
  if (Number.isFinite(wind)) parts.push(`${Math.round(wind)} kt`)
  const pressure = Number(sample.head.pressure)
  if (Number.isFinite(pressure) && pressure > 0) parts.push(`${Math.round(pressure)} mb`)
  return `${sample.name} · ${parts.join(' · ')}`
}

/** 一条路径的峰值摘要（片尾横条用） */
export function peakSummary(storm) {
  if (!storm) return null
  let best = null
  let bestRank = -1
  for (const point of storm.points || []) {
    const rank = INTENSITY_RANK[point.intensity] ?? -1
    const wind = Number(point.wind)
    if (!Number.isFinite(wind)) continue
    if (rank > bestRank || (rank === bestRank && best && wind > Number(best.wind))) {
      best = point
      bestRank = rank
    }
  }
  if (!best) return { name: storm.name || 'UNNAMED', text: '' }
  const wind = Number(best.wind)
  const pressure = Number(best.pressure)
  const mph = Math.round(wind * KT_TO_MPH)
  const kph = Math.round(wind * KT_TO_KPH)
  const mb = Number.isFinite(pressure) && pressure > 0 ? Math.round(pressure) : null
  const inhg = mb === null ? null : (mb * MB_TO_INHG).toFixed(2)
  const left = `${mph}mph${mb === null ? '' : ` ${mb}mb`}`
  const right = `${kph}kph${inhg === null ? '' : ` ${inhg}InHg`}`
  return {
    name: storm.name || 'UNNAMED',
    mph,
    kph,
    mb,
    intensity: best.intensity,
    text: `PEAK ESTIMATE: ${left} / ${right}`,
    at: best.time,
  }
}

/** 片尾摘要挑哪条路径：强度等级最高（同级比风速）的那条 */
export function pickSummaryStorm(storms) {
  let best = null
  let bestRank = 0
  let bestWind = -Infinity
  for (const storm of storms || []) {
    const prepared = preparedStorm(storm)
    let wind = -Infinity
    for (const entry of prepared.entries) wind = Math.max(wind, Number(entry.point.wind) || -Infinity)
    if (prepared.peakRank > bestRank || (prepared.peakRank === bestRank && wind > bestWind)) {
      bestRank = prepared.peakRank
      bestWind = wind
      best = storm
    }
  }
  return bestRank >= 1 ? best : null
}

/** 日期环的月份进度：本年在几月几日 → 0..1（用于环的柔光刻度） */
export function monthProgress(cal) {
  if (!cal) return 0
  return clamp((cal.month * 30 + (cal.day - 1)) / 365, 0, 1)
}

/** 显示用的月份 + 年份（日期环第二行） */
export function formatMonthDay(cal) {
  if (!cal) return ''
  return `${cal.monthName} ${pad2(cal.day)}`
}

/** 等级 → 图标配置（导出给绘制层取色） */
export function levelOf(iconKey) {
  return ICON_LEVELS[iconKey] || ICON_LEVELS.UN
}

export { INTENSITY_RANK, RANK_INTENSITY }
