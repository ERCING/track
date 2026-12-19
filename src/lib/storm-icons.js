/**
 * F13 风格风暴图标（自绘，原创矢量）。
 *
 * 设计参考了 Force Thirteen 成片里「发光旋涡 + 等级字母」的视觉语言：圆盘后面伸出两片相隔
 * 180° 的月牙翼（外缘是一段大圆弧、内缘被另一段圆弧切进去，像两片朝同方向甩出的火焰），
 * 衬在圆形光晕上，盘面再叠两道白色高光弧。月牙翼的几何取自参考图逐像素反推的圆方程（见
 * STORM_SHAPE.wing）；所有路径都由本模块参数化生成，不含任何第三方素材；配色采用社区重制版
 * 实测的荧光色表（见 ICON_LEVELS）。
 *
 * 图标拆成可独立叠加的三层，方便做旋转动画：
 *   storm —— 发光旋涡主体（每帧左转约 3°）
 *   rings —— 外圈弧线，仅 C2 及以上有（每帧左转约 4°）
 *   glyph —— 等级数字/字母，静止不转，保证始终正向可读
 *
 * 坐标系的圆心固定在 (50, 50)，画布是 viewBox `-10 -10 120 120`。本模块是纯函数，Node 与浏览器都可直接引用。
 */

/**
 * 图标画布：圆心固定在 (50, 50)，viewBox 是边长 ICON_VIEW、从 ICON_MIN 开始的方形。
 * 月牙翼的翼尖最远伸到 1.9173 × disc（disc 最大 30 → 57.5，50 + 57.5 = 107.5），所以画布要留出
 * 10 个单位的余量，用 -10 -10 120 120 的 viewBox 刚好装下，翼尖不会被裁掉。
 */
export const ICON_MIN = -10
export const ICON_VIEW = 120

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
 *   disc   —— 主体圆盘半径（月牙翼整套几何都按它等比缩放）
 *   eye    —— 风眼半径（约 0.61 × disc，与社区样本一致）
 */
export const ICON_LEVELS = {
  TD: { name: '热带低压', color: '#008dff', glyph: '#0061bf', text: 'TD', rings: 0, disc: 28, eye: 17.1 },
  TS: { name: '热带风暴', color: '#00ff16', glyph: '#00bf10', text: 'TS', rings: 0, disc: 29, eye: 17.7 },
  C1: { name: '一级台风', color: '#ffdf00', glyph: '#bfa900', text: '1', rings: 0, disc: 30, eye: 18.3 },
  C2: { name: '二级台风', color: '#ffa000', glyph: '#bf8000', text: '2', rings: 1, disc: 30, eye: 18.3 },
  C3: { name: '三级台风', color: '#ff6b00', glyph: '#bf5c00', text: '3', rings: 1, disc: 30, eye: 18.3 },
  C4: { name: '四级台风', color: '#ff0000', glyph: '#bf0000', text: '4', rings: 2, disc: 30, eye: 18.3 },
  C5: { name: '五级台风', color: '#ff0099', glyph: '#bf0081', text: '5', rings: 2, disc: 30, eye: 18.3 },
  SD: { name: '副热带低压', color: '#5c00ff', glyph: '#4200bf', text: 'SD', rings: 0, disc: 28, eye: 17.1 },
  SS: { name: '副热带风暴', color: '#c1ffc6', glyph: '#8fbf93', text: 'SS', rings: 0, disc: 29, eye: 17.7 },
  EX: { name: '温带气旋', color: '#00ff15', glyph: '#000000', text: 'EX', rings: 0, disc: 29, eye: 17.7 },
  L: { name: '低压区', color: '#7df9ff', glyph: '#000000', text: 'L', rings: 0, disc: 28, eye: 17.1 },
  R: { name: '残余低涡', color: '#818181', glyph: '#000000', text: 'R', rings: 0, disc: 28, eye: 17.1 },
  UN: { name: '强度未知', color: '#c0c0c0', glyph: '#444444', text: '?', rings: 0, disc: 28, eye: 17.1 },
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

/**
 * 风暴主体几何：两片相隔 180° 的月牙翼（从 F13 参考图逐像素反推出来的圆方程，长度都按
 * 圆盘半径 disc 归一）。
 *
 *   outer —— 外缘大圆 A：圆心 (cx, cy)·disc、半径 r·disc；A 包住整个圆盘，只在盘外露出薄薄
 *            一圈，并朝翼尖方向越伸越远。A 与圆盘内切于 startAngle（|c| = r − 1），所以翼
 *            从盘缘长出来的那一点是切点：圆盘轮廓与翼外缘共用一条切线，没有台阶或缺口。
 *   inner —— 内缘切口圆 B：圆心/半径同样是 disc 的倍数；B 咬掉 A 内侧的一块，留下一条
 *            从翼尖弯回盘缘的内弧，翼尖就是 A、B 两圆（内切）的交点。
 *   startAngle —— 外缘弧的起点所在的图标极角（0° 指向右，顺时针为正）。
 *
 * 翼 = 圆 A 外弧（起点 → 翼尖）+ 圆 B 内弧（翼尖 → 圆 B 与盘缘的交点）+ 一条藏在盘下的
 * 直弦（回到起点）。翼根那段弦整个埋在圆盘里，被后画的圆盘盖住，所以只看见探出盘缘的月牙。
 * 两片翼的形状完全相同，第二片是第一片绕圆心转 180°。
 */
export const STORM_SHAPE = {
  maxReach: 1.9173, // 翼尖最远半径 / disc（A、B 相切点：r = 1.9173，见 docs/f13-storm-icons.md）
  wing: {
    count: 2,
    offsets: [0, 180],
    // 圆盘半径 disc 归一后的坐标：A 与单位圆内切（|cA| = rA − 1），起点即切点
    startAngle: 58.66,
    outer: { cx: -0.5097, cy: -0.837, r: 1.98 },
    // B 与 A 内切（|cB − cA| = rA − rB），切点即翼尖
    inner: { cx: -1.394, cy: 0.196, r: 0.6202 },
  },
}

/** 两个圆 (c1, r1) / (c2, r2) 的两个交点 */
function circlePoints(c1, r1, c2, r2) {
  const dx = c2[0] - c1[0]
  const dy = c2[1] - c1[1]
  const d = Math.hypot(dx, dy)
  const along = (r1 * r1 - r2 * r2 + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, r1 * r1 - along * along))
  const mx = c1[0] + (along * dx) / d
  const my = c1[1] + (along * dy) / d
  return [
    [mx + (h * -dy) / d, my + (h * dx) / d],
    [mx - (h * -dy) / d, my - (h * dx) / d],
  ]
}

/** 绕圆心 (50, 50) 旋转（角度顺时针为正） */
function rotatePoint(p, deg) {
  if (!deg) return p
  const c = Math.cos(rad(deg))
  const s = Math.sin(rad(deg))
  const dx = p[0] - 50
  const dy = p[1] - 50
  return [50 + dx * c - dy * s, 50 + dx * s + dy * c]
}

/**
 * 一片月牙翼的闭合路径：外缘圆 A 弧（sweep=1 顺时针去翼尖）→ 内缘圆 B 弧（sweep=0 逆时针
 * 回盘缘）→ 直弦回起点。offset 是整片翼绕圆心转过的角度（第二片 180°）。
 */
function wingPath(offset, level) {
  const D = level.disc
  const w = STORM_SHAPE.wing
  const center = [50, 50]
  const cA = [50 + w.outer.cx * D, 50 + w.outer.cy * D]
  const cB = [50 + w.inner.cx * D, 50 + w.inner.cy * D]
  const rA = w.outer.r * D
  const rB = w.inner.r * D

  // 翼尖 = 圆 A 与圆 B 靠下的交点
  const tips = circlePoints(cA, rA, cB, rB)
  const tip = tips[0][1] > tips[1][1] ? tips[0] : tips[1]
  // 内缘回到盘缘处 = 圆 B 与圆盘靠下的交点
  const roots = circlePoints(cB, rB, center, D)
  const root = roots[0][1] > roots[1][1] ? roots[0] : roots[1]
  // 外缘弧起点 = 圆 A 与 startAngle 射线的交点（取正根）
  const th = rad(w.startAngle)
  const ux = Math.cos(th)
  const uy = Math.sin(th)
  const dx = cA[0] - 50
  const dy = cA[1] - 50
  const uc = ux * dx + uy * dy
  const rs = uc + Math.sqrt(uc * uc - (dx * dx + dy * dy - rA * rA))
  const start = [50 + rs * ux, 50 + rs * uy]

  const sa = rotatePoint(start, offset)
  const tp = rotatePoint(tip, offset)
  const rb = rotatePoint(root, offset)
  return (
    `M${pointStr(sa)} A${num(rA)} ${num(rA)} 0 0 1 ${pointStr(tp)} ` +
    `A${num(rB)} ${num(rB)} 0 0 0 ${pointStr(rb)} Z`
  )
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
  const s = STORM_SHAPE
  const out = []
  out.push(
    `<defs><radialGradient id="${p}-glow" gradientUnits="userSpaceOnUse" cx="50" cy="50" r="48">` +
      `<stop offset="0" stop-color="${level.color}" stop-opacity="0.9"/>` +
      `<stop offset="0.45" stop-color="${level.color}" stop-opacity="0.5"/>` +
      `<stop offset="1" stop-color="${level.color}" stop-opacity="0"/></radialGradient></defs>`,
  )
  out.push(`<circle cx="50" cy="50" r="48" fill="url(#${p}-glow)"/>`)
  // 两片相差 180° 的月牙翼
  for (const offset of s.wing.offsets) {
    out.push(`<path d="${wingPath(offset, level)}" fill="${level.color}"/>`)
  }
  // 圆盘盖住旋臂的根部，只留盘缘外的部分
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
    // 外圈：C4/C5 的 extra arcs（外围雨带），细弧贴边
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
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ICON_MIN} ${ICON_MIN} ${ICON_VIEW} ${ICON_VIEW}" width="${ICON_VIEW}" height="${ICON_VIEW}">` +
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
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ICON_MIN} ${ICON_MIN} ${ICON_VIEW} ${ICON_VIEW}" width="${size}" height="${size}">` +
    inner +
    `</svg>`
  )
}

/**
 * 报点 → 图标等级键。
 * 优先看系统性质（副热带 / 温带 / 扰动 / 残余各有专属图标），其余按强度取 TD–C5。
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
