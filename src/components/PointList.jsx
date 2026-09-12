import ShapeSwatch from './ShapeSwatch.jsx'
import { intensityMeta, typeMeta } from '../lib/storm.js'
import { formatLat, formatLon } from '../lib/projection.js'

export default function PointList({ storm, selectedId, onSelect, onEdit, onDelete, onSortByTime, onClearAll }) {
  const points = storm.points

  if (!points.length) {
    return (
      <div className="empty-state">
        <p className="empty-title">还没有报点</p>
        <p className="empty-desc">在地图上点击任意位置，即可添加第一个报点。</p>
      </div>
    )
  }

  return (
    <div className="point-list">
      <div className="point-list-head">
        <span>共 {points.length} 个报点</span>
        <div className="point-list-actions">
          <button type="button" className="link-btn" onClick={onSortByTime}>
            按时间排序
          </button>
          <button type="button" className="link-btn link-danger" onClick={onClearAll}>
            清空
          </button>
        </div>
      </div>

      <ul className="point-rows">
        {points.map((point, index) => {
          const type = typeMeta(point.type)
          const intensity = intensityMeta(point.intensity)
          // 热带气旋是默认情况，列表里只显示强度；非热带性质才额外标出性质
          const label = point.type === 'TC'
            ? intensity.name
            : `${type.name} · ${intensity.name}`
          const active = point.id === selectedId
          return (
            <li key={point.id}>
              <div
                className={`point-row ${active ? 'point-row-active' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(point.id)}
                onDoubleClick={() => onEdit(point.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect(point.id)
                  }
                }}
              >
                <span className="point-index">{index + 1}</span>
                <span className="point-main">
                  <span className="point-line">
                    <ShapeSwatch shape={type.shape} color={intensity.color} size={11} />
                    <strong>{label}</strong>
                    <span className="point-time">{point.time ? point.time.slice(5, 16).replace('T', ' ') + 'Z' : '未设时间'}</span>
                  </span>
                  <span className="point-sub">
                    {formatLat(point.lat)} {formatLon(point.lon)}
                    {point.pressure != null && ` · ${point.pressure} hPa`}
                    {point.wind != null && ` · ${point.wind} kt`}
                  </span>
                  {point.note && <span className="point-note">{point.note}</span>}
                </span>
                <span className="point-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    title="编辑"
                    onClick={(event) => {
                      event.stopPropagation()
                      onEdit(point.id)
                    }}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    title="删除"
                    onClick={(event) => {
                      event.stopPropagation()
                      onDelete(point.id)
                    }}
                  >
                    ✕
                  </button>
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
