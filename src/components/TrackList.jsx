import { formatAce, stormAce } from '../lib/ace.js'
import { intensityMeta } from '../lib/storm.js'

export default function TrackList({ storms, activeId, onActivate, onDelete }) {
  if (!storms.length) {
    return (
      <div className="empty-state">
        <p className="empty-title">还没有路径</p>
        <p className="empty-desc">
          点「新建路径」开始一条新路径，或直接在地图上报点自动创建。
        </p>
      </div>
    )
  }

  return (
    <ul className="track-rows">
      {storms.map((storm, index) => {
        const active = storm.id === activeId
        const distinct = new Set(storm.points.map((p) => p.intensity))
        const badge = [...distinct]
          .sort((a, b) => intensityMeta(a).short.localeCompare(intensityMeta(b).short))
          .slice(0, 6)
        return (
          <li key={storm.id}>
            <div
              className={`track-row ${active ? 'track-row-active' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => onActivate(storm.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onActivate(storm.id)
                }
              }}
            >
              <span className="track-index">{index + 1}</span>
              <span className="track-main">
                <span className="track-name">
                  {storm.name || '未命名路径'}
                  {active && <em className="track-badge">当前</em>}
                </span>
                <span className="track-sub">
                  {storm.season ? `${storm.season}年 · ` : ''}
                  {storm.points.length} 个报点 · ACE {formatAce(stormAce(storm))}
                </span>
              </span>
              <span className="track-colors">
                {badge.map((key) => (
                  <i key={key} style={{ background: intensityMeta(key).color }} />
                ))}
              </span>
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                title="删除该路径"
                onClick={(event) => {
                  event.stopPropagation()
                  onDelete(storm.id)
                }}
              >
                ✕
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
