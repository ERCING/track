/**
 * 等距圆柱投影（Plate Carrée）视口。
 *
 * 台风路径图惯用等距圆柱投影：经度与纬度使用同一像素比例，
 * 因此视口只需三个量就能确定——中心经度、中心纬度、每度像素数。
 * 经度使用 wrapLon 相对中心经度折叠，跨境（180°）路径可以直接绘制。
 */

const DEG = Math.PI / 180

const MIN_SCALE = 0.5
const MAX_SCALE = 260

/** 把经度折叠到 (refLon - 180, refLon + 180] 区间内 */
export function wrapLon(lon, refLon) {
  const d = (((lon - refLon) % 360) + 540) % 360 - 180
  return refLon + d
}

/** 归一化到 [-180, 180) */
export function normalizeLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function minScaleFor(width, height) {
  return Math.max(width / 360, height / 180, MIN_SCALE)
}

export function constrainView(view, width, height) {
  const scale = clamp(view.scale, minScaleFor(width, height), MAX_SCALE)
  const latSpan = height / scale
  const centerLon = normalizeLon(view.centerLon)
  const centerLat = latSpan >= 180
    ? 0
    : clamp(view.centerLat, -90 + latSpan / 2, 90 - latSpan / 2)
  return { centerLon, centerLat, scale }
}

/**
 * @param {object} opts
 * @param {number} opts.width   渲染画布宽度（像素）
 * @param {number} opts.height  渲染画布高度（像素）
 * @param {number} opts.centerLon
 * @param {number} opts.centerLat
 * @param {number} opts.scale  每经/纬度对应的渲染像素数
 * @param {number} [opts.uiScale] 屏幕上的每度像素数；导出高清图时渲染像素会被放大，
 *                                用它把圆点半径、线宽、字号折算回与屏幕一致的视觉大小。
 */
export function createViewport({ width, height, centerLon, centerLat, scale, uiScale }) {
  const halfW = width / 2
  const halfH = height / 2
  const lonSpan = width / scale
  const latSpan = height / scale

  return {
    width,
    height,
    centerLon,
    centerLat,
    scale,
    uiScale: uiScale || scale,
    lonSpan,
    latSpan,
    lonMin: centerLon - lonSpan / 2,
    lonMax: centerLon + lonSpan / 2,
    latMin: centerLat - latSpan / 2,
    latMax: centerLat + latSpan / 2,
    toX(lon) {
      return (wrapLon(lon, centerLon) - centerLon) * scale + halfW
    },
    /** 不做经度折返的投影：配合多边形自身的环绕偏移，保证环内各点连续 */
    toXRaw(lon) {
      return (lon - centerLon) * scale + halfW
    },
    toY(lat) {
      return (centerLat - lat) * scale + halfH
    },
    fromX(x) {
      return normalizeLon((x - halfW) / scale + centerLon)
    },
    fromY(y) {
      return centerLat - (y - halfH) / scale
    },
  }
}

export function formatLat(lat) {
  if (!Number.isFinite(lat)) return '—'
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`
}

export function formatLon(lon) {
  if (!Number.isFinite(lon)) return '—'
  const l = normalizeLon(lon)
  return `${Math.abs(l).toFixed(1)}°${l >= 0 ? 'E' : 'W'}`
}
