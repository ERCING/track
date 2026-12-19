/**
 * ATCF b-deck（BEST track）格式的读写。
 *
 * 每行一条记录，逗号分隔，定宽右对齐。本工具只取用时间、经纬度、风速、气压与系统性质，
 * 风圈数据（34/50/64 节四象限半径）按要求忽略：读入时丢弃，写出时一律填 0。
 *
 *   AL, 14, 2024100418,   , BEST,   0, 210N,  946W,  30, 1009, LO,   0,    ,  ...  ,     MILTON, X,
 *    ^   ^     ^          ^    ^     ^    ^       ^       ^     ^     ^    ^
 *  洋区 编号 时间      技术号 BEST  时效  纬度    经度   风速  气压  性质  风圈阈值
 *
 * 注意：同一时次常因风圈阈值（34/50/64）不同而重复出现多行，属于同一条报点，
 * 解析时按「洋区 + 编号 + 年份 + 时次」去重，只保留首次出现的一条。
 */

import { createPoint, intensityFromWind } from './storm.js'
import { newId } from './project.js'

/** ATCF 状态码 → 本工具的系统性质 */
const STATUS_TO_TYPE = {
  TD: 'TC',
  TS: 'TC',
  TY: 'TC',
  HU: 'TC',
  TC: 'TC',
  ST: 'TC',
  HR: 'TC',
  SD: 'ST',
  SS: 'ST',
  EX: 'EX',
  ET: 'EX',
  DB: 'DB',
  WV: 'DB',
  MD: 'DB',
  LO: 'LO',
  PT: 'LO',
  IN: 'LO',
}

/** 大西洋与东北太平洋用 Hurricane，其余洋区用 Typhoon */
const HURRICANE_BASINS = new Set(['AL', 'EP', 'CP'])

/** 风圈阈值之后到风暴名之前的固定字段（顺序与宽度对齐参考文件） */
const RADII_BLOCK = [
  ['0', 4],
  ['', 4],
  ['0', 5],
  ['0', 5],
  ['0', 5],
  ['0', 5],
  ['0', 5],
  ['0', 5],
  ['0', 4],
  ['0', 4],
  ['0', 4],
  ['L', 4],
  ['0', 4],
  ['', 4],
  ['0', 4],
  ['0', 4],
]

function pad(text, width) {
  return String(text ?? '').padStart(width)
}

function toNumber(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

/** '210N' / '946W' → 21 / -94.6；无法识别时返回 null */
function parseCoord(raw) {
  const m = /^(\d+)\s*([NSEW])$/i.exec(String(raw ?? '').trim())
  if (!m) return null
  const value = Number(m[1]) / 10
  if (!Number.isFinite(value)) return null
  const hemi = m[2].toUpperCase()
  return hemi === 'S' || hemi === 'W' ? -value : value
}

function formatCoord(value, positive, negative, width) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''.padStart(width)
  const hemi = number < 0 ? negative : positive
  return pad(`${Math.round(Math.abs(number) * 10)}${hemi}`, width)
}

/** '2024100418' → '2024-10-04T18:00' */
function bdeckToIso(raw) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(String(raw ?? '').trim())
  if (!m) return null
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:00`
}

/** '2024-10-04T18:00' → '2024100418' */
function isoToBdeck(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})/.exec(String(value ?? ''))
  if (!m) return null
  return `${m[1]}${m[2]}${m[3]}${m[4]}`
}

/** 没有携带洋区信息时，按经纬度推断 */
function basinFor(lat, lon) {
  if (lat < 0) return 'SH'
  if (lon >= 100) return 'WP'
  if (lon >= 30) return 'IO'
  if (lon >= -100) return 'AL'
  if (lon >= -140) return 'EP'
  return 'CP'
}

/** 性质 + 强度 → ATCF 状态码 */
function statusFor(point, basin) {
  const { type, intensity } = point
  if (type === 'ST') return intensity === 'TD' ? 'SD' : 'SS'
  if (type === 'EX') return 'EX'
  if (type === 'DB') return 'DB'
  if (type === 'LO') return 'LO'
  if (intensity === 'TS') return 'TS'
  if (intensity === 'TD' || intensity === 'UN') return 'TD'
  if (HURRICANE_BASINS.has(basin)) return 'HU'
  return intensity === 'C5' ? 'ST' : 'TY'
}

/**
 * 解析 b-deck 文本。
 * 返回 { storms, skipped, nonBest, duplicates, conflicts, unknownStatus }：
 *   skipped    无法识别的行数
 *   nonBest    技术列不是 BEST 的行数（预报/分析行不导入）
 *   duplicates 同时次重复行数（风圈阈值不同导致，只保留先出现的一行）
 *   conflicts  同时次但数值不一致的重复行，逐条记录保留值与丢弃值
 */
export function parseBdeck(text) {
  const groups = new Map()
  const unknownStatus = new Set()
  const conflicts = []
  let skipped = 0
  let nonBest = 0
  let duplicates = 0

  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const fields = line.split(',')
    if (fields.length < 11) {
      skipped += 1
      continue
    }
    // 只取 BEST 行；CARQ / OFCL 等预报行不是实况报点
    const tech = fields[4].trim().toUpperCase()
    if (tech && tech !== 'BEST') {
      nonBest += 1
      continue
    }

    const time = bdeckToIso(fields[2])
    const lat = parseCoord(fields[6])
    const lon = parseCoord(fields[7])
    if (!time || lat === null || lon === null) {
      skipped += 1
      continue
    }

    const basin = fields[0].trim().toUpperCase() || 'AL'
    const number = fields[1].trim()
    const status = fields[10].trim().toUpperCase()
    if (status && !STATUS_TO_TYPE[status]) unknownStatus.add(status)

    const season = time.slice(0, 4)
    const key = `${basin}/${number}/${season}`
    let group = groups.get(key)
    if (!group) {
      group = { basin, number, season, name: '', points: new Map() }
      groups.set(key, group)
    }

    // 风暴名只在首个完整记录里出现
    const label = (fields[27] || '').trim()
    if (label) group.name = label

    // 同一时次的多行（风圈阈值不同）视为同一条报点
    const wind = toNumber(fields[8])
    const pressure = toNumber(fields[9])
    const type = STATUS_TO_TYPE[status] || 'TC'
    const existing = group.points.get(time)
    if (existing) {
      duplicates += 1
      if (
        lat !== existing.lat ||
        lon !== existing.lon ||
        wind !== existing.wind ||
        pressure !== existing.pressure ||
        type !== existing.type
      ) {
        conflicts.push({
          basin,
          number,
          season,
          time,
          kept: { lat: existing.lat, lon: existing.lon, wind: existing.wind, pressure: existing.pressure, type: existing.type },
          dropped: { lat, lon, wind, pressure, type },
        })
      }
      continue
    }

    group.points.set(
      time,
      createPoint({
        lat,
        lon,
        time,
        type,
        intensity: intensityFromWind(wind) || 'UN',
        pressure,
        wind,
      }),
    )
  }

  const storms = [...groups.values()].map((group) => ({
    id: newId('s'),
    name: group.name,
    season: group.season,
    basin: group.basin,
    number: group.number,
    points: [...group.points.values()].sort((a, b) => a.time.localeCompare(b.time)),
  }))

  return { storms, skipped, nonBest, duplicates, conflicts, unknownStatus: [...unknownStatus] }
}

/**
 * 序列化为 b-deck 文本。风圈一律写 0（表示无数据），风暴名写在每条路径的首行。
 * 返回 { text, skipped }，skipped 为因缺少时间而无法写出的报点数。
 */
export function formatBdeck(storms) {
  const lines = []
  let skipped = 0

  storms.forEach((storm, index) => {
    const points = [...storm.points].sort((a, b) => a.time.localeCompare(b.time))
    if (!points.length) return

    const basin = (storm.basin || basinFor(points[0].lat, points[0].lon)).toUpperCase()
    const number = String(storm.number || index + 1)
    const name = String(storm.name || '').toUpperCase()

    points.forEach((point, pointIndex) => {
      const time = isoToBdeck(point.time)
      if (!time) {
        skipped += 1
        return
      }
      const fields = [
        pad(basin, 2),
        pad(number, 3),
        pad(time, 11),
        pad('', 3),
        pad('BEST', 5),
        pad('0', 4),
        formatCoord(point.lat, 'N', 'S', 5),
        formatCoord(point.lon, 'E', 'W', 6),
        pad(point.wind == null ? 0 : Math.round(point.wind), 4),
        pad(point.pressure == null ? 0 : Math.round(point.pressure), 5),
        pad(statusFor(point, basin), 3),
        ...RADII_BLOCK.map(([value, width]) => pad(value, width)),
        pad(pointIndex === 0 ? name : '', 11),
        pad('X', 2),
        '',
      ]
      lines.push(fields.join(','))
    })
  })

  return { text: lines.length ? `${lines.join('\r\n')}\r\n` : '', skipped }
}
