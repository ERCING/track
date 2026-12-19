/**
 * 报点的两个独立维度：
 *   系统性质（type）—— 决定标记形状
 *   强度等级（intensity）—— 决定标记颜色
 *
 * 配色取自维基百科 Module:Storm_categories/categories 的现行版本
 * （即 Template:Storm colour 当前的输出值），用于与维基百科台风路径图保持一致。
 */

/** 系统性质：仅热带气旋用圆、副热带用方块，其余非热带性质统一用等边三角 */
export const TYPES = {
  TC: { name: '热带气旋', short: 'TC', shape: 'circle' },
  ST: { name: '副热带', short: 'ST', shape: 'square' },
  EX: { name: '温带气旋', short: 'EX', shape: 'triangle' },
  DB: { name: '扰动低压区', short: 'DB', shape: 'triangle' },
  LO: { name: '残余低涡', short: 'LO', shape: 'triangle' },
}

export const TYPE_ORDER = ['TC', 'ST', 'EX', 'DB', 'LO']
export const DEFAULT_TYPE = 'TC'

export const SHAPE_LABELS = {
  circle: '圆形（热带气旋）',
  square: '方块（副热带）',
  triangle: '等边三角（温带气旋 / 扰动低压区 / 残余低涡）',
}

/** 强度等级：萨菲尔-辛普森分级 + 强度未知，颜色与热带气旋共用同一套 */
export const INTENSITIES = {
  TD: { name: '热带低压', short: 'TD', color: '#6EC1EA' },
  TS: { name: '热带风暴', short: 'TS', color: '#4DFFFF' },
  C1: { name: '一级台风', short: 'C1', color: '#FFFFD9' },
  C2: { name: '二级台风', short: 'C2', color: '#FFD98C' },
  C3: { name: '三级台风', short: 'C3', color: '#FF9E59' },
  C4: { name: '四级台风', short: 'C4', color: '#FF738A' },
  C5: { name: '五级台风', short: 'C5', color: '#A188FC' },
  UN: { name: '强度未知', short: 'UN', color: '#C0C0C0' },
}

export const INTENSITY_ORDER = ['TD', 'TS', 'C1', 'C2', 'C3', 'C4', 'C5', 'UN']
export const DEFAULT_INTENSITY = 'TD'

/** 萨菲尔-辛普森分级对应的 1 分钟持续风速区间（节），上界为 null 表示不封顶 */
const WIND_BANDS = [
  ['TD', 0, 33],
  ['TS', 34, 63],
  ['C1', 64, 82],
  ['C2', 83, 95],
  ['C3', 96, 112],
  ['C4', 113, 136],
  ['C5', 137, null],
]

/** 选择强度等级时填入的代表性风速（节），null 表示不自动填写 */
const REPRESENTATIVE_WIND = {
  TD: 30,
  TS: 50,
  C1: 75,
  C2: 90,
  C3: 105,
  C4: 125,
  C5: 150,
  UN: null,
}

export function typeMeta(key) {
  return TYPES[key] || TYPES.TC
}

export function intensityMeta(key) {
  return INTENSITIES[key] || INTENSITIES.UN
}

/** 报点的绘制样式：形状来自系统性质，颜色来自强度等级 */
export function pointStyle(point) {
  return {
    shape: typeMeta(point.type).shape,
    color: intensityMeta(point.intensity).color,
  }
}

export function typeLabel(key) {
  const meta = typeMeta(key)
  return `${meta.name}（${meta.short}）`
}

export function intensityLabel(key) {
  const meta = intensityMeta(key)
  return `${meta.name}（${meta.short}）`
}

/** 按风速反推萨菲尔-辛普森强度等级 */
export function intensityFromWind(wind) {
  if (wind === null || wind === undefined || wind === '') return null
  const w = Number(wind)
  if (!Number.isFinite(w) || w < 0) return null
  let result = 'TD'
  for (const [key, min] of WIND_BANDS) {
    if (w >= min) result = key
  }
  return result
}

/** 风速档位：5 kt 一档 */
export const WIND_STEP = 5

/** 把风速吸附到最近的 5 kt 档位（如 103 → 105） */
export function snapWind(value) {
  return Math.round(Number(value) / WIND_STEP) * WIND_STEP
}

/** 强度等级对应的代表性风速，用于选中等级时填充风速输入框 */
export function windForIntensity(key) {
  return Object.prototype.hasOwnProperty.call(REPRESENTATIVE_WIND, key)
    ? REPRESENTATIVE_WIND[key]
    : null
}

/** 等级的典型风速区间描述，如 '96 – 112 kt' */
export function windRangeLabel(key) {
  const band = WIND_BANDS.find((item) => item[0] === key)
  if (!band) return null
  const [, min, max] = band
  return max === null ? `≥ ${min} kt` : `${min} – ${max} kt`
}

export function createPoint({
  lat,
  lon,
  time,
  type = DEFAULT_TYPE,
  intensity = DEFAULT_INTENSITY,
  pressure = null,
  wind = null,
  note = '',
}) {
  return {
    id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    lat: Number(lat),
    lon: Number(lon),
    time,
    type,
    intensity,
    pressure: pressure === null || pressure === '' ? null : Number(pressure),
    wind: wind === null || wind === '' ? null : Number(wind),
    note: note || '',
  }
}
