import { useCallback, useState } from 'react'

const MAX_HISTORY = 120

/**
 * 面向「整份风暴数据」的撤销 / 重做。
 *
 * - commit(next)：记录一次可撤销的改动
 * - set(next)：只更新当前值，不入历史（用于拖拽过程中的连续更新）
 * - mark()：把当前值压入历史，供「先标记、后连续更新」的拖拽场景使用
 */
export function useHistory(initialState) {
  const [history, setHistory] = useState({ past: [], present: initialState, future: [] })

  const set = useCallback((next) => {
    setHistory((h) => ({
      ...h,
      present: typeof next === 'function' ? next(h.present) : next,
    }))
  }, [])

  const commit = useCallback((next) => {
    setHistory((h) => {
      const value = typeof next === 'function' ? next(h.present) : next
      if (value === h.present) return h
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: value,
        future: [],
      }
    })
  }, [])

  const mark = useCallback(() => {
    setHistory((h) => ({
      past: [...h.past, h.present].slice(-MAX_HISTORY),
      present: h.present,
      future: [],
    }))
  }, [])

  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.past.length) return h
      return {
        past: h.past.slice(0, -1),
        present: h.past[h.past.length - 1],
        future: [h.present, ...h.future],
      }
    })
  }, [])

  const redo = useCallback(() => {
    setHistory((h) => {
      if (!h.future.length) return h
      return {
        past: [...h.past, h.present],
        present: h.future[0],
        future: h.future.slice(1),
      }
    })
  }, [])

  const reset = useCallback((value) => {
    setHistory({ past: [], present: value, future: [] })
  }, [])

  return {
    state: history.present,
    set,
    commit,
    mark,
    undo,
    redo,
    reset,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  }
}
