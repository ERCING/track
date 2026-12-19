/**
 * 生成 F13 风格风暴图标素材。
 *   node scripts/build-storm-icons.mjs
 *
 * 产物：
 *   public/storm-icons/storm-<KEY>.svg   主体层（旋转 3°/帧）
 *   public/storm-icons/rings-<KEY>.svg   外圈弧线层（仅 C2+，旋转 4°/帧）
 *   public/storm-icons/glyph-<KEY>.svg   等级字层（静止）
 *   public/storm-icons/icon-<KEY>.svg    三层合一的静态图标
 *   docs/storm-icons-preview.html        自包含预览页（内联 SVG + SMIL 旋转演示）
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ICON_KEYS,
  ICON_LEVELS,
  ICON_MIN,
  ICON_ROTATION,
  ICON_VIEW,
  glyphMarkup,
  ringsMarkup,
  stormIconLayerSvg,
  stormIconSvg,
  stormMarkup,
} from '../src/lib/storm-icons.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'public', 'storm-icons')
mkdirSync(outDir, { recursive: true })
mkdirSync(join(root, 'docs'), { recursive: true })

let written = 0
for (const key of ICON_KEYS) {
  for (const layer of ['storm', 'rings', 'glyph']) {
    const svg = stormIconLayerSvg(key, layer)
    if (svg === null) continue
    writeFileSync(join(outDir, `${layer}-${key}.svg`), svg + '\n', 'utf8')
    written++
  }
  writeFileSync(join(outDir, `icon-${key}.svg`), stormIconSvg(key) + '\n', 'utf8')
  written++
}

const stormDur = (360 / (ICON_ROTATION.stormDegPerFrame * ICON_ROTATION.fps)).toFixed(3)
const ringsDur = (360 / (ICON_ROTATION.ringsDegPerFrame * ICON_ROTATION.fps)).toFixed(3)

const tiles = ICON_KEYS.map((key) => {
  const level = ICON_LEVELS[key]
  const rings = ringsMarkup(key)
  const svg =
    `<svg class="icon" viewBox="${ICON_MIN} ${ICON_MIN} ${ICON_VIEW} ${ICON_VIEW}" role="img" aria-label="${level.name}">` +
    `<g><animateTransform attributeName="transform" type="rotate" from="0 50 50" to="-360 50 50" dur="${stormDur}s" repeatCount="indefinite"/>${stormMarkup(key)}</g>` +
    (rings
      ? `<g><animateTransform attributeName="transform" type="rotate" from="0 50 50" to="-360 50 50" dur="${ringsDur}s" repeatCount="indefinite"/>${rings}</g>`
      : '') +
    `<g>${glyphMarkup(key)}</g>` +
    `</svg>`
  return (
    `<figure class="tile">${svg}` +
    `<figcaption><b>${key}</b> <span>${level.name}</span>` +
    `<em>${level.color} · 字 ${level.glyph} · 弧线 ${level.rings} 层</em></figcaption></figure>`
  )
}).join('\n')

const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>CycloneStudio · F13 风格风暴图标（自绘）</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 28px 32px 40px; background: #0a1120; color: #dfe8ff; font: 14px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; }
  h1 { margin: 0 0 6px; font-size: 22px; font-weight: 650; letter-spacing: .3px; }
  p.lead { margin: 0 0 6px; color: #93a5cc; }
  p.lead code { color: #c9d8ff; }
  .grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; margin-top: 22px; }
  .tile { margin: 0; padding: 14px 10px 10px; border-radius: 12px; background: #0f1a30; border: 1px solid #1d2c4f; text-align: center; }
  .icon { width: 100%; max-width: 170px; aspect-ratio: 1; display: block; margin: 0 auto; }
  figcaption { margin-top: 6px; font-size: 13px; }
  figcaption b { font-size: 15px; letter-spacing: .4px; }
  figcaption span { color: #9fb2de; margin-left: 4px; }
  figcaption em { display: block; margin-top: 3px; font-style: normal; font-size: 11px; color: #6f83ad; }
  footer { margin-top: 20px; color: #7d90b8; font-size: 12.5px; }
  .legend { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 14px; color: #9fb2de; font-size: 13px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; }
</style>
<h1>F13 风格风暴图标 · 自绘素材</h1>
<p class="lead">全部由 <code>src/lib/storm-icons.js</code> 参数化生成（原创路径，无第三方素材）。三层叠加：主体每帧转 3°、外圈弧线每帧转 4°、等级字静止。</p>
<div class="legend">
  <span><i style="background:#008dff"></i>TD 热带低压</span>
  <span><i style="background:#00ff16"></i>TS 热带风暴</span>
  <span><i style="background:#ffdf00"></i>C1</span>
  <span><i style="background:#ffa000"></i>C2</span>
  <span><i style="background:#ff6b00"></i>C3</span>
  <span><i style="background:#ff0000"></i>C4</span>
  <span><i style="background:#ff0099"></i>C5</span>
  <span><i style="background:#5c00ff"></i>SD</span>
  <span><i style="background:#c1ffc6"></i>SS</span>
  <span><i style="background:#00ff15"></i>EX</span>
  <span><i style="background:#7df9ff"></i>L 低压区</span>
  <span><i style="background:#818181"></i>R 残余低涡</span>
  <span><i style="background:#c0c0c0"></i>UN 未知</span>
</div>
<div class="grid">
${tiles}
</div>
<footer>本页为自包含预览（内联 SVG + SMIL 动画），可直接在浏览器打开；导出的 <code>public/storm-icons/*.svg</code> 是可分层叠加的静态素材。</footer>
</html>
`

const previewPath = join(root, 'docs', 'storm-icons-preview.html')
writeFileSync(previewPath, html, 'utf8')

console.log(`storm icons: ${written} svg files -> public/storm-icons`)
console.log(`preview: docs/storm-icons-preview.html`)
