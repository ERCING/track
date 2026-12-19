import test from 'node:test'
import assert from 'node:assert/strict'
import {
  STORAGE_KEY,
  findLegacyProject,
  listSaves,
  removeSave,
  saveLocal,
  serializeProject,
  writeSave,
} from '../src/lib/project.js'

const SAVES_INDEX_KEY = `${STORAGE_KEY}/saves`
const SAVE_ITEM_PREFIX = `${STORAGE_KEY}/save/`

/** 装一个可注入故障的 localStorage 替身 */
function installStorage(shouldFail) {
  const map = new Map()
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (shouldFail?.(key, map)) throw new Error('QuotaExceededError')
      map.set(key, String(value))
    },
    removeItem: (key) => {
      if (shouldFail?.(`remove:${key}`, map)) throw new Error('SecurityError')
      map.delete(key)
    },
    clear: () => map.clear(),
  }
  return map
}

const payload = (name) => ({ storms: [{ id: 's1', name, season: '2026', points: [] }], view: null })

test('saveLocal 成功返回 true；存储不可用返回 false 而不抛异常', () => {
  installStorage()
  assert.equal(saveLocal({ storms: [] }), true)
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY)), { storms: [] })

  installStorage(() => true)
  assert.equal(saveLocal({ storms: [] }), false)
})

test('writeSave 同时写存档内容与索引，listSaves 能看到', () => {
  const map = installStorage()
  const { id, list } = writeSave({ name: '海葵', payload: payload('海葵') })
  assert.equal(list.length, 1)
  assert.equal(list[0].name, '海葵')
  assert.ok(map.has(`${SAVE_ITEM_PREFIX}${id}`))
  assert.ok(map.has(SAVES_INDEX_KEY))
  assert.equal(listSaves()[0].id, id)
})

test('索引写入失败时 writeSave 抛错并回滚，不留孤儿存档', () => {
  const map = installStorage((key) => key === SAVES_INDEX_KEY)
  assert.throws(() => writeSave({ name: '孤儿', payload: payload('孤儿') }), /保存失败/)
  const orphanKeys = [...map.keys()].filter((key) => key.startsWith(SAVE_ITEM_PREFIX))
  assert.equal(orphanKeys.length, 0)
  assert.equal(listSaves().length, 0)
})

test('覆盖已有存档时索引写入失败：抛错且旧内容保持不变', () => {
  const map = installStorage()
  const { id } = writeSave({ name: '旧', payload: payload('旧') })
  const oldRaw = map.get(`${SAVE_ITEM_PREFIX}${id}`)
  const failing = installStorage((key) => key === SAVES_INDEX_KEY)
  failing.set(SAVES_INDEX_KEY, map.get(SAVES_INDEX_KEY))
  failing.set(`${SAVE_ITEM_PREFIX}${id}`, oldRaw)
  assert.throws(() => writeSave({ id, name: '新', payload: payload('新') }), /保存失败/)
  assert.equal(failing.get(`${SAVE_ITEM_PREFIX}${id}`), oldRaw)
})

test('removeSave 删除内容与索引；存储不可用时抛错而不是假装成功', () => {
  installStorage()
  const { id } = writeSave({ name: '待删', payload: payload('待删') })
  assert.equal(removeSave(id).length, 0)
  assert.equal(listSaves().length, 0)

  installStorage(() => true)
  assert.throws(() => removeSave('whatever'), /删除失败/)
})

test('findLegacyProject 读出退役存储键里的旧工程，且不修改原键', () => {
  const map = installStorage()
  assert.equal(findLegacyProject(), null)

  const legacy = { format: 'typhoon-track-plotter', version: 3, storms: [payload('旧').storms[0]], view: null }
  const raw = JSON.stringify(legacy)
  map.set('typhoon-track-plotter/v1', raw)

  const found = findLegacyProject()
  assert.equal(found.key, 'typhoon-track-plotter/v1')
  assert.equal(found.payload.storms[0].name, '旧')
  assert.equal(map.get('typhoon-track-plotter/v1'), raw)
  // 新键仍为空，说明只是读取而非迁移
  assert.equal(map.has(STORAGE_KEY), false)
})

test('findLegacyProject 跳过损坏的旧数据', () => {
  const map = installStorage()
  map.set('typhoon-track-plotter/v1', '{"format":"typhoon-track-plotter","version":3,"storms":')
  assert.equal(findLegacyProject(), null)
})

test('serializeProject 产物能被 findLegacyProject 读回（键格式一致）', () => {
  const map = installStorage()
  const saved = serializeProject([{ id: 's1', name: 'MILTON', season: '2024', points: [] }], { centerLon: 0, centerLat: 0, scale: 4 })
  map.set('typhoon-track-plotter/v1', JSON.stringify(saved))
  const found = findLegacyProject()
  assert.equal(found.payload.storms[0].name, 'MILTON')
  assert.equal(found.payload.view.scale, 4)
})
