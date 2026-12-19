import { useEffect, useMemo, useState } from 'react'
import { GRID_COLS, applyRow, countChanged, draftRow, pickSelect, settleCell } from '../lib/gridEdit.js'

/**
 * 报点表格批量编辑：类 Excel 网格直接改各字段，「应用」一次性写回路径（可撤销）。
 * 输入期间只更新本地草稿；失焦 / 回车把越界值夹到合法范围；Esc 整体放弃。
 * 纯逻辑在 src/lib/gridEdit.js。
 */
export default function GridEditor({ storm, onApply, onClose }) {
  const initial = useMemo(() => storm.points.map(draftRow), [storm])
  const [rows, setRows] = useState(initial)

  useEffect(() => {
    setRows(initial)
  }, [initial])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const patchCell = (index, key, value) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  }

  /** 下拉列改动：性质直接写入；强度联动风速 */
  const changeSelect = (index, key, value) => {
    setRows((prev) => prev.map((row, i) => (i === index ? pickSelect(row, key, value) : row)))
  }

  /** 失焦 / 回车：把文本规整成合法值（越界夹紧，风速吸附档位并联动强度） */
  const settle = (index, key) => {
    setRows((prev) => {
      const row = prev[index]
      const point = storm.points[index]
      if (!row || !point) return prev
      return prev.map((item, i) => (i === index ? settleCell(item, point, key) : item))
    })
  }

  /** 键盘导航：上下移动行，左右移动列；回车确认并下移一格 */
  const handleKeyDown = (event, index, colIndex) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      settle(index, GRID_COLS[colIndex].key)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const nextRow = index + (event.key === 'ArrowUp' ? -1 : 1)
    if (nextRow < 0 || nextRow >= rows.length) return
    event.preventDefault()
    settle(index, GRID_COLS[colIndex].key)
    const cell = document.querySelector(`[data-grid-cell="${nextRow}-${colIndex}"]`)
    cell?.focus()
    cell?.select?.()
  }

  const handleApply = () => {
    onApply(rows.map((row, index) => applyRow(storm.points[index], row)))
  }

  const changedCount = useMemo(() => countChanged(rows, storm.points), [rows, storm.points])

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-grid">
        <header className="modal-head">
          <h2>批量编辑报点 · {storm.name || '未命名路径'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">✕</button>
        </header>

        <div className="modal-body grid-editor-body">
          <p className="panel-tip">
            像表格一样直接改各列，失焦或回车自动规整（气压 800–1100、风速按 5 kt 档位吸附）。
            改风速会联动强度；改强度会填入该等级的代表风速；气压、风速留空表示未知。
            「应用」整体写入当前路径，可撤销；Esc 放弃全部修改。
          </p>
          <div className="grid-scroll">
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="grid-index">#</th>
                  {GRID_COLS.map((col) => (
                    <th key={col.key} style={{ width: col.width }}>{col.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const point = storm.points[index]
                  return (
                    <tr key={point.id}>
                      <td className="grid-index">{index + 1}</td>
                      {GRID_COLS.map((col, colIndex) => (
                        <td key={col.key} data-grid-cell={`${index}-${colIndex}`}>
                          {col.select ? (
                            <select
                              value={row[col.key]}
                              onChange={(event) => changeSelect(index, col.key, event.target.value)}
                              aria-label={col.label}
                            >
                              {col.select.map((key) => (
                                <option key={key} value={key}>{col.optionLabel(key)}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              inputMode={col.key === 'note' || col.key === 'time' ? 'text' : 'decimal'}
                              style={{ textAlign: col.align }}
                              value={row[col.key]}
                              onChange={(event) => patchCell(index, col.key, event.target.value)}
                              onBlur={() => settle(index, col.key)}
                              onKeyDown={(event) => handleKeyDown(event, index, colIndex)}
                              aria-label={`${col.label} 第 ${index + 1} 个报点`}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        <footer className="modal-foot">
          <span className="grid-status">
            {changedCount ? `${changedCount} 个报点有改动` : '没有改动'}
          </span>
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={handleApply} disabled={!changedCount}>
            应用
          </button>
        </footer>
      </div>
    </div>
  )
}
