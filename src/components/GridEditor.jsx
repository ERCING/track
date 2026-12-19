import { useEffect, useMemo, useState } from 'react'
import { INTENSITY_ORDER, TYPE_ORDER, intensityFromWind, intensityMeta, snapWind, typeMeta } from '../lib/storm.js'

/** 可编辑列定义：parse 把文本转成存进数据的值，format 反向显示 */
const COLS = [
  {
    key: 'time',
    label: '时间(UTC)',
    width: 132,
    align: 'left',
    parse: (text) => (/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(text.trim()) ? text.trim() : null),
    format: (point) => point.time || '',
  },
  { key: 'lat', label: '纬度', width: 68, align: 'right', parse: toNumberOrNull, format: (p) => String(p.lat) },
  { key: 'lon', label: '经度', width: 68, align: 'right', parse: toNumberOrNull, format: (p) => String(p.lon) },
  { key: 'type', label: '性质', width: 92, align: 'left', select: TYPE_ORDER, optionLabel: (key) => typeMeta(key).name },
  { key: 'intensity', label: '强度', width: 104, align: 'left', select: INTENSITY_ORDER, optionLabel: (key) => intensityMeta(key).name },
  { key: 'pressure', label: '气压(hPa)', width: 82, align: 'right', parse: toNumberOrNull, format: (p) => (p.pressure == null ? '' : String(p.pressure)) },
  { key: 'wind', label: '风速(kt)', width: 82, align: 'right', parse: toNumberOrNull, format: (p) => (p.wind == null ? '' : String(p.wind)) },
  { key: 'note', label: '备注', width: 160, align: 'left', parse: (text) => String(text ?? ''), format: (p) => p.note || '' },
]

const VALIDATORS = {
  lat: (value) => value !== null && value >= -90 && value <= 90,
  lon: (value) => value !== null && value >= -180 && value <= 180,
  pressure: (value) => value === null || (value >= 800 && value <= 1100),
  wind: (value) => value === null || (value >= 0 && value <= 400),
}

function toNumberOrNull(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

/** 从报点生成草稿行（全部转成字符串，空值用 ''） */
function draftRow(point) {
  return Object.fromEntries(
    COLS.map((col) => [col.key, col.select ? point[col.key] : (col.format(point) ?? '')]),
  )
}

/** 把草稿行写回报点对象：越界值夹到合法范围，风速按 5 kt 档位吸附并重算强度 */
function applyRow(point, row) {
  const next = { ...point }
  for (const col of COLS) {
    if (col.select) continue
    const parsed = col.parse(row[col.key])
    if (parsed === undefined || parsed === null) continue
    let value = parsed
    if (col.key === 'wind') {
      value = snapWind(value)
      const derived = intensityFromWind(value)
      if (derived) next.intensity = derived
    }
    next[col.key] = value
  }
  return next
}

/**
 * 报点表格批量编辑：类 Excel 网格直接改各字段，「应用」一次性写回路径（可撤销）。
 * 输入期间只更新本地草稿；失焦 / 回车把越界值夹到合法范围；Esc 整体放弃。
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

  /** 失焦 / 回车：把文本规整成合法值（越界夹紧，风速吸附档位） */
  const settle = (index, key) => {
    setRows((prev) => {
      const row = prev[index]
      if (!row) return prev
      const col = COLS.find((item) => item.key === key)
      if (!col || col.select) return prev
      const parsed = col.parse(row[key])
      if (parsed === undefined || parsed === null) {
        // 非法或空文本：退回原值（备注列允许清空，parse 对空串返回 ''）
        return prev.map((item, i) => (i === index ? { ...item, [key]: col.format(storm.points[index]) } : item))
      }
      let value = parsed
      if (value !== null && VALIDATORS[key] && !VALIDATORS[key](value)) {
        const ranges = { lat: [-90, 90], lon: [-180, 180], pressure: [800, 1100], wind: [0, 400] }
        const [min, max] = ranges[key]
        value = Math.round(Math.min(max, Math.max(min, value)))
      }
      let next = { ...row, [key]: value === null ? '' : String(value) }
      if (key === 'wind' && value !== null) {
        const derived = intensityFromWind(value)
        if (derived) next = { ...next, intensity: derived }
      }
      return prev.map((item, i) => (i === index ? next : item))
    })
  }

  /** 键盘导航：上下移动行，左右移动列；回车确认并下移一格 */
  const handleKeyDown = (event, index, colIndex) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      settle(index, COLS[colIndex].key)
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const nextRow = index + (event.key === 'ArrowUp' ? -1 : 1)
    if (nextRow < 0 || nextRow >= rows.length) return
    event.preventDefault()
    settle(index, COLS[colIndex].key)
    const cell = document.querySelector(`[data-grid-cell="${nextRow}-${colIndex}"]`)
    cell?.focus()
    cell?.select?.()
  }

  const handleApply = () => {
    const points = rows.map((row, index) => applyRow(storm.points[index], row))
    onApply(points)
  }

  const changedCount = useMemo(() => {
    let count = 0
    rows.forEach((row, index) => {
      const point = storm.points[index]
      if (!point) return
      for (const col of COLS) {
        const original = col.select ? point[col.key] : col.format(point)
        if (String(row[col.key]) !== String(original ?? '')) {
          count += 1
          break
        }
      }
    })
    return count
  }, [rows, storm.points])

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-grid">
        <header className="modal-head">
          <h2>批量编辑报点 · {storm.name || '未命名路径'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">✕</button>
        </header>

        <div className="modal-body grid-editor-body">
          <p className="panel-tip">
            像表格一样直接改各列，失焦或回车自动规整（气压 800–1100、风速按 5 kt 档位吸附并联动强度）。
            「应用」整体写入当前路径，可撤销；Esc 放弃全部修改。
          </p>
          <div className="grid-scroll">
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="grid-index">#</th>
                  {COLS.map((col) => (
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
                      {COLS.map((col, colIndex) => (
                        <td key={col.key} data-grid-cell={`${index}-${colIndex}`}>
                          {col.select ? (
                            <select
                              value={row[col.key]}
                              onChange={(event) => patchCell(index, col.key, event.target.value)}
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