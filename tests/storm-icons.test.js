import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  ICON_KEYS,
  ICON_LAYERS,
  ICON_LEVELS,
  ICON_MIN,
  ICON_ROTATION,
  ICON_VIEW,
  STORM_SHAPE,
  glyphMarkup,
  iconKeyFor,
  ringsMarkup,
  stormIconLayerSvg,
  stormIconSvg,
  stormMarkup,
} from '../src/lib/storm-icons.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('荧光配色表与调研结论一致', () => {
  const expected = {
    TD: '#008dff',
    TS: '#00ff16',
    C1: '#ffdf00',
    C2: '#ffa000',
    C3: '#ff6b00',
    C4: '#ff0000',
    C5: '#ff0099',
    SD: '#5c00ff',
    SS: '#c1ffc6',
    EX: '#00ff15',
    L: '#7df9ff',
    R: '#818181',
  }
  for (const [key, color] of Object.entries(expected)) {
    assert.equal(ICON_LEVELS[key].color, color, key)
  }
  for (const key of ICON_KEYS) {
    assert.match(ICON_LEVELS[key].color, /^#[0-9a-f]{6}$/i, key)
    assert.match(ICON_LEVELS[key].glyph, /^#[0-9a-f]{6}$/i, key)
  }
})

test('外圈弧线只给 C2 及以上', () => {
  assert.equal(ringsMarkup('TD'), null)
  assert.equal(ringsMarkup('TS'), null)
  assert.equal(ringsMarkup('C1'), null)
  assert.equal(ringsMarkup('SD'), null)
  assert.ok(ringsMarkup('C2'))
  assert.ok(ringsMarkup('C3'))
  assert.ok(ringsMarkup('C4'))
  assert.ok(ringsMarkup('C5'))
  // C4/C5 多一层 extra arcs：外圈 3 段细弧
  const c2 = (ringsMarkup('C2').match(/<path/g) || []).length
  const c4 = (ringsMarkup('C4').match(/<path/g) || []).length
  assert.equal(c2, 2)
  assert.equal(c4, 5)
})

test('报点 → 图标等级键', () => {
  const cases = [
    [{ type: 'TC', intensity: 'TD' }, 'TD'],
    [{ type: 'TC', intensity: 'TS' }, 'TS'],
    [{ type: 'TC', intensity: 'C5' }, 'C5'],
    [{ type: 'TC', intensity: 'UN' }, 'UN'],
    [{ type: 'ST', intensity: 'TD' }, 'SD'],
    [{ type: 'ST', intensity: 'TS' }, 'SS'],
    [{ type: 'ST', intensity: 'C3' }, 'SS'],
    [{ type: 'EX', intensity: 'C5' }, 'EX'],
    [{ type: 'DB', intensity: 'TD' }, 'L'],
    [{ type: 'LO', intensity: 'TS' }, 'R'],
    [{}, 'TD'],
    [null, 'UN'],
  ]
  for (const [point, expected] of cases) {
    assert.equal(iconKeyFor(point), expected, JSON.stringify(point))
  }
})

test('每个等级的三层都生成合法 SVG，且不含 NaN', () => {
  for (const key of ICON_KEYS) {
    for (const layer of ICON_LAYERS) {
      const svg = stormIconLayerSvg(key, layer)
      if (layer === 'rings' && !ICON_LEVELS[key].rings) {
        assert.equal(svg, null, `${key}/${layer}`)
        continue
      }
      assert.ok(svg && svg.startsWith('<svg'), `${key}/${layer}`)
      assert.ok(svg.endsWith('</svg>'), `${key}/${layer}`)
      assert.doesNotMatch(svg, /NaN|undefined/, `${key}/${layer}`)
    }
    const icon = stormIconSvg(key)
    assert.ok(icon.includes(ICON_LEVELS[key].color), key)
    assert.ok(icon.includes(ICON_LEVELS[key].text), key)
    assert.equal((icon.match(/<svg/g) || []).length, 1, key)
    assert.doesNotMatch(icon, /NaN|undefined/, key)
  }
})

test('三层标记共用同一坐标系且圆心在 (50, 50)', () => {
  const storm = stormMarkup('C5')
  const glyph = glyphMarkup('C5')
  const rings = ringsMarkup('C5')
  assert.ok(storm.includes('cx="50" cy="50"'))
  assert.ok(glyph.includes('x="50"'))
  assert.ok(rings.includes('A'))
  // 渐变 id 按等级加前缀，多个图标内联到同一页时不会互相覆盖
  assert.ok(storm.includes('id="si-C5-glow"'))
  assert.ok(rings.includes('id="si-C5-rg0"'))
  assert.notEqual(stormMarkup('TD').match(/id="[^"]+"/)[0], stormMarkup('C5').match(/id="[^"]+"/)[0])
  // 画布留出余量装下翼尖：viewBox 从 ICON_MIN 开始、边长 ICON_VIEW
  const svg = stormIconSvg('C5')
  assert.ok(svg.includes(`viewBox="${ICON_MIN} ${ICON_MIN} ${ICON_VIEW} ${ICON_VIEW}"`))
})

test('动画参数：主体 3°/帧、弧线 4°/帧、30fps', () => {
  assert.deepEqual(ICON_ROTATION, { fps: 30, stormDegPerFrame: 3, ringsDegPerFrame: 4 })
})

test('主体结构：两片相隔 180° 的月牙翼（外缘大圆 A + 内缘切圆 B），全部用主色填充', () => {
  assert.equal(STORM_SHAPE.wing.count, 2)
  assert.deepEqual(STORM_SHAPE.wing.offsets, [0, 180])
  for (const key of ICON_KEYS) {
    const storm = stormMarkup(key)
    const fill = ICON_LEVELS[key].color
    const wings = storm.match(new RegExp(`<path d="[^"]+" fill="${fill}"/>`, 'g')) || []
    assert.equal(wings.length, STORM_SHAPE.wing.count, key)
    // 每片翼 = 外缘圆 A 弧 → 内缘圆 B 弧 → 藏在盘下的直弦
    for (const w of wings) {
      const d = (w.match(/ d="([^"]+)"/) || [])[1] || ''
      assert.equal((d.match(/ A/g) || []).length, 2, key)
      assert.ok(d.endsWith(' Z'), key)
    }
    // 另外两条 stroke path 是圆盘上的白色高光弧
    assert.equal((storm.match(/stroke="url\(/g) || []).length, 2, key)
    // 光晕、圆盘、风眼三个圆
    assert.equal((storm.match(/<circle /g) || []).length, 3, key)
    // 圆盘压在花瓣前面：最后一个圆是风眼，倒数第二个是圆盘
    assert.ok(storm.endsWith(`<circle cx="50" cy="50" r="${ICON_LEVELS[key].eye}" fill="#fffcff"/>`), key)
  }
  // 翼尖不超出画布：最远半径 = maxReach × disc，必须落在 viewBox 内
  const maxDisc = Math.max(...ICON_KEYS.map((k) => ICON_LEVELS[k].disc))
  const extreme = 50 + STORM_SHAPE.maxReach * maxDisc
  assert.ok(extreme <= ICON_MIN + ICON_VIEW, `翼尖 ${extreme} 超出画布`)
})

test('public/storm-icons 下的素材与模块输出一致（先跑 build-storm-icons）', () => {
  for (const key of ICON_KEYS) {
    for (const layer of ['storm', 'rings', 'glyph']) {
      const file = join(root, 'public', 'storm-icons', `${layer}-${key}.svg`)
      const expected = stormIconLayerSvg(key, layer)
      if (expected === null) {
        assert.equal(existsSync(file), false, `${layer}-${key}.svg 不应存在`)
        continue
      }
      assert.ok(existsSync(file), `${layer}-${key}.svg 缺失`)
      assert.equal(readFileSync(file, 'utf8').trim(), expected, `${layer}-${key}.svg 过期`)
    }
    const icon = join(root, 'public', 'storm-icons', `icon-${key}.svg`)
    assert.equal(readFileSync(icon, 'utf8').trim(), stormIconSvg(key), `icon-${key}.svg 过期`)
  }
})
