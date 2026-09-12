/**
 * 热带气旋洋区划分，用于「按洋区导出」。
 *
 * 边界取 WMO 各区域专业气象中心（RSMC/TCWC）的责任海区经度分界：
 *
 *   西北太平洋 WP    赤道以北   100°E – 180°
 *   中东太平洋 NEP   赤道以北   180° – 中美地峡
 *   北大西洋   AL    赤道以北   中美地峡 – 20°E
 *   北印度洋   NI    赤道以北   45°E – 100°E
 *   南印度洋   SI    赤道以南   20°E – 90°E
 *   澳洲区     AU    赤道以南   90°E – 160°E
 *   西南太平洋 SWP   赤道以南   160°E – 180°
 *   东南太平洋 SEP   赤道以南   180° – 70°W
 *   南大西洋   SA    赤道以南   70°W – 20°E
 *
 * 大西洋与东太平洋之间是中美地峡而非某条经线，这里用一条近似折线分隔
 * （8°N 处 77°W，22°N 处 100°W），跨地峡的路径由此被正确截断。
 */

import { normalizeLon } from './projection.js'

export const ALL_BASINS = 'ALL'

export const BASINS = [
  { key: 'WP', name: '西北太平洋' },
  { key: 'NEP', name: '中东太平洋' },
  { key: 'AL', name: '北大西洋' },
  { key: 'NI', name: '北印度洋' },
  { key: 'SI', name: '南印度洋' },
  { key: 'AU', name: '澳洲区' },
  { key: 'SWP', name: '西南太平洋' },
  { key: 'SEP', name: '东南太平洋' },
  { key: 'SA', name: '南大西洋' },
]

export function basinName(key) {
  const found = BASINS.find((item) => item.key === key)
  return found ? found.name : ''
}

/** 中美地峡（大西洋 / 东太平洋分界）在给定纬度上的近似经度，负值为西经 */
function isthmusLon(lat) {
  if (lat <= 8) return -77
  if (lat >= 22) return -100
  return -77 - (23 * (lat - 8)) / 14
}

function inLon(lon, west, east) {
  return lon >= west && lon <= east
}

/** 判断一个报点属于哪个洋区；不属于任何洋区（如北半球 0°–45°E 陆地）时返回 null */
export function basinOf(lat, lon) {
  const normalized = normalizeLon(lon)
  // -180 与 180 是同一条日界线，统一记作 180（日界线归西北太平洋）
  const x = normalized === -180 ? 180 : normalized
  if (lat >= 0) {
    if (inLon(x, 100, 180)) return 'WP'
    if (inLon(x, 45, 100)) return 'NI'
    if (inLon(x, -180, isthmusLon(lat))) return 'NEP'
    // 北大西洋东界取非洲西岸（0°），再往东（地中海、北非）不属任何热带气旋洋区
    if (inLon(x, isthmusLon(lat), 0)) return 'AL'
    return null
  }
  if (inLon(x, 20, 90)) return 'SI'
  if (inLon(x, 90, 160)) return 'AU'
  if (inLon(x, 160, 180)) return 'SWP'
  if (inLon(x, -180, -70)) return 'SEP'
  if (inLon(x, -70, 20)) return 'SA'
  return null
}

/**
 * 把一条路径裁剪到某个洋区：区外的报点直接丢掉（跨洋区的路径因此被截断）。
 * 返回 null 表示这条路径在该洋区内没有报点。
 */
export function clipStormToBasin(storm, basin) {
  if (!basin || basin === ALL_BASINS) return storm
  const points = storm.points.filter((point) => basinOf(point.lat, point.lon) === basin)
  return points.length ? { ...storm, points } : null
}

/** 裁剪后的路径集合：过滤掉空的，并统计各洋区报点数 */
export function clipStormsToBasin(storms, basin) {
  if (!basin || basin === ALL_BASINS) return storms
  const result = []
  for (const storm of storms) {
    const clipped = clipStormToBasin(storm, basin)
    if (clipped) result.push(clipped)
  }
  return result
}

/** 统计每条路径在各洋区的报点数，用于导出面板上标注 */
export function countByBasin(storms) {
  const counts = Object.fromEntries(BASINS.map((item) => [item.key, 0]))
  for (const storm of storms) {
    for (const point of storm.points) {
      const key = basinOf(point.lat, point.lon)
      if (key) counts[key] += 1
    }
  }
  return counts
}

/** 裁剪后报点的经纬度范围 */
export function pointsBounds(storms) {
  let lonMin = Infinity
  let lonMax = -Infinity
  let latMin = Infinity
  let latMax = -Infinity
  for (const storm of storms) {
    for (const point of storm.points) {
      const lon = normalizeLon(point.lon)
      if (lon < lonMin) lonMin = lon
      if (lon > lonMax) lonMax = lon
      if (point.lat < latMin) latMin = point.lat
      if (point.lat > latMax) latMax = point.lat
    }
  }
  if (lonMin === Infinity) return null
  return { lonMin, lonMax, latMin, latMax }
}
