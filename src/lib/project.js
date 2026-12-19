/**
 * 工程文件的存 / 读，以及 PNG、CSV 导出的数据准备。
 *
 * v3 起工程是「多条路径」结构：{ storms: [{ id, name, season, points }] }。
 * v1 / v2 的单路径工程会在读取时自动迁移为单条路径，不会丢数据。
 */

import { formatAce, stormAce, totalAce } from './ace.js'
import {
  DEFAULT_INTENSITY,
  DEFAULT_TYPE,
  INTENSITIES,
  TYPES,
  createPoint,
  intensityMeta,
  typeMeta,
} from './storm.js'

export const PROJECT_FORMAT = 'typhoon-track-plotter'
export const PROJECT_VERSION = 3
/**
 * 存储键带上应用标识：origin 不变（仍是 http://localhost:5173、app://local），
 * 但键名区分新旧版本，旧键里的草稿由 findLegacyProject() 提示用户接管。
 */
export const STORAGE_KEY = 'cyclone-studio/v1'

function asFiniteNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

let idSeq = 0
export function newId(prefix) {
  idSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${idSeq.toString(36)}`
}

export function createStorm({ name = '', season = String(new Date().getUTCFullYear()) } = {}) {
  return { id: newId('s'), name, season, points: [] }
}

export function emptyProject() {
  return { storms: [] }
}

/** 导入时给路径与报点换一批新 id，避免与当前已有的数据冲突 */
export function reassignIds(storms) {
  return storms.map((storm) => ({
    ...storm,
    id: newId('s'),
    points: storm.points.map((point) => ({ ...point, id: newId('p') })),
  }))
}

function normalizePoint(raw, index) {
  if (!raw || typeof raw !== 'object') throw new Error(`第 ${index + 1} 个报点数据格式不正确`)
  const lat = asFiniteNumber(raw.lat)
  const lon = asFiniteNumber(raw.lon)
  if (lat === null || lat < -90 || lat > 90) throw new Error(`第 ${index + 1} 个报点的纬度无效（应为 -90 ~ 90）`)
  if (lon === null || lon < -180 || lon > 180) throw new Error(`第 ${index + 1} 个报点的经度无效（应为 -180 ~ 180）`)
  return createPoint({
    lat,
    lon,
    time: typeof raw.time === 'string' ? raw.time : '',
    type: Object.prototype.hasOwnProperty.call(TYPES, raw.type) ? raw.type : DEFAULT_TYPE,
    intensity: Object.prototype.hasOwnProperty.call(INTENSITIES, raw.intensity) ? raw.intensity : DEFAULT_INTENSITY,
    pressure: raw.pressure == null || raw.pressure === '' ? null : asFiniteNumber(raw.pressure),
    wind: raw.wind == null || raw.wind === '' ? null : asFiniteNumber(raw.wind),
    note: typeof raw.note === 'string' ? raw.note : '',
  })
}

function normalizeStorm(raw, index) {
  if (!raw || typeof raw !== 'object') throw new Error(`第 ${index + 1} 条路径数据格式不正确`)
  if (!Array.isArray(raw.points)) throw new Error(`第 ${index + 1} 条路径缺少报点数据`)
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId('s'),
    name: typeof raw.name === 'string' ? raw.name : '',
    season: raw.season == null ? '' : String(raw.season),
    basin: typeof raw.basin === 'string' ? raw.basin : '',
    number: raw.number == null ? '' : String(raw.number),
    points: raw.points.map(normalizePoint),
  }
}

function normalizeView(raw) {
  if (!raw || typeof raw !== 'object') return null
  const centerLon = asFiniteNumber(raw.centerLon)
  const centerLat = asFiniteNumber(raw.centerLat)
  const scale = asFiniteNumber(raw.scale)
  if (centerLon === null || centerLat === null || scale === null || scale <= 0) return null
  return { centerLon, centerLat, scale }
}

export function serializeProject(storms, view) {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    storms: storms.map((storm) => ({
      id: storm.id,
      name: storm.name || '',
      season: storm.season || '',
      basin: storm.basin || '',
      number: storm.number || '',
      points: storm.points,
    })),
    view,
  }
}

export function parseProject(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('文件内容不是有效的 JSON')
  }
  if (!data || typeof data !== 'object') throw new Error('文件内容不是有效的工程对象')
  if (data.format !== PROJECT_FORMAT) throw new Error('这不是本工具导出的工程文件（format 标识不匹配）')

  const version = Number(data.version)
  if (!Number.isFinite(version) || version > PROJECT_VERSION) {
    throw new Error(`工程文件版本过新：文件为 v${data.version ?? '未知'}，当前仅支持到 v${PROJECT_VERSION}`)
  }

  // v1 / v2：单条路径，迁移为一条路径
  if (version <= 2) {
    if (!data.storm || !Array.isArray(data.storm.points)) throw new Error('工程文件缺少报点数据')
    return { storms: [normalizeStorm(data.storm, 0)], view: normalizeView(data.view) }
  }

  if (!Array.isArray(data.storms)) throw new Error('工程文件缺少路径数据')
  return {
    storms: data.storms.map(normalizeStorm),
    view: normalizeView(data.view),
  }
}

/** 写入本地草稿；返回是否成功（隐私模式、存储已满等情况下 localStorage 会抛异常） */
export function saveLocal(payload) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function loadLocal() {
  let raw = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    return parseProject(raw)
  } catch {
    return null
  }
}

/* ------------------------------------------------------------- 软件内存档 */

const SAVES_INDEX_KEY = `${STORAGE_KEY}/saves`
const SAVE_ITEM_PREFIX = `${STORAGE_KEY}/save/`
/** 已退役的存储键：旧版（Electron/浏览器同 origin）的数据迁移用 */
const LEGACY_STORAGE_KEYS = ['typhoon-track-plotter/v1']


function readSavesIndex() {
  try {
    const raw = localStorage.getItem(SAVES_INDEX_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function writeSavesIndex(list) {
  try {
    localStorage.setItem(SAVES_INDEX_KEY, JSON.stringify(list))
  } catch {
    throw new Error('保存失败：本地存储空间不足或被禁用')
  }
}

/** 软件内保存的存档列表，按保存时间从新到旧 */
export function listSaves() {
  return readSavesIndex().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}

/**
 * 写入一份存档（id 为空时新建），返回全部存档列表。
 * payload 为 serializeProject() 的结果。
 */
export function writeSave({ id, name, payload }) {
  const saveId = id || newId('save')
  const itemKey = `${SAVE_ITEM_PREFIX}${saveId}`
  let previous = null
  try {
    previous = localStorage.getItem(itemKey)
  } catch {
    previous = null
  }
  try {
    localStorage.setItem(itemKey, JSON.stringify(payload))
  } catch {
    throw new Error('保存失败：本地存储空间不足或被禁用')
  }
  const list = readSavesIndex().filter((item) => item.id !== saveId)
  const pointCount = payload.storms.reduce((sum, storm) => sum + storm.points.length, 0)
  list.push({
    id: saveId,
    name: name || '未命名存档',
    savedAt: Date.now(),
    trackCount: payload.storms.length,
    pointCount,
  })
  try {
    writeSavesIndex(list)
  } catch (error) {
    // 索引没写进去就把刚写入的内容回滚，避免留下列表里看不到的孤儿存档
    try {
      if (previous === null) localStorage.removeItem(itemKey)
      else localStorage.setItem(itemKey, previous)
    } catch {
      /* 回滚失败也只能把原始错误抛给调用方 */
    }
    throw error
  }
  return { id: saveId, list: listSaves() }
}

/** 读取一份存档，返回 parseProject 的结果；不存在或损坏时返回 null */
export function readSave(id) {
  let raw = null
  try {
    raw = localStorage.getItem(`${SAVE_ITEM_PREFIX}${id}`)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    return parseProject(raw)
  } catch {
    return null
  }
}

export function removeSave(id) {
  try {
    localStorage.removeItem(`${SAVE_ITEM_PREFIX}${id}`)
  } catch {
    throw new Error('删除失败：本地存储不可用')
  }
  writeSavesIndex(readSavesIndex().filter((item) => item.id !== id))
  return listSaves()
}

/* ------------------------------------------------------------- 旧版数据 */

/**
 * 读取已退役存储键里的旧版工程数据（只读，不改动原始键）。
 * 返回 { payload, key }；没有旧数据时返回 null。
 */
export function findLegacyProject() {
  for (const key of LEGACY_STORAGE_KEYS) {
    let raw = null
    try {
      raw = localStorage.getItem(key)
    } catch {
      return null
    }
    if (!raw) continue
    try {
      return { payload: parseProject(raw), key }
    } catch {
      /* 损坏的旧数据跳过，继续找下一个键 */
    }
  }
  return null
}

/** 旧版软件内存档的总数（只读，供迁移提示使用） */
export function countLegacySaves() {
  try {
    const raw = localStorage.getItem(`${LEGACY_STORAGE_KEYS[0]}/saves`)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.length : 0
  } catch {
    return 0
  }
}

/**
 * 把旧存储键下的软件内存档搬到新键（内容逐条复制，旧键原样保留）。
 * 返回搬过去的条数。
 */
export function migrateLegacySaves() {
  let moved = 0
  try {
    const raw = localStorage.getItem(`${LEGACY_STORAGE_KEYS[0]}/saves`)
    const legacyList = raw ? JSON.parse(raw) : []
    if (!Array.isArray(legacyList)) return 0
    const newIndexKey = `${STORAGE_KEY}/saves`
    const existing = readSavesIndex()
    let index = existing
    for (const meta of legacyList) {
      if (!meta || !meta.id) continue
      if (existing.some((item) => item.id === meta.id)) continue
      const content = localStorage.getItem(`${LEGACY_STORAGE_KEYS[0]}/save/${meta.id}`)
      if (!content) continue
      localStorage.setItem(`${STORAGE_KEY}/save/${meta.id}`, content)
      index = [...index, meta]
      moved += 1
    }
    if (moved > 0) {
      localStorage.setItem(newIndexKey, JSON.stringify(index))
    }
  } catch {
    /* 迁移失败不阻断使用，旧数据仍在旧键里 */
  }
  return moved
}

/* --------------------------------------------------------------- 导出 */

function csvCell(value) {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * rows: [{ storm, points }]，按传入顺序输出，路径名称作为一列。
 * 报点表之后附一段 ACE 汇总：每条路径的 ACE 与全部合计（单位 10⁴ kt²）。
 */
export function toCsv(rows) {
  const out = [[
    '路径名称', '年份', '序号', '时间(UTC)', '纬度', '经度',
    '系统性质', '强度等级', '中心气压(hPa)', '最大风速(kt)', '备注',
  ]]
  for (const { storm, points } of rows) {
    points.forEach((p, index) => {
      out.push([
        storm.name || '未命名路径',
        storm.season || '',
        index + 1,
        p.time ? p.time.replace('T', ' ') : '',
        p.lat,
        p.lon,
        typeMeta(p.type).name,
        intensityMeta(p.intensity).name,
        p.pressure == null ? '' : p.pressure,
        p.wind == null ? '' : p.wind,
        p.note || '',
      ])
    })
  }

  out.push([])
  out.push(['ACE 汇总（单位 10⁴ kt²，只计 6 小时正报且热带性质 TC、强度 TS–C5、风速 ≥ 35 kt 的报点）'])
  out.push(['路径名称', 'ACE'])
  for (const { storm } of rows) {
    out.push([storm.name || '未命名路径', formatAce(stormAce(storm))])
  }
  out.push(['总 ACE', formatAce(totalAce(rows.map((row) => row.storm)))])

  return out.map((row) => row.map(csvCell).join(',')).join('\r\n')
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadText(filename, text, mime) {
  downloadBlob(filename, new Blob([text], { type: mime }))
}

/** 文件名安全化：去掉路径与非法字符，空名时回退 */
export function safeFileName(name, fallback) {
  const cleaned = String(name || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
  return cleaned || fallback
}

export function timestampSlug() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}
