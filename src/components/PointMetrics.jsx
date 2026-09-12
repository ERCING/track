import { useEffect, useRef, useState } from 'react'
import { WIND_STEP, intensityFromWind, snapWind } from '../lib/storm.js'

/** 空值显示为空白（而不是 "null"） */
function toText(value) {
  return value == null ? '' : String(value)
}

function toNumber(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

function clampInt(value, min, max) {
  return Math.round(Math.min(max, Math.max(min, value)))
}

/**
 * 报点详情卡片里的「气压 / 风速」两行，可直接编辑。
 *
 * 输入即写入数据（不等失焦），所以改完直接点地图关掉卡片也不会丢；一次编辑会话只压一条
 * 撤销记录，Esc 可整体回退。输入过程中越界的值先不写入，等回车 / 失焦时再夹到合法范围。
 */
export default function PointMetrics({ point, onMark, onPatch }) {
  const [pressure, setPressure] = useState(() => toText(point.pressure))
  const [wind, setWind] = useState(() => toText(point.wind))
  // 本次编辑是否已压过撤销记录，以及编辑开始时的原值（供 Esc 回退）
  const sessionRef = useRef({ marked: false, prevPressure: null, prevWind: null })
  // 最后写进数据里的值：用来区分「自己刚写的」与「外部改的」，避免输入框被回写覆盖
  const sentRef = useRef({ id: point.id, pressure: point.pressure, wind: point.wind })

  useEffect(() => {
    const sent = sentRef.current
    const changedElsewhere =
      sent.id !== point.id || sent.pressure !== point.pressure || sent.wind !== point.wind
    if (!changedElsewhere) return
    // 切了报点，或撤销 / 编辑对话框 / b-deck 改了值：结束当前编辑会话并同步显示
    sentRef.current = { id: point.id, pressure: point.pressure, wind: point.wind }
    sessionRef.current = { marked: false, prevPressure: null, prevWind: null }
    setPressure(toText(point.pressure))
    setWind(toText(point.wind))
  }, [point.id, point.pressure, point.wind])

  const send = (changes) => {
    if ('pressure' in changes) sentRef.current.pressure = changes.pressure
    if ('wind' in changes) sentRef.current.wind = changes.wind
    onPatch(changes)
  }

  const beginEdit = () => {
    const session = sessionRef.current
    if (session.marked) return
    session.marked = true
    session.prevPressure = point.pressure
    session.prevWind = point.wind
    onMark()
  }

  const changePressure = (text) => {
    setPressure(text)
    const value = toNumber(text)
    if (value === undefined) return
    beginEdit()
    // 输入过程中越界（比如只敲了一个 9）不写入，等失焦再夹紧
    if (value !== null && (value < 800 || value > 1100)) return
    if (value !== point.pressure) send({ pressure: value })
  }

  const changeWind = (text) => {
    setWind(text)
    const value = toNumber(text)
    if (value === undefined) return
    beginEdit()
    if (value !== null && (value < 0 || value > 400)) return
    if (value === point.wind) return
    const derived = intensityFromWind(value)
    send({ wind: value, ...(derived ? { intensity: derived } : {}) })
  }

  /** 失焦 / 回车：把输入框里的文本规整成合法值（越界会被夹到范围内，风速按 5 kt 档位吸附） */
  const settle = (text, min, max, field) => {
    const value = toNumber(text)
    if (value === undefined) {
      const current = field === 'pressure' ? point.pressure : point.wind
      if (field === 'pressure') setPressure(toText(current))
      else setWind(toText(current))
      return
    }
    const snapped = value === null || field !== 'wind' ? value : snapWind(value)
    const next = snapped === null ? null : clampInt(snapped, min, max)
    if (field === 'pressure') setPressure(next == null ? '' : String(next))
    else setWind(next == null ? '' : String(next))
    const current = field === 'pressure' ? point.pressure : point.wind
    if (next === current) return
    beginEdit()
    if (field === 'pressure') {
      send({ pressure: next })
      return
    }
    const derived = intensityFromWind(next)
    send({ wind: next, ...(derived ? { intensity: derived } : {}) })
  }

  /** Esc：把本次编辑整体退回开始前的值 */
  const revert = () => {
    const session = sessionRef.current
    sessionRef.current = { marked: false, prevPressure: null, prevWind: null }
    if (!session.marked) {
      setPressure(toText(point.pressure))
      setWind(toText(point.wind))
      return
    }
    const previous = { pressure: session.prevPressure, wind: session.prevWind }
    send(previous)
    setPressure(toText(previous.pressure))
    setWind(toText(previous.wind))
  }

  /** 回车提交、Esc 回退，其余按键不干预；输入期间不让快捷键冒泡到全局 */
  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      revert()
      event.currentTarget.blur()
    }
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
            onChange={(event) => changePressure(event.target.value)}
            onBlur={(event) => settle(event.target.value, 800, 1100, 'pressure')}
            onKeyDown={handleKeyDown}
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
            step={WIND_STEP}
            min="0"
            max="400"
            placeholder="未知"
            value={wind}
            onChange={(event) => changeWind(event.target.value)}
            onBlur={(event) => settle(event.target.value, 0, 400, 'wind')}
            onKeyDown={handleKeyDown}
            aria-label="最大风速（kt）"
          />
          <span className="map-point-card-unit">kt</span>
        </dd>
      </div>
    </>
  )
}
