import {
  INTENSITY_ORDER,
  TYPE_ORDER,
  intensityFromWind,
  intensityMeta,
  snapWind,
  typeMeta,
  windForIntensity,
} from './storm.js'

/**
 * 批量编辑表格的列定义与纯逻辑（与 React 解耦，便于单测）。
 * 约定：风速是强度的第一来源——风速非空时强度由风速反推；
 * 风速留空时，强度取用户在「强度」列里选的值。
 */

/** 可编辑列定义：parse 把文本转成存进数据的值，format 反向显示 */
export const GRID_COLS = [
  {
    key: 'time',
    label: '时间(UTC)',
    width: 132,
    align: 'left',
    parse: (text) => (/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(text.trim()) ? text.trim() : null),
    format: (point) => point.time || '',
  },
  { key: 'lat', label: '纬度', width: 68, align: 'right', parse: toNumberOrNull, format: (p) => String(p.lat) },
  { key: 'lon', label: '经度', width: 68, align: 'right', parse: toNumberOrNull, format: (p) => String(p.lon) },
  { key: 'type', label: '性质', width: 92, align: 'left', select: TYPE_ORDER, optionLabel: (key) => typeMeta(key).name },
  { key: 'intensity', label: '强度', width: 104, align: 'left', select: INTENSITY_ORDER, optionLabel: (key) => intensityMeta(key).name },
  { key: 'pressure', label: '气压(hPa)', width: 82, align: 'right', parse: toNumberOrNull, format: (p) => (p.pressure == null ? '' : String(p.pressure)) },
  { key: 'wind', label: '风速(kt)', width: 82, align: 'right', parse: toNumberOrNull, format: (p) => (p.wind == null ? '' : String(p.wind)) },
  { key: 'note', label: '备注', width: 160, align: 'left', parse: (text) => String(text ?? ''), format: (p) => p.note || '' },
]

export const GRID_VALIDATORS = {
  lat: (value) => value !== null && value >= -90 && value <= 90,
  lon: (value) => value !== null && value >= -180 && value <= 180,
  pressure: (value) => value === null || (value >= 800 && value <= 1100),
  wind: (value) => value === null || (value >= 0 && value <= 400),
}

const CLAMP_RANGES = { lat: [-90, 90], lon: [-180, 180], pressure: [800, 1100], wind: [0, 400] }

/** 允许留空（表示未知）的数值列 */
const NULLABLE_KEYS = new Set(['pressure', 'wind'])

export function toNumberOrNull(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

/** 从报点生成草稿行（全部转成字符串，空值用 ''） */
export function draftRow(point) {
  return Object.fromEntries(
    GRID_COLS.map((col) => [col.key, col.select ? point[col.key] : (col.format(point) ?? '')]),
  )
}

/**
 * 下拉列（性质 / 强度）改动。选强度时把风速写成该等级的代表性风速，
 * 使选择立刻生效且与风速一致；选「强度未知」则清空风速。
 */
export function pickSelect(row, key, value) {
  if (key !== 'intensity') return { ...row, [key]: value }
  const representative = windForIntensity(value)
  return {
    ...row,
    intensity: value,
    wind: representative === null ? '' : String(representative),
  }
}

/**
 * 失焦 / 回车：把单元格文本规整成合法值。
 *   - 无法解析（如字母）→ 退回该报点的原值
 *   - 气压 / 风速留空 → 接受清空（表示未知）；纬度、经度、时间留空 → 退回原值
 *   - 越界 → 夹到合法范围；风速再吸附到 5 kt 档位并联动强度
 */
export function settleCell(row, point, key) {
  const col = GRID_COLS.find((item) => item.key === key)
  if (!col || col.select) return row
  const parsed = col.parse(row[key])
  const revert = { ...row, [key]: col.format(point) ?? '' }
  if (parsed === undefined) return revert
  if (parsed === null) return NULLABLE_KEYS.has(key) ? { ...row, [key]: '' } : revert

  let value = parsed
  if (GRID_VALIDATORS[key] && !GRID_VALIDATORS[key](value)) {
    const [min, max] = CLAMP_RANGES[key]
    value = Math.round(Math.min(max, Math.max(min, value)))
  }
  if (key === 'wind') {
    value = snapWind(value)
    const derived = intensityFromWind(value)
    return { ...row, wind: String(value), ...(derived ? { intensity: derived } : {}) }
  }
  return { ...row, [key]: String(value) }
}

/**
 * 把草稿行写回报点对象。
 * 性质 / 强度取草稿值；风速非空时按吸附后的风速重算强度，风速为空则保留草稿里选的强度。
 */
export function applyRow(point, row) {
  const next = { ...point, type: row.type, intensity: row.intensity }
  for (const col of GRID_COLS) {
    if (col.select) continue
    const parsed = col.parse(row[col.key])
    if (parsed === undefined) continue
    if (parsed === null) {
      if (NULLABLE_KEYS.has(col.key)) next[col.key] = null
      continue
    }
    if (col.key === 'wind') {
      const wind = snapWind(parsed)
      next.wind = wind
      const derived = intensityFromWind(wind)
      if (derived) next.intensity = derived
    } else {
      next[col.key] = parsed
    }
  }
  return next
}

/** 统计草稿与原始报点不一致的行数 */
export function countChanged(rows, points) {
  let count = 0
  rows.forEach((row, index) => {
    const point = points[index]
    if (!point) return
    for (const col of GRID_COLS) {
      const original = col.select ? point[col.key] : col.format(point)
      if (String(row[col.key]) !== String(original ?? '')) {
        count += 1
        break
      }
    }
  })
  return count
}
