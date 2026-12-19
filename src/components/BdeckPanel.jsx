import { useEffect, useMemo, useState } from 'react'
import { formatBdeck, parseBdeck } from '../lib/bdeck.js'

/**
 * 软件内编辑某条路径的 b-deck 文本（ATCF BEST track）。
 * 「应用」把文本解析回报点并覆盖这条路径，可撤销。
 */
export default function BdeckPanel({ storm, onApply, onClose }) {
  const initialText = useMemo(() => formatBdeck([storm]).text, [storm])
  const [text, setText] = useState(initialText)

  useEffect(() => {
    setText(initialText)
  }, [initialText])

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

  const parsed = useMemo(() => {
    const result = parseBdeck(text)
    return {
      storm: result.storms[0] || null,
      groups: result.storms.length,
      count: result.storms.reduce((sum, item) => sum + item.points.length, 0),
      skipped: result.skipped,
      nonBest: result.nonBest,
      duplicates: result.duplicates,
      conflicts: result.conflicts.length,
      unknownStatus: result.unknownStatus,
    }
  }, [text])

  const canApply = Boolean(parsed.storm && parsed.count > 0)

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-wide">
        <header className="modal-head">
          <h2>编辑 b-deck · {storm.name || '未命名路径'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">✕</button>
        </header>

        <div className="modal-body">
          <p className="panel-tip">
            直接改下面的 ATCF b-deck 文本（每行一个报点），点「应用」覆盖当前路径。风圈字段一律写 0。
          </p>
          <textarea
            className="bdeck-input"
            value={text}
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
            aria-label="b-deck 文本"
          />
        </div>

        <div className="modal-body bdeck-status">
          {parsed.count === 0 ? (
            <span className="field-error">没有解析到有效报点，请检查格式</span>
          ) : (
            <span>
              可应用 {parsed.count} 个报点
              {parsed.skipped ? `，${parsed.skipped} 行无法识别（会被忽略）` : ''}
              {parsed.nonBest ? `，忽略非 BEST 行 ${parsed.nonBest} 行` : ''}
              {parsed.duplicates ? `，同时次重复 ${parsed.duplicates} 行（保留先出现的一行）` : ''}
              {parsed.conflicts ? `，其中 ${parsed.conflicts} 个时次数值不一致` : ''}
              {parsed.groups > 1 ? `，文本中有 ${parsed.groups} 组路径（只应用第一组）` : ''}
              {parsed.unknownStatus.length ? `，未知状态码 ${parsed.unknownStatus.join('、')}` : ''}
            </span>
          )}
        </div>

        <footer className="modal-foot">
          <div className="spacer" />
          <button type="button" className="btn" onClick={() => setText(initialText)} disabled={text === initialText}>
            还原
          </button>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(parsed.storm)} disabled={!canApply}>
            应用
          </button>
        </footer>
      </div>
    </div>
  )
}
