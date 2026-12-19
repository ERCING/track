/**
 * 路径动画的时间轴与逐帧采样（纯函数，不依赖 DOM，node:test 可直接测）。
 *
 * 约定：
 *   - 时间统一用毫秒时间戳。报点的 time 是 'YYYY-MM-DDTHH:mm' 形式的 UTC 时间（无时区后缀），
 *     这里按 UTC 解析，避免受运行环境的时区影响。
 *   - 「t 时刻的场景」= 尚未开始的路径不画；已开始的路径只保留 time ≤ t 的报点，末尾再补一个
 *     按时间线性插值的头点（经纬度 / 风速 / 气压插值，强度与系统性质沿用前一个报点）。
 *     跨 180° 经线时按较短一侧插值。
 *   - 播放节奏由 hoursPerSecond 决定：1 秒真实时间 = 多少小时的风暴生命史。
 *     开头先停留 leadHold 秒（起点定格），播到 end 后再停留 tailHold 秒。
 */

export const ANIMATION_DEFAULTS = {
  fps: 30,
  hoursPerSecond: 6,
  leadHold: 0.6,
  tailHold: 2.0,
}

export const SPEED_OPTIONS = [3, 6, 12, 24]
export const FPS_OPTIONS = [24, 30, 60]
export const WIDTH_OPTIONS = [1280, 1920]

const ISO_HEAD = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2}))?)?/

/** 'YYYY-MM-DDTHH:mm' → UTC 毫秒时间戳；解析不了返回 null */
export function parseTimeMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const m = ISO_HEAD.exec(String(value ?? '').trim())
  if (!m) return null
  const ms = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    m[4] === undefined ? 0 : Number(m[4]),
    m[5] === undefined ? 0 : Number(m[5]),
  )
  return Number.isFinite(ms) ? ms : null
}

const pad2 = (n) => String(n).padStart(2, '0')

/** 毫秒时间戳 → 'YYYY-MM-DD HH:mm'（UTC） */
export function formatTimeMs(ms) {
  if (!Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  return (
    `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ` +
    `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
  )
}

/** 整个动画的时间范围（所有路径报点时间的最小 / 最大值）。没有任何可用的时间 → null */
export function buildTimeline(storms) {
  let start = Infinity
  let end = -Infinity
  for (const storm of storms || []) {
    for (const point of storm.points || []) {
      const t = parseTimeMs(point.time)
      if (t === null) continue
      if (t < start) start = t
      if (t > end) end = t
    }
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { start, end, spanHours: (end - start) / 3600000 }
}

const lerp = (a, b, f) => a + (b - a) * f

/** 两端都有数值才插值；缺测时沿用前一个值（不编造数据） */
function lerpOptional(a, b, f) {
  if (a == null || b == null) return a
  if (!Number.isFinite(a) || !Number.isFinite(b)) return a
  return lerp(a, b, f)
}

/** 经度沿较短一侧插值，并归一化到 (-180, 180] */
function lerpLon(a, b, f) {
  let d = b - a
  if (d > 180) d -= 360
  if (d < -180) d += 360
  let lon = a + d * f
  while (lon > 180) lon -= 360
  while (lon <= -180) lon += 360
  return lon
}

/** t 时刻单条路径的「已发生部分」；还没开始返回 null */
export function stormAtTime(storm, ms) {
  const pts = storm.points || []
  if (!pts.length) return null
  const visible = []
  let lastT = -Infinity
  let lastPoint = null
  let nextT = Infinity
  let nextPoint = null
  for (const p of pts) {
    const tk = parseTimeMs(p.time)
    if (tk === null) continue
    if (tk <= ms) {
      visible.push(p)
      if (tk >= lastT) {
        lastT = tk
        lastPoint = p
      }
    } else if (tk < nextT) {
      nextT = tk
      nextPoint = p
    }
  }
  if (!lastPoint) return null
  if (!nextPoint) return { ...storm, points: visible }
  const f = (ms - lastT) / (nextT - lastT)
  if (f <= 0) return { ...storm, points: visible }
  const a = lastPoint
  const b = nextPoint
  const head = {
    ...a,
    id: `${a.id || 'p'}::head`,
    lat: lerp(a.lat, b.lat, f),
    lon: lerpLon(a.lon, b.lon, f),
    wind: lerpOptional(a.wind, b.wind, f),
    pressure: lerpOptional(a.pressure, b.pressure, f),
    animHead: true,
    animTime: ms,
  }
  return { ...storm, points: [...visible, head] }
}

/** t 时刻的场景：哪些路径已经开始、各自画到第几个报点 */
export function sceneAtTime(storms, ms) {
  const out = []
  for (const storm of storms || []) {
    const sampled = stormAtTime(storm, ms)
    if (sampled) out.push(sampled)
  }
  return out
}

/** 播完整个时间轴需要的秒数（含首尾停留） */
export function durationSeconds(timeline, hoursPerSecond = ANIMATION_DEFAULTS.hoursPerSecond, opts = {}) {
  if (!timeline) return 0
  const leadHold = opts.leadHold ?? ANIMATION_DEFAULTS.leadHold
  const tailHold = opts.tailHold ?? ANIMATION_DEFAULTS.tailHold
  return leadHold + timeline.spanHours / hoursPerSecond + tailHold
}

/**
 * 动画播到第 elapsed 秒（真实时间）时，对应的风暴时刻（毫秒时间戳）。
 * 开头 leadHold 内定格在 start；结束 tailHold 内定格在 end。
 */
export function timeAtElapsed(timeline, elapsed, hoursPerSecond = ANIMATION_DEFAULTS.hoursPerSecond, opts = {}) {
  if (!timeline) return null
  const leadHold = opts.leadHold ?? ANIMATION_DEFAULTS.leadHold
  const tailHold = opts.tailHold ?? ANIMATION_DEFAULTS.tailHold
  if (!Number.isFinite(elapsed) || elapsed <= leadHold) return timeline.start
  const span = timeline.end - timeline.start
  const progressMs = (elapsed - leadHold) * hoursPerSecond * 3600000
  return Math.min(timeline.end, timeline.start + Math.min(span, progressMs))
}

/** 播放到第 elapsed 秒时是否已经播完（含片尾停留） */
export function isFinished(timeline, elapsed, hoursPerSecond = ANIMATION_DEFAULTS.hoursPerSecond, opts = {}) {
  if (!timeline) return true
  return elapsed >= durationSeconds(timeline, hoursPerSecond, opts)
}

/** 给定已播秒数，直接拿到这一帧的场景 */
export function sceneAtElapsed(storms, timeline, elapsed, hoursPerSecond = ANIMATION_DEFAULTS.hoursPerSecond, opts = {}) {
  const ms = timeAtElapsed(timeline, elapsed, hoursPerSecond, opts)
  return ms === null ? [] : sceneAtTime(storms, ms)
}

/** 时间轴上当前时刻的百分比 0–100（用于进度条） */
export function progressPercent(timeline, ms) {
  if (!timeline || timeline.end <= timeline.start) return 0
  const p = ((ms - timeline.start) / (timeline.end - timeline.start)) * 100
  return Math.max(0, Math.min(100, p))
}
