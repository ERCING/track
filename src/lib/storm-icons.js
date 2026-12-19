/**
 * F13 风格风暴图标（自绘，原创矢量）。
 *
 * 设计参考了 Force Thirteen 成片里「发光旋涡 + 等级字母」的视觉语言，但所有路径都由本模块
 * 参数化生成，不含任何第三方素材；配色采用社区重制版实测的荧光色表（见 ICON_LEVELS）。
 *
 * 图标拆成可独立叠加的三层，方便做旋转动画：
 *   storm —— 发光旋涡主体（每帧左转约 3°）
 *   rings —— 外圈弧线，仅 C2 及以上有（每帧左转约 4°）
 *   glyph —— 等级数字/字母，静止不转，保证始终正向可读
 *
 * 坐标系固定为 100 × 100，圆心在 (50, 50)。本模块是纯函数，Node 与浏览器都可直接引用。
 */

/** 图标画布边长（viewBox 0 0 100 100） */
export const ICON_VIEW = 100

/** 动画参数（与 Scratch 重制版实测一致：主体 3°/帧、弧线层 4°/帧、字母不转） */
export const ICON_ROTATION = {
  fps: 30,
  stormDegPerFrame: 3,
  ringsDegPerFrame: 4,
}

/**
 * 每个等级的配色与几何参数。
 *   color  —— 主体/光晕/弧线的主色（荧光系）
 *   glyph  —— 等级字颜色（主色的加深版，落在白色风眼上）
 *   text   —— 图标中央的等级字样
 *   rings  —— 外圈弧线层数：0 无、1 内圈、2 内圈 + 外圈（C4+ 的 extra arcs）
 *   disc / eye / reach / sweep / width —— 主体圆盘半径、风眼半径、旋臂外端半径、旋臂扫过角度、旋臂最大宽度
 */
export const ICON_LEVELS = {
  TD: { name: '热带低压', color: '#008dff', glyph: '#0061bf', text: 'TD', rings: 0, disc: 28, eye: 17, reach: 38, sweep: 125, width: 8.5 },
  TS: { name: '热带风暴', color: '#00ff16', glyph: '#00bf10', text: 'TS', rings: 0, disc: 29, eye: 18, reach: 39, sweep: 135, width: 9 },
  C1: { name: '一级台风', color: '#ffdf00', glyph: '#bfa900', text: '1', rings: 0, disc: 30, eye: 18.5, reach: 40, sweep: 140, width: 9.2 },
  C2: { name: '二级台风', color: '#ffa000', glyph: '#bf8000', text: '2', rings: 1, disc: 30, eye: 18.5, reach: 41, sweep: 145, width: 9.4 },
  C3: { name: '三级台风', color: '#ff6b00', glyph: '#bf5c00', text: '3', rings: 1, disc: 30, eye: 19, reach: 42, sweep: 150, width: 9.6 },
  C4: { name: '四级台风', color: '#ff0000', glyph: '#bf0000', text: '4', rings: 2, disc: 30, eye: 19, reach: 43, sweep: 155, width: 9.8 },
  C5: { name: '五级台风', color: '#ff0099', glyph: '#bf0081', text: '5', rings: 2, disc: 30, eye: 19, reach: 43, sweep: 160, width: 10 },
  SD: { name: '副热带低压', color: '#5c00ff', glyph: '#4200bf', text: 'SD', rings: 0, disc: 28, eye: 17, reach: 38, sweep: 125, width: 8.5 },
  SS: { name: '副热带风暴', color: '#c1ffc6', glyph: '#8fbf93', text: 'SS', rings: 0, disc: 29, eye: 18, reach: 39, sweep: 135, width: 9 },
  EX: { name: '温带气旋', color: '#00ff15', glyph: '#000000', text: 'EX', rings: 0, disc: 29, eye: 18, reach: 39, sweep: 135, width: 9 },
  L: { name: '低压区', color: '#7df9ff', glyph: '#000000', text: 'L', rings: 0, disc: 28, eye: 17, reach: 38, sweep: 125, width: 8.5 },
  R: { name: '残余低涡', color: '#818181', glyph: '#000000', text: 'R', rings: 0, disc: 28, eye: 17, reach: 38, sweep: 125, width: 8.5 },
  UN: { name: '强度未知', color: '#c0c0c0', glyph: '#444444', text: '?', rings: 0, disc: 28, eye: 17, reach: 38, sweep: 125, width: 8.5 },
}

/** 展示/生成用的等级顺序 */
export const ICON_KEYS = ['TD', 'TS', 'C1', 'C2', 'C3', 'C4', 'C5', 'SD', 'SS', 'EX', 'L', 'R', 'UN']

/** 图标的三个图层名 */
export const ICON_LAYERS = ['storm', 'rings', 'glyph']

const FONT = "'Arial Black', 'Segoe UI Black', Arial, 'Microsoft YaHei', sans-serif"

const rad = (deg) => (deg * Math.PI) / 180
const round2 = (value) => Math.round(value * 100) / 100
const num = (value) => String(round2(value))

/** 极坐标 → 直角坐标（角度以 +x 为 0°，顺时针为正，因为 SVG 的 y 轴向下） */
function polar(r, deg) {
  return [50 + r * Math.cos(rad(deg)), 50 + r * Math.sin(rad(deg))]
}

function pointStr(p) {
  return `${num(p[0])} ${num(p[1])}`
}

/** 把一组点连成闭合路径 */
function closedPath(outer, inner) {
  const pts = outer.concat(inner.slice().reverse())
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${pointStr(p)}`).join(' ') + ' Z'
}

/**
 * 一条对数螺旋臂：从风眼边缘(r0)向外甩到 reach，扫过 sweep 度。
 * 带宽用 sin(πt)^0.7 做两端收尖，看起来像气旋的螺旋雨带。
 */
function armPath(a0, level) {
  const { disc, reach, sweep, width } = level
  const r0 = disc * 0.42
  const steps = 28
  const outer = []
  const inner = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const ang = a0 + sweep * t
    const r = r0 + (reach - r0) * t
    const w = width * Math.pow(Math.sin(Math.PI * t), 0.7)
    outer.push(polar(r + w / 2, ang))
    inner.push(polar(r - w / 2, ang))
  }
  return closedPath(outer, inner)
}

/** 圆弧路径（用于描边弧线） */
function arcPath(r, a0, a1) {
  const p0 = polar(r, a0)
  const p1 = polar(r, a1)
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0
  return `M${pointStr(p0)} A${num(r)} ${num(r)} 0 ${large} 1 ${pointStr(p1)}`
}

/** 沿弦方向由实到虚的线性渐变（让弧线一端渐隐，呼应 F13 图标的光带） */
function fadeGradient(id, color, p0, p1, opacity) {
  return (
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(p0[0])}" y1="${num(p0[1])}" x2="${num(p1[0])}" y2="${num(p1[1])}">` +
    `<stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/>` +
    `<stop offset="0.6" stop-color="${color}" stop-opacity="${round2(opacity * 0.6)}"/>` +
    `<stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient>`
  )
}

function prefixOf(key) {
  return `si-${key}`
}

/** 主体层的内部标记（不含 <svg> 外壳），可内联进任意 <svg> */
export function stormMarkup(key) {
  const level = ICON_LEVELS[key]
  const p = prefixOf(key)
  const out = []
  out.push(
    `<defs><radialGradient id="${p}-glow" gradientUnits="userSpaceOnUse" cx="50" cy="50" r="48">` +
      `<stop offset="0" stop-color="${level.color}" stop-opacity="0.9"/>` +
      `<stop offset="0.45" stop-color="${level.color}" stop-opacity="0.5"/>` +
      `<stop offset="1" stop-color="${level.color}" stop-opacity="0"/></radialGradient></defs>`,
  )
  out.push(`<circle cx="50" cy="50" r="48" fill="url(#${p}-glow)"/>`)
  for (let i = 0; i < 3; i++) {
    out.push(`<path d="${armPath(-20 + i * 120, level)}" fill="${level.color}"/>`)
  }
  out.push(`<circle cx="50" cy="50" r="${num(level.disc)}" fill="${level.color}"/>`)

  // 圆盘上的两道白色高光弧（与旋臂同向，一端渐隐）
  const hr = level.disc - 4.2
  const arcs = [
    [200, 320],
    [20, 140],
  ]
  const defs = []
  arcs.forEach(([a0, a1], i) => {
    const id = `${p}-hl${i}`
    defs.push(fadeGradient(id, '#ffffff', polar(hr, a0), polar(hr, a1), 0.95))
    out.push(
      `<path d="${arcPath(hr, a0, a1)}" fill="none" stroke="url(#${id})" stroke-width="${num(level.disc * 0.1)}" stroke-linecap="round"/>`,
    )
  })
  out.push(`<defs>${defs.join('')}</defs>`)

  // 白色风眼
  out.push(`<circle cx="50" cy="50" r="${num(level.eye)}" fill="#fffcff"/>`)
  return out.join('')
}

/** 外圈弧线层；低等级没有这一层，返回 null */
export function ringsMarkup(key) {
  const level = ICON_LEVELS[key]
  if (!level.rings) return null
  const p = prefixOf(key)
  const defs = []
  const body = []
  let gi = 0
  const arc = (r, a0, a1, w, opacity) => {
    const id = `${p}-rg${gi++}`
    defs.push(fadeGradient(id, level.color, polar(r, a0), polar(r, a1), opacity))
    body.push(
      `<path d="${arcPath(r, a0, a1)}" fill="none" stroke="url(#${id})" stroke-width="${num(w)}" stroke-linecap="round"/>`,
    )
  }
  // 内圈：C2 及以上（与社区样本比例一致：半径约 45% 画布、线宽约 6% 画布）
  arc(45.5, 200, 335, 6.2, 0.95)
  arc(45.5, 20, 155, 6.2, 0.95)
  if (level.rings >= 2) {
    // 外圈：C4/C5 的 extra arcs（外雨带），细弧贴边
    arc(48.8, 150, 215, 1.8, 0.9)
    arc(48.8, 270, 335, 1.8, 0.9)
    arc(48.8, 30, 95, 1.8, 0.9)
  }
  return `<defs>${defs.join('')}</defs>${body.join('')}`
}

/** 等级字层：居中、不旋转 */
export function glyphMarkup(key) {
  const level = ICON_LEVELS[key]
  const single = level.text.length === 1
  // 比例参照社区样本：单个数字高约画布 1/4，双字母略小以免压到风眼边缘
  const fontSize = single ? 36 : 20
  // 用基线偏移把大写字母/数字的视觉中心对到 (50, 50)
  const baseline = 50 + fontSize * 0.355
  return (
    `<text x="50" y="${num(baseline)}" text-anchor="middle" font-family="${FONT}" font-weight="900" ` +
    `font-size="${fontSize}" fill="${level.glyph}">${level.text}</text>`
  )
}

const LAYER_MARKUP = { storm: stormMarkup, rings: ringsMarkup, glyph: glyphMarkup }

/** 单个图层的独立 SVG 文件内容；rings 层在低等级返回 null */
export function stormIconLayerSvg(key, layer) {
  if (!ICON_LEVELS[key]) return null
  const fn = LAYER_MARKUP[layer]
  if (!fn) throw new Error(`未知图层: ${layer}`)
  const inner = fn(key)
  if (inner === null) return null
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_VIEW} ${ICON_VIEW}" width="${ICON_VIEW}" height="${ICON_VIEW}">` +
    inner +
    `</svg>`
  )
}

/** 三层合一的静态图标（不带动画） */
export function stormIconSvg(key, { size = ICON_VIEW } = {}) {
  if (!ICON_LEVELS[key]) return null
  const rings = ringsMarkup(key)
  const inner = stormMarkup(key) + (rings || '') + glyphMarkup(key)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_VIEW} ${ICON_VIEW}" width="${size}" height="${size}">` +
    inner +
    `</svg>`
  )
}

/**
 * 报点 → 图标等级键。
 * 优先看系统性质（副热带 / 温带 / 扰动 / 残余各有专属图标），其余按强度取 TD…C5。
 */
export function iconKeyFor(point) {
  if (!point) return 'UN'
  const type = point.type || 'TC'
  const intensity = point.intensity || 'TD'
  if (type === 'EX') return 'EX'
  if (type === 'DB') return 'L'
  if (type === 'LO') return 'R'
  if (type === 'ST') return intensity === 'TD' ? 'SD' : 'SS'
  return ICON_LEVELS[intensity] ? intensity : 'UN'
}

/** 供浏览器使用的素材路径（public/storm-icons 下） */
export function iconAssetUrl(key, layer) {
  return `storm-icons/${layer}-${key}.svg`
}
