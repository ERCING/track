import { useEffect, useRef, useState } from 'react'
import ShapeSwatch from './ShapeSwatch.jsx'
import {
  INTENSITY_ORDER,
  TYPE_ORDER,
  WIND_STEP,
  intensityFromWind,
  intensityMeta,
  snapWind,
  typeMeta,
  windForIntensity,
  windRangeLabel,
} from '../lib/storm.js'
import { formatLat, formatLon } from '../lib/projection.js'
import { formatTimeFull, makeTime, splitTime } from '../lib/time.js'

const SYNOPTIC_HOURS = [0, 6, 12, 18]

function toNumberOrNull(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function validate(form, date) {
  const errors = {}
  const lat = toNumberOrNull(form.lat)
  const lon = toNumberOrNull(form.lon)
  if (lat === null || lat < -90 || lat > 90) errors.lat = '纬度需为 -90 ~ 90 之间的数值'
  if (lon === null || lon < -180 || lon > 180) errors.lon = '经度需为 -180 ~ 180 之间的数值'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) errors.date = '请选择报点日期（UTC）'
  const pressure = toNumberOrNull(form.pressure)
  if (form.pressure !== '' && (pressure === null || pressure < 800 || pressure > 1100)) {
    errors.pressure = '中心气压需为 800 ~ 1100 hPa，留空表示未知'
  }
  const wind = toNumberOrNull(form.wind)
  if (form.wind !== '' && (wind === null || wind < 0 || wind > 400)) {
    errors.wind = '风速需为 0 ~ 400 kt，留空表示未知'
  }
  return errors
}

export default function PointPanel({ mode, draft, onSubmit, onDelete, onCancel }) {
  const [form, setForm] = useState(draft)
  const [errors, setErrors] = useState({})
  // 风速是否由强度等级自动填写；用户一旦手填就不再覆盖
  const [windAuto, setWindAuto] = useState(mode === 'create')
  const firstFieldRef = useRef(null)

  useEffect(() => {
    setForm(draft)
    setErrors({})
    setWindAuto(mode === 'create')
  }, [draft, mode])

  useEffect(() => {
    firstFieldRef.current?.focus()
    firstFieldRef.current?.select?.()
  }, [])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  const { date, hour } = splitTime(form.time)
  const lat = toNumberOrNull(form.lat)
  const lon = toNumberOrNull(form.lon)
  const type = typeMeta(form.type)
  const intensity = intensityMeta(form.intensity)

  const patch = (changes) => setForm((prev) => ({ ...prev, ...changes }))

  const pickIntensity = (key) => {
    const representative = windForIntensity(key)
    setForm((prev) => ({
      ...prev,
      intensity: key,
      // 只在风速为空或上次是自动填写时才覆盖，避免抹掉用户手填的值
      wind: (prev.wind === '' || windAuto) && representative !== null ? String(representative) : prev.wind,
    }))
    setWindAuto(true)
  }

  const changeWind = (value) => {
    const derived = intensityFromWind(value)
    setForm((prev) => ({ ...prev, wind: value, ...(derived ? { intensity: derived } : {}) }))
    setWindAuto(false)
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    const found = validate(form, date)
    setErrors(found)
    if (Object.keys(found).length) return
    // 风速按 5 kt 档位吸附，强度等级随之重算，保证两者一致
    const wind = form.wind === '' ? null : snapWind(form.wind)
    onSubmit({
      lat: Number(form.lat),
      lon: Number(form.lon),
      time: makeTime(date, hour),
      type: form.type,
      intensity: wind === null ? form.intensity : intensityFromWind(wind) || form.intensity,
      pressure: form.pressure === '' ? null : Number(form.pressure),
      wind,
      note: (form.note || '').trim(),
    })
  }

  const summary = [
    lat !== null ? formatLat(lat) : '纬度待填',
    lon !== null ? formatLon(lon) : '经度待填',
    formatTimeFull(makeTime(date, hour)),
    `${type.name} · ${intensity.name}`,
  ].join(' · ')

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      {/* 关掉浏览器原生校验：step=5 会让非 5 倍数（如 48）无法提交，这里统一由 validate() 校验并吸附档位 */}
      <form className="modal" onSubmit={handleSubmit} noValidate>
        <header className="modal-head">
          <h2>{mode === 'create' ? '新增报点' : '编辑报点'}</h2>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="关闭">✕</button>
        </header>

        <div className="modal-body">
          <div className="field-row">
            <label className="field">
              <span className="field-label">纬度（北纬为正）</span>
              <input
                ref={firstFieldRef}
                type="number"
                step="0.1"
                min="-90"
                max="90"
                value={form.lat}
                onChange={(event) => patch({ lat: event.target.value })}
                aria-invalid={Boolean(errors.lat)}
              />
              {errors.lat && <span className="field-error">{errors.lat}</span>}
            </label>
            <label className="field">
              <span className="field-label">经度（东经为正）</span>
              <input
                type="number"
                step="0.1"
                min="-180"
                max="180"
                value={form.lon}
                onChange={(event) => patch({ lon: event.target.value })}
                aria-invalid={Boolean(errors.lon)}
              />
              {errors.lon && <span className="field-error">{errors.lon}</span>}
            </label>
          </div>

          <div className="field">
            <span className="field-label">报点时间（UTC，世界协调时）</span>
            <div className="time-row">
              <input
                type="date"
                value={date}
                onChange={(event) => patch({ time: makeTime(event.target.value, hour) })}
                aria-invalid={Boolean(errors.date)}
              />
              <div className="hour-group" role="group" aria-label="时次">
                {SYNOPTIC_HOURS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    className={`chip ${hour === h ? 'chip-active' : ''}`}
                    disabled={!date}
                    onClick={() => patch({ time: makeTime(date, h) })}
                  >
                    {String(h).padStart(2, '0')}Z
                  </button>
                ))}
              </div>
            </div>
            {errors.date && <span className="field-error">{errors.date}</span>}
          </div>

          <div className="field">
            <span className="field-label">
              系统性质
              <em className="field-hint">决定标记形状</em>
            </span>
            <div className="category-grid">
              {TYPE_ORDER.map((key) => {
                const item = typeMeta(key)
                return (
                  <button
                    key={key}
                    type="button"
                    className={`category-chip ${form.type === key ? 'category-chip-active' : ''}`}
                    onClick={() => patch({ type: key })}
                    title={item.name}
                  >
                    <ShapeSwatch shape={item.shape} color={intensity.color} />
                    <span className="category-chip-text">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="field">
            <span className="field-label">
              强度等级
              {windRangeLabel(form.intensity) && (
                <em className="field-hint">典型风速 {windRangeLabel(form.intensity)}</em>
              )}
            </span>
            <div className="category-grid">
              {INTENSITY_ORDER.map((key) => {
                const item = intensityMeta(key)
                return (
                  <button
                    key={key}
                    type="button"
                    className={`category-chip ${form.intensity === key ? 'category-chip-active' : ''}`}
                    onClick={() => pickIntensity(key)}
                    title={item.name}
                  >
                    <ShapeSwatch shape={type.shape} color={item.color} />
                    <span className="category-chip-text">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="field-row">
            <label className="field">
              <span className="field-label">中心气压（hPa，可留空）</span>
              <input
                type="number"
                step="1"
                placeholder="如 950"
                value={form.pressure}
                onChange={(event) => patch({ pressure: event.target.value })}
                aria-invalid={Boolean(errors.pressure)}
              />
              {errors.pressure && <span className="field-error">{errors.pressure}</span>}
            </label>
            <label className="field">
              <span className="field-label">
                最大风速（kt，可留空）
                <em className="field-hint">{WIND_STEP} kt 一档</em>
              </span>
              <input
                type="number"
                step={WIND_STEP}
                placeholder="如 105"
                value={form.wind}
                onChange={(event) => changeWind(event.target.value)}
                aria-invalid={Boolean(errors.wind)}
              />
              {errors.wind && <span className="field-error">{errors.wind}</span>}
            </label>
          </div>

          <label className="field">
            <span className="field-label">备注（可留空）</span>
            <input
              type="text"
              placeholder="如：登陆菲律宾吕宋岛"
              value={form.note}
              onChange={(event) => patch({ note: event.target.value })}
            />
          </label>

          <p className="preview-line">
            <ShapeSwatch shape={type.shape} color={intensity.color} />
            <span>{summary}</span>
          </p>
        </div>

        <footer className="modal-foot">
          {mode === 'edit' && (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              删除该报点
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="btn btn-primary">
            {mode === 'create' ? '添加报点' : '保存修改'}
          </button>
        </footer>
      </form>
    </div>
  )
}
