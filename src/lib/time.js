/**
 * 时间字段统一使用「不含时区的 ISO 片段」存储：'YYYY-MM-DDTHH:00'，语义为 UTC。
 * 这样在 JSON、CSV、界面上都不需要处理本地时区与夏令时。
 */

export function pad2(n) {
  return String(n).padStart(2, '0')
}

export function toIsoNaive(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}:00`
}

export function makeTime(dateStr, hour) {
  return `${dateStr}T${pad2(hour)}:00`
}

export function splitTime(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})/.exec(value || '')
  if (!m) return { date: '', hour: 0 }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, hour: Number(m[4]) }
}

export function parseTime(value) {
  const d = new Date(`${value}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

export function addHours(value, hours) {
  const d = parseTime(value)
  if (!d) return value
  d.setUTCHours(d.getUTCHours() + hours)
  return toIsoNaive(d)
}

/** 最近的 00/06/12/18 UTC 时次，作为首个报点的默认时间 */
export function latestSynopticTime() {
  const now = new Date()
  const hour = Math.floor(now.getUTCHours() / 6) * 6
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour))
  return toIsoNaive(d)
}

/** '09-10 06Z' */
export function formatTimeShort(value) {
  const { date, hour } = splitTime(value)
  return date ? `${date.slice(5)} ${pad2(hour)}Z` : '—'
}

/** '2026-09-10 06:00 UTC' */
export function formatTimeFull(value) {
  const { date, hour } = splitTime(value)
  return date ? `${date} ${pad2(hour)}:00 UTC` : '—'
}
