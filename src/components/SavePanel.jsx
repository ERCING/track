import { useEffect, useState } from 'react'

function formatWhen(ts) {
  const d = new Date(ts || Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 软件内存档：多份命名存档的新建 / 覆盖 / 读取 / 删除。
 * 存档存在浏览器（或桌面端）本地存储里，和「导出工程文件」互不影响。
 */
export default function SavePanel({ saves, activeSave, defaultName, onSaveNew, onOverwrite, onLoad, onDelete, onClose }) {
  const [name, setName] = useState('')

  useEffect(() => {
    setName(activeSave?.name || defaultName || '')
  }, [activeSave, defaultName])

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

  const submit = (event) => {
    event.preventDefault()
    onSaveNew(name.trim() || '未命名存档')
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-wide">
        <header className="modal-head">
          <h2>存档</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">✕</button>
        </header>

        <form className="modal-body" onSubmit={submit}>
          <label className="field">
            <span className="field-label">
              存档名称
              <em className="field-hint">存档保存在软件内部，换电脑前请用「导出工程文件」带走</em>
            </span>
            <input
              type="text"
              placeholder="如：2024 西北太平洋"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
          </label>
          <div className="save-actions">
            <button type="submit" className="btn btn-primary">
              保存为新存档
            </button>
            {activeSave && (
              <button
                type="button"
                className="btn"
                onClick={() => onOverwrite(activeSave.id, name.trim() || activeSave.name)}
              >
                覆盖「{activeSave.name}」
              </button>
            )}
          </div>
        </form>

        <div className="modal-body save-list-body">
          {saves.length === 0 ? (
            <div className="empty-state">
              <p className="empty-title">还没有存档</p>
              <p className="empty-desc">输入名称后点「保存为新存档」，就能在这里随时读回来。</p>
            </div>
          ) : (
            <ul className="save-list">
              {saves.map((item) => {
                const active = activeSave && activeSave.id === item.id
                return (
                  <li key={item.id} className={`save-row ${active ? 'save-row-active' : ''}`}>
                    <span className="save-main">
                      <strong>{item.name}</strong>
                      <span className="save-sub">
                        {formatWhen(item.savedAt)} · {item.trackCount} 条路径 · {item.pointCount} 个报点
                        {active && ' · 当前'}
                      </span>
                    </span>
                    <span className="save-row-actions">
                      <button type="button" className="btn" onClick={() => onLoad(item.id)}>
                        读取
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => onOverwrite(item.id, item.name)}
                        title="用当前工程覆盖这份存档"
                      >
                        覆盖
                      </button>
                      <button type="button" className="btn btn-danger" onClick={() => onDelete(item.id)}>
                        删除
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <footer className="modal-foot">
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  )
}
