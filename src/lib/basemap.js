/**
 * 离线矢量底图：Natural Earth 50m 陆地与国界。
 * 数据随工程一起打包在 public/geo 下，运行时不需要联网。
 *
 * 加载时把 GeoJSON 转换成扁平的一维数组（[lon0, lat0, lon1, lat1, ...]）
 * 并预计算包围盒，绘制时先按包围盒剔除，避免每帧遍历全部数据。
 */

const RAW_LON = 180

function wrapRawLon(lon) {
  if (lon > RAW_LON) return lon - 360
  if (lon < -RAW_LON) return lon + 360
  return lon
}

function toFlat(coords) {
  const flat = new Float64Array(coords.length * 2)
  for (let i = 0; i < coords.length; i++) {
    flat[i * 2] = wrapRawLon(coords[i][0])
    flat[i * 2 + 1] = coords[i][1]
  }
  return flat
}

function bboxOf(flat) {
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  for (let i = 0; i < flat.length; i += 2) {
    const lon = flat[i]
    const lat = flat[i + 1]
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }
  return [minLon, minLat, maxLon, maxLat]
}

function unionBbox(a, b) {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ]
}

/**
 * 每个要素整体使用的经度环绕偏移（360° 的整数倍）。
 *
 * 关键：偏移必须按「整个多边形」算一次，而不是逐点折返。逐点折返会把跨越
 * 视口 ±180° 分割线的多边形撕成两段，连线被填充后就是一条横贯全图的色带，
 * 且随缩放/中心经度变化而时隐时现。
 */
export function lonShift(lonCenter, centerLon) {
  return Math.round((centerLon - lonCenter) / 360) * 360
}

/** 经纬度包围盒是否与视口相交（要素已按 shift 平移） */
export function bboxVisible(bbox, shift, vp) {
  if (bbox[3] < vp.latMin || bbox[1] > vp.latMax) return false
  return bbox[2] + shift >= vp.lonMin && bbox[0] + shift <= vp.lonMax
}

export function bboxCenterLon(bbox) {
  return (bbox[0] + bbox[2]) / 2
}

function collectPolygons(geojson) {
  const polygons = []
  for (const feature of geojson.features || []) {
    const geom = feature.geometry
    if (!geom) continue
    const groups = geom.type === 'Polygon'
      ? [geom.coordinates]
      : geom.type === 'MultiPolygon'
        ? geom.coordinates
        : []
    for (const group of groups) {
      const rings = []
      let bbox = null
      for (const ring of group) {
        if (!ring || ring.length < 4) continue
        const flat = toFlat(ring)
        rings.push(flat)
        const rb = bboxOf(flat)
        bbox = bbox ? unionBbox(bbox, rb) : rb
      }
      if (rings.length && bbox) polygons.push({ bbox, rings })
    }
  }
  return polygons
}

function collectLines(geojson) {
  const lines = []
  for (const feature of geojson.features || []) {
    const geom = feature.geometry
    if (!geom) continue
    const groups = geom.type === 'LineString'
      ? [geom.coordinates]
      : geom.type === 'MultiLineString'
        ? geom.coordinates
        : geom.type === 'Polygon'
          ? geom.coordinates
          : geom.type === 'MultiPolygon'
            ? geom.coordinates.flat()
            : []
    for (const line of groups) {
      if (!line || line.length < 2) continue
      const flat = toFlat(line)
      lines.push({ bbox: bboxOf(flat), flat })
    }
  }
  return lines
}

async function loadJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`底图数据读取失败（HTTP ${res.status}）：${url}`)
  return res.json()
}

function geoPrefix(baseUrl) {
  const base = baseUrl || (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
  return base.endsWith('/') ? `${base}geo/` : `${base}/geo/`
}

export async function loadBasemap(baseUrl) {
  const prefix = geoPrefix(baseUrl)
  const [land, borders] = await Promise.all([
    loadJson(`${prefix}ne_50m_land.geojson`),
    loadJson(`${prefix}ne_50m_borders.geojson`),
  ])
  return {
    polygons: collectPolygons(land),
    borders: collectLines(borders),
  }
}

let placesPromise = null

/**
 * 城市名图层：Natural Earth 1:50m populated places（公有领域），只取 F13 成片标注需要的字段。
 * 按 scalerank（0 最重要）与人口排序，绘制层可据此做分级与避让。
 */
export function loadPlaces(baseUrl) {
  if (!placesPromise) {
    placesPromise = loadJson(`${geoPrefix(baseUrl)}ne_50m_populated_places_simple.geojson`)
      .then((data) => {
        const out = []
        for (const feature of data?.features || []) {
          const p = feature?.properties || {}
          const [lon, lat] = feature?.geometry?.coordinates || []
          const name = String(p.nameascii || p.name || '').trim()
          if (!name || !Number.isFinite(lon) || !Number.isFinite(lat)) continue
          out.push({
            name,
            lon,
            lat,
            rank: Number.isFinite(Number(p.scalerank)) ? Number(p.scalerank) : 10,
            pop: Number.isFinite(Number(p.pop_max)) ? Number(p.pop_max) : 0,
          })
        }
        out.sort((a, b) => a.rank - b.rank || b.pop - a.pop)
        return out
      })
      .catch((error) => {
        placesPromise = null
        throw error
      })
  }
  return placesPromise
}

/**
 * 维基台风路径图经典背景：NASA Blue Marble 2002（等距圆柱投影，经度 -180~180、纬度 90~-90）。
 *
 * 原始数据为 21600×10800（60 像素/度），直接整张解码代价很高，且缩小时用它反而会
 * 因大幅降采样而失真。因此做成三级金字塔，按当前缩放选取「不小于所需像素/度」的最小一层。
 */
export const BACKGROUND_LEVELS = [
  { key: 'l5400', file: 'blue-marble-5400.jpg', width: 5400, height: 2700 },
  { key: 'l10800', file: 'blue-marble-10800.jpg', width: 10800, height: 5400 },
  { key: 'l21600', file: 'blue-marble-21600.jpg', width: 21600, height: 10800 },
]

export function createBackground(baseUrl) {
  const prefix = geoPrefix(baseUrl)
  const levels = BACKGROUND_LEVELS.map((item) => ({
    ...item,
    pxPerDeg: item.width / 360,
    image: null,
    promise: null,
  }))
  const listeners = new Set()

  const start = (level) => {
    if (level.image || level.promise) return level.promise
    level.promise = new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => {
        level.image = image
        level.promise = null
        for (const fn of listeners) fn()
        resolve(image)
      }
      image.onerror = () => {
        level.promise = null
        reject(new Error(`卫星背景图读取失败：${level.file}`))
      }
      image.src = `${prefix}${level.file}`
    })
    return level.promise
  }

  const choose = (pxPerDeg) => {
    for (const level of levels) {
      if (level.pxPerDeg >= pxPerDeg) return level
    }
    return levels[levels.length - 1]
  }

  return {
    levels,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    /** 预加载最低层级，保证首屏尽快出图 */
    warmup() {
      return start(levels[0])
    },
    /**
     * 同步取图：选出目标层级并触发其加载。若目标层尚未就绪，
     * 先退回已加载的层级，避免出现白屏或黑屏。
     */
    acquire(pxPerDeg) {
      const chosen = choose(pxPerDeg)
      if (!chosen.image) {
        start(chosen).catch(() => {})
        const ready = levels.filter((level) => level.image && level.pxPerDeg >= pxPerDeg)
        if (ready.length) return ready[0].image
        return [...levels].reverse().find((level) => level.image)?.image || null
      }
      return chosen.image
    },
    /** 异步取图：等待目标层级就绪，用于导出这种不能接受低清回退的场景 */
    async ensure(pxPerDeg) {
      const chosen = choose(pxPerDeg)
      try {
        await start(chosen)
      } catch {
        return [...levels].reverse().find((level) => level.image)?.image || null
      }
      return chosen.image
    },
    best() {
      return [...levels].reverse().find((level) => level.image)?.image || null
    },
  }
}

/** 把等距圆柱背景图按当前视口贴到画布上（自动处理跨 180° 的多份拷贝） */
export function drawBackgroundImage(ctx, vp, image) {
  if (!image || !image.naturalWidth) return false
  const imgW = image.naturalWidth
  const imgH = image.naturalHeight
  const latTop = Math.min(vp.latMax, 90)
  const latBot = Math.max(vp.latMin, -90)
  if (latBot >= latTop) return false

  const sy = ((90 - latTop) / 180) * imgH
  const sh = ((latTop - latBot) / 180) * imgH
  const dy = vp.toY(latTop)
  const dh = (latTop - latBot) * vp.scale

  const first = Math.floor((vp.lonMin + 180) / 360)
  const last = Math.floor((vp.lonMax + 180) / 360)
  for (let copy = first; copy <= last; copy++) {
    const worldLonMin = copy * 360 - 180
    const from = Math.max(vp.lonMin, worldLonMin)
    const to = Math.min(vp.lonMax, worldLonMin + 360)
    if (to <= from) continue
    ctx.drawImage(
      image,
      ((from - worldLonMin) / 360) * imgW,
      sy,
      ((to - from) / 360) * imgW,
      sh,
      vp.toXRaw(from),
      dy,
      (to - from) * vp.scale,
      dh,
    )
  }
  return true
}
