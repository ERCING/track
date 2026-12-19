import { useCallback, useReducer } from 'react'

export const MAX_HISTORY = 120

const resolve = (next, present) => (typeof next === 'function' ? next(present) : next)

/**
 * 撤销 / 重做的纯状态机（不依赖 React，便于单测）。
 * state = { past, present, future, mergeKey }
 *
 * - commit(next, mergeKey?)：记录一次可撤销的改动。传入相同的 mergeKey 连续提交
 *   （例如在一个输入框里逐字改名）会合并成一步撤销，直到 endMerge()、undo/redo、
 *   mark() 或换一个 mergeKey 为止。
 * - set(next)：只更新当前值，不入历史（拖拽过程中的连续更新）
 * - mark()：把当前值压入历史（先标记、后连续更新的拖拽场景）
 * - undo(expected?)：给了 expected 时，只有当前值仍严格等于它才撤销
 */
export function historyReducer(h, action) {
  switch (action.type) {
    case 'set':
      return { ...h, present: resolve(action.next, h.present) }
    case 'commit': {
      const value = resolve(action.next, h.present)
      if (value === h.present) return h
      if (action.mergeKey && h.mergeKey === action.mergeKey) {
        return { ...h, present: value, future: [] }
      }
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: value,
        future: [],
        mergeKey: action.mergeKey || null,
      }
    }
    case 'endMerge':
      return h.mergeKey === null ? h : { ...h, mergeKey: null }
    case 'mark':
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: h.present,
        future: [],
        mergeKey: null,
      }
    case 'undo': {
      if (!h.past.length) return h
      if (action.expected !== undefined && h.present !== action.expected) return h
      return {
        past: h.past.slice(0, -1),
        present: h.past[h.past.length - 1],
        future: [h.present, ...h.future],
        mergeKey: null,
      }
    }
    case 'redo': {
      if (!h.future.length) return h
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: h.future[0],
        future: h.future.slice(1),
        mergeKey: null,
      }
    }
    case 'reset':
      return { past: [], present: action.value, future: [], mergeKey: null }
    default:
      return h
  }
}

/** 面向「整份风暴数据」的撤销 / 重做 hook，逻辑在 historyReducer */
export function useHistory(initialState) {
  const [history, dispatch] = useReducer(historyReducer, initialState, (value) => ({
    past: [],
    present: value,
    future: [],
    mergeKey: null,
  }))

  const set = useCallback((next) => dispatch({ type: 'set', next }), [])
  const commit = useCallback((next, mergeKey) => dispatch({ type: 'commit', next, mergeKey }), [])
  const endMerge = useCallback(() => dispatch({ type: 'endMerge' }), [])
  const mark = useCallback(() => dispatch({ type: 'mark' }), [])
  const undo = useCallback((expected) => dispatch({ type: 'undo', expected }), [])
  const redo = useCallback(() => dispatch({ type: 'redo' }), [])
  const reset = useCallback((value) => dispatch({ type: 'reset', value }), [])

  return {
    state: history.present,
    set,
    commit,
    endMerge,
    mark,
    undo,
    redo,
    reset,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  }
}
