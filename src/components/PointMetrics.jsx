import { useEffect, useState } from 'react'
import { intensityFromWind } from '../lib/storm.js'

/** 空值显示为空白（而不是 "null"） */
function toText(value) {
  return value == null ? '' : String(value)
}

/**
 * 报点详情卡片里的「气压 / 风速」两行，可直接编辑。
 * 回车或失焦提交；Esc 撤销本次输入；空值表示未知。
 */
export default function PointMetrics({ point, onUpdate }) {
  const [pressure, setPressure] = useState(() => toText(point.pressure))
  const [wind, setWind] = useState(() => toText(point.wind))

  // 切换到别的报点、或外部（如编辑对话框、拖拽）改了值时，同步回输入框
  useEffect(() => {
    setPressure(toText(point.pressure))
    setWind(toText(point.wind))
  }, [point.id, point.pressure, point.wind])

  const commitPressure = () => {
    const text = pressure.trim()
    if (!text) {
      setPressure('')
      if (point.pressure != null) onUpdate({ pressure: null })
      return
    }
    const value = Number(text)
    if (!Number.isFinite(value)) {
      setPressure(toText(point.pressure))
      return
    }
    const next = Math.round(Math.min(1100, Math.max(800, value)))
    setPressure(String(next))
    if (next !== point.pressure) onUpdate({ pressure: next })
  }

  const commitWind = () => {
    const text = wind.trim()
    if (!text) {
      setWind('')
      if (point.wind != null) onUpdate({ wind: null })
      return
    }
    const value = Number(text)
    if (!Number.isFinite(value)) {
      setWind(toText(point.wind))
      return
    }
    const next = Math.round(Math.min(400, Math.max(0, value)))
    setWind(String(next))
    if (next === point.wind) return
    const derived = intensityFromWind(next)
    onUpdate({ wind: next, ...(derived ? { intensity: derived } : {}) })
  }

  /** 回车提交、Esc 撤销，其余按键不干预 */
  const handleKeyDown = (event, revert) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      revert()
      event.currentTarget.blur()
    }
    // 输入框里不让快捷键（Ctrl+Z 等）冒泡到全局
    event.stopPropagation()
  }

  return (
    <>
      <div>
        <dt>气压</dt>
        <dd className="map-point-card-metric">
          <input
            type="number"
            step="1"
            min="800"
            max="1100"
            placeholder="未知"
            value={pressure}
            onChange={(event) => setPressure(event.target.value)}
            onBlur={commitPressure}
            onKeyDown={(event) => handleKeyDown(event, () => setPressure(toText(point.pressure)))}
            aria-label="中心气压（hPa）"
          />
          <span className="map-point-card-unit">hPa</span>
        </dd>
      </div>
      <div>
        <dt>风速</dt>
        <dd className="map-point-card-metric">
          <input
            type="number"
            step="1"
            min="0"
            max="400"
            placeholder="未知"
            value={wind}
            onChange={(event) => setWind(event.target.value)}
            onBlur={commitWind}
            onKeyDown={(event) => handleKeyDown(event, () => setWind(toText(point.wind)))}
            aria-label="最大风速（kt）"
          />
          <span className="map-point-card-unit">kt</span>
        </dd>
      </div>
    </>
  )
}
