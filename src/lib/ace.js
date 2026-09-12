/**
 * ACE（累积气旋能量，Accumulated Cyclone Energy）。
 *
 * 口径：只统计 6 小时正报时次（00/06/12/18 UTC）、热带性质（TC）且强度为 TS ~ C5、
 * 风速 ≥ 35 kt 的报点，把每个报点的风速（kt）平方后求和，再除以 10⁴。
 * 因此 ACE 的单位是 10⁴ kt²，例如 1.5 表示 1.5 × 10⁴ kt²。
 */

export const ACE_WIND_THRESHOLD = 35
const ACE_DIVISOR = 10000

/** 计入 ACE 的强度等级：热带风暴及以上（热带低压 TD、强度未知 UN 不计） */
const ACE_INTENSITIES = new Set(['TS', 'C1', 'C2', 'C3', 'C4', 'C5'])

/** 报点时间的整点小时数；时间缺失时返回 null（无法判断是否为 6 小时正报） */
function synopticHour(time) {
  const m = /T(\d{2})/.exec(String(time || ''))
  if (!m) return null
  return Number(m[1])
}

/** 单个报点的 ACE 贡献；非 6 小时正报、非热带性质、强度不足或风速 < 35 kt 记 0 */
function pointAce(point) {
  if (!point || point.type !== 'TC') return 0
  if (!ACE_INTENSITIES.has(point.intensity)) return 0
  const hour = synopticHour(point.time)
  if (hour === null || hour % 6 !== 0) return 0
  const wind = Number(point.wind)
  if (!Number.isFinite(wind) || wind < ACE_WIND_THRESHOLD) return 0
  return (wind * wind) / ACE_DIVISOR
}

/** 单条路径的 ACE */
export function stormAce(storm) {
  const points = storm?.points || []
  let ace = 0
  for (const point of points) ace += pointAce(point)
  return ace
}

/** 全部路径的 ACE 合计 */
export function totalAce(storms) {
  return (storms || []).reduce((sum, storm) => sum + stormAce(storm), 0)
}

/** ACE 显示格式：保留至多 4 位小数并去掉多余的 0 */
export function formatAce(value) {
  if (!Number.isFinite(value)) return '—'
  return String(Math.round(value * 10000) / 10000)
}
