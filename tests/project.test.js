import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  parseProject,
  reassignIds,
  safeFileName,
  serializeProject,
  toCsv,
} from '../src/lib/project.js'

const storm = {
  id: 's1',
  name: 'HAIKUI',
  season: '2026',
  basin: 'WP',
  number: '13',
  points: [{ id: 'p1', lat: 12.9, lon: 151.6, time: '2026-09-01T00:00', type: 'TC', intensity: 'TD', pressure: 1004, wind: 25, note: '' }],
}

test('工程序列化往返', () => {
  const text = JSON.stringify(serializeProject([storm], { centerLon: 130, centerLat: 20, scale: 10 }))
  const parsed = parseProject(text)
  assert.equal(parsed.storms.length, 1)
  assert.equal(parsed.storms[0].name, 'HAIKUI')
  assert.deepEqual(parsed.storms[0].points[0].lat, 12.9)
  assert.deepEqual(parsed.view, { centerLon: 130, centerLat: 20, scale: 10 })
})

test('v1/v2 单路径工程迁移为一条路径', () => {
  const legacy = { format: PROJECT_FORMAT, version: 2, storm: { name: '旧工程', points: [{ lat: 10, lon: 120, time: '2020-01-01T00:00' }] }, view: null }
  const parsed = parseProject(JSON.stringify(legacy))
  assert.equal(parsed.storms.length, 1)
  assert.equal(parsed.storms[0].name, '旧工程')
  assert.equal(parsed.storms[0].points[0].intensity, 'TD')
})

test('拒绝格式不符、版本过新、坐标越界的工程', () => {
  assert.throws(() => parseProject('not json'), /不是有效的 JSON/)
  assert.throws(() => parseProject(JSON.stringify({ format: 'other', version: 3 })), /format 标识不匹配/)
  assert.throws(() => parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION + 1, storms: [] })), /版本过新/)
  assert.throws(
    () => parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 3, storms: [{ points: [{ lat: 91, lon: 0 }] }] })),
    /纬度无效/,
  )
  assert.throws(
    () => parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 3, storms: [{ points: [{ lat: 0, lon: 181 }] }] })),
    /经度无效/,
  )
})

test('reassignIds 给路径和报点换新 id', () => {
  const [copy] = reassignIds([storm])
  assert.notEqual(copy.id, 's1')
  assert.notEqual(copy.points[0].id, 'p1')
  assert.equal(copy.points[0].lat, 12.9)
})

test('toCsv 处理逗号/引号/换行并附 ACE 汇总', () => {
  const s = { ...storm, name: 'A,"B"', points: [{ ...storm.points[0], note: '第一行\n第二行', wind: 40, intensity: 'TS' }] }
  const csv = toCsv([{ storm: s, points: s.points }])
  assert.ok(csv.includes('"A,""B"""'))
  assert.ok(csv.includes('"第一行\n第二行"'))
  assert.ok(csv.includes('ACE 汇总'))
  assert.ok(csv.includes('0.16'))
})

test('safeFileName 去掉非法字符并回退', () => {
  assert.equal(safeFileName('a/b:c*?d', 'x'), 'a_b_c_d')
  assert.equal(safeFileName('   ', '台风路径'), '台风路径')
})
