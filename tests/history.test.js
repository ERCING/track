import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_HISTORY, historyReducer } from '../src/hooks/useHistory.js'

const init = (value = []) => ({ past: [], present: value, future: [], mergeKey: null })
const run = (state, ...actions) => actions.reduce(historyReducer, state)

test('commit 压入历史，undo / redo 往返', () => {
  let s = init('a')
  s = historyReducer(s, { type: 'commit', next: 'b' })
  s = historyReducer(s, { type: 'commit', next: 'c' })
  assert.deepEqual(s.past, ['a', 'b'])
  s = historyReducer(s, { type: 'undo' })
  assert.equal(s.present, 'b')
  assert.deepEqual(s.future, ['c'])
  s = historyReducer(s, { type: 'redo' })
  assert.equal(s.present, 'c')
  assert.deepEqual(s.future, [])
})

test('commit 支持函数式更新；值未变不产生历史', () => {
  let s = init(1)
  s = historyReducer(s, { type: 'commit', next: (v) => v + 1 })
  assert.equal(s.present, 2)
  const same = historyReducer(s, { type: 'commit', next: (v) => v })
  assert.equal(same, s)
  assert.equal(same.past.length, 1)
})

test('历史最多保留 MAX_HISTORY 步', () => {
  let s = init(0)
  for (let i = 1; i <= MAX_HISTORY + 20; i += 1) s = historyReducer(s, { type: 'commit', next: i })
  assert.equal(s.past.length, MAX_HISTORY)
  assert.equal(s.past[0], 20)
})

test('redo 之后 past 也不会超过上限', () => {
  let s = init(0)
  for (let i = 1; i <= MAX_HISTORY; i += 1) s = historyReducer(s, { type: 'commit', next: i })
  assert.equal(s.past.length, MAX_HISTORY)
  s = historyReducer(s, { type: 'undo' })
  assert.equal(s.past.length, MAX_HISTORY - 1)
  s = historyReducer(s, { type: 'redo' })
  assert.equal(s.past.length, MAX_HISTORY)
})

test('相同 mergeKey 的连续 commit 合并为一步，endMerge 后另起一步', () => {
  let s = init('')
  for (const text of ['海', '海葵', '海葵2']) s = historyReducer(s, { type: 'commit', next: text, mergeKey: 'rename:1:name' })
  assert.equal(s.present, '海葵2')
  assert.equal(s.past.length, 1)
  assert.equal(s.past[0], '')
  s = historyReducer(s, { type: 'endMerge' })
  assert.equal(s.mergeKey, null)
  s = historyReducer(s, { type: 'commit', next: '海葵3', mergeKey: 'rename:1:name' })
  assert.equal(s.past.length, 2)
  // 不同的字段 / 路径使用不同的 mergeKey，不会互相合并
  s = historyReducer(s, { type: 'commit', next: '2026', mergeKey: 'rename:1:season' })
  assert.equal(s.past.length, 3)
})

test('undo / redo / mark 都会结束合并会话', () => {
  let s = init('')
  s = historyReducer(s, { type: 'commit', next: 'a', mergeKey: 'k' })
  s = historyReducer(s, { type: 'undo' })
  assert.equal(s.mergeKey, null)
  s = historyReducer(s, { type: 'commit', next: 'b', mergeKey: 'k' })
  assert.equal(s.past.length, 1)
  s = historyReducer(s, { type: 'mark' })
  assert.equal(s.mergeKey, null)
})

test('undo(expected)：当前值已不是那次操作的结果时不撤销', () => {
  let s = init('a')
  s = historyReducer(s, { type: 'commit', next: 'b' }) // 删除
  s = historyReducer(s, { type: 'commit', next: 'c' }) // 之后的另一次操作
  const stale = historyReducer(s, { type: 'undo', expected: 'b' })
  assert.equal(stale, s)
  const fresh = historyReducer(s, { type: 'undo', expected: 'c' })
  assert.equal(fresh.present, 'b')
})

test('mark + set 把连续更新记成一步；reset 清空历史', () => {
  let s = init('a')
  s = historyReducer(s, { type: 'mark' })
  s = historyReducer(s, { type: 'set', next: 'a1' })
  s = historyReducer(s, { type: 'set', next: 'a2' })
  assert.equal(s.past.length, 1)
  assert.equal(s.present, 'a2')
  s = historyReducer(s, { type: 'undo' })
  assert.equal(s.present, 'a')
  s = historyReducer(s, { type: 'reset', value: 'z' })
  assert.deepEqual(s, { past: [], present: 'z', future: [], mergeKey: null })
})

test('空历史时 undo / redo 不改变状态', () => {
  const s = init('a')
  assert.equal(historyReducer(s, { type: 'undo' }), s)
  assert.equal(historyReducer(s, { type: 'redo' }), s)
})
