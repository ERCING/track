import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  F13_BASINS,
  F13_DEFAULTS,
  F13_FPS_OPTIONS,
  F13_SIZE_OPTIONS,
  F13_TEMPO_OPTIONS,
  basinFrame,
  buildSeasonTimeline,
  elapsedAtSeasonTime,
  fitBounds,
  frameBounds,
  seasonFrame,
  seasonFinished,
  seasonTimeAt,
} from '../lib/f13-animation.js'
import { aceScaleFor, ensureIcons, renderF13Frame, seasonTail } from '../lib/f13-scene.js'
import { downloadBlob, safeFileName, timestampSlug } from '../lib/project.js'

/** 预览画布短边（逻辑像素）；实际像素按屏幕像素比放大 */
const PREVIEW_SHORT = 540
const ASPECT = 16 / 9
const PREVIEW_WIDTH = Math.round(PREVIEW_SHORT * ASPECT)
const PREVIEW_HEIGHT = PREVIEW_SHORT

const WEBM_MIMES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

function pickWebmMime() {
  if (typeof MediaRecorder === 'undefined') return null
  for (const mime of WEBM_MIMES) {
    if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mime)) return mime
  }
  return null
}

/** 把所有路径的等级图标都拉进内存（一次之后每次绘制都是同步的） */
const ICON_KEYS = ['TD', 'TS', 'C1', 'C2', 'C3', 'C4', 'C5', 'SD', 'SS', 'EX', 'L', 'R', 'UN']
let iconsLoaded = null
function loadAllIcons() {
  if (!iconsLoaded) {
    iconsLoaded = Promise.all(ICON_KEYS.map((key) => ensureIcons(key))).then((list) => {
      const out = {}
      for (const item of list) if (item && item.storm) out[item.key] = item
      return out
    })
  }
  return iconsLoaded
}

/**
 * F13 风格路径动画（Force Thirteen 成片视觉）：
 * 整季时间轴 + 自动取景 + 气旋图标沿路径移动 + 日期环 / ACE 进度条 / 片尾峰值横条。
 * 预览与导出走同一个 renderF13Frame，导出时按目标分辨率重画到离屏画布再录成 WebM。
 */
export default function F13AnimationPanel({ storms, basemap, onClose }) {
  const [daySeconds, setDaySeconds] = useState(F13_DEFAULTS.daySeconds)
  const [fps, setFps] = useState(F13_DEFAULTS.fps)
  const [sizeKey, setSizeKey] = useState(`${F13_DEFAULTS.width}x${F13_DEFAULTS.height}`)
  const [basin, setBasin] = useState('AUTO')

  const [elapsed, setElapsed] = useState(0)
  const elapsedRef = useRef(0)
  const [playing, setPlaying] = useState(false)
  const [exporting, setExporting] = useState(null)
  const [note, setNote] = useState('')
  const [icons, setIcons] = useState({})
  const cancelRef = useRef(false)
  const canvasRef = useRef(null)

  const size = useMemo(
    () => F13_SIZE_OPTIONS.find((item) => `${item.width}x${item.height}` === sizeKey) || F13_SIZE_OPTIONS[1],
    [sizeKey],
  )

  const season = useMemo(
    () => buildSeasonTimeline(storms, { fps, daySeconds }),
    [storms, fps, daySeconds],
  )
  const duration = season ? season.duration : 0

  const tail = useMemo(() => {
    if (!storms || !storms.length) return null
    const data = seasonTail(storms)
    return { ...data, maxAce: aceScaleFor(data) }
  }, [storms])

  const frameOf = useCallback(
    (t, width, height) => {
      const frame = seasonFrame(storms, season, t)
      const bounds = frameBounds(basinFrame(basin))
      const viewFrame = fitBounds(frame.bounds || null, bounds, width / height)
      return { frame, viewFrame }
    },
    [storms, season, basin],
  )

  // 图标：挂载时开始加载，全部就绪后重画
  useEffect(() => {
    let alive = true
    loadAllIcons().then((map) => {
      if (alive) setIcons(map)
    })
    return () => {
      alive = false
    }
  }, [])

  const seek = useCallback((value) => {
    const next = Math.max(0, value)
    elapsedRef.current = next
    setElapsed(next)
  }, [])

  useEffect(() => {
    elapsedRef.current = 0
    setElapsed(0)
    setPlaying(false)
  }, [season])

  // 播放：requestAnimationFrame 按真实时间推进
  useEffect(() => {
    if (!playing || !season) return undefined
    if (elapsedRef.current >= duration) seek(0)
    let raf = 0
    let last = performance.now()
    const tick = (now) => {
      const dt = Math.min(0.25, Math.max(0, (now - last) / 1000))
      last = now
      const next = Math.min(duration, elapsedRef.current + dt)
      elapsedRef.current = next
      setElapsed(next)
      if (next >= duration) {
        setPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, duration, season, seek])

  // 预览：按屏幕像素比渲染，避免文字发虚
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !season) return
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1)
    const width = Math.round(PREVIEW_WIDTH * dpr)
    const height = Math.round(PREVIEW_HEIGHT * dpr)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const ctx = canvas.getContext('2d')
    const t = Math.min(duration, Math.max(0, elapsed))
    const { frame, viewFrame } = frameOf(t, width, height)
    renderF13Frame(ctx, {
      width,
      height,
      frame,
      viewFrame,
      basemap,
      icons,
      tail,
      frameIndex: Math.round(t * fps),
      fps,
    })
  }, [elapsed, duration, season, frameOf, basemap, icons, tail, fps])

  const togglePlay = useCallback(() => {
    if (!season) return
    if (playing) setPlaying(false)
    else setPlaying(true)
  }, [playing, season])

  const replay = useCallback(() => {
    seek(0)
    setPlaying(true)
  }, [seek])

  const onScrub = useCallback(
    (event) => {
      setPlaying(false)
      seek(Number(event.target.value))
    },
    [seek],
  )

  /** 跳到最后一场风暴的巅峰时刻 */
  const jumpToPeak = useCallback(() => {
    if (!season) return
    const ledger = tail && tail.ledger
    const row = ledger && ledger.rows.length ? ledger.rows[ledger.rows.length - 1] : null
    if (!row) return
    setPlaying(false)
    const ms = (row.end || season.startMs) - 12 * 3600000
    seek(elapsedAtSeasonTime(season, Math.max(season.startMs, ms)))
  }, [season, tail, seek])

  /**
   * 导出 WebM：离屏画布按 fps 逐帧重画 → captureStream(0) + requestFrame 手动推帧，
   * 整段录制压进固定 2 秒的实时窗口，1080p 长片也不会因为实时渲染跟不上而丢帧。
   */
  const exportWebm = useCallback(async () => {
    if (!season || exporting) return
    const mime = pickWebmMime()
    if (!mime || typeof HTMLCanvasElement === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
      setNote('当前环境不支持 WebM 录制（需要 canvas.captureStream + MediaRecorder），请用桌面版或新版 Chrome 导出')
      return
    }
    const width = Math.round(size.width)
    const height = Math.round(size.height)
    setPlaying(false)
    cancelRef.current = false
    setNote('')
    setExporting({ progress: 0, prepared: false })

    let recorder = null
    let stream = null
    try {
      const iconMap = await loadAllIcons()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      const totalFrames = Math.max(1, Math.round(duration * fps))
      const drawFrame = (index) => {
        const t = Math.min(duration, index / fps)
        const { frame, viewFrame } = frameOf(t, width, height)
        renderF13Frame(ctx, { width, height, frame, viewFrame, basemap, icons: iconMap, tail, frameIndex: index, fps })
      }

      drawFrame(0)
      // 先录出足够多的块，再开手动推帧；FALLBACK_MS 只是老浏览器的兜底
      stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0]
      const FALLBACK_MS = 1000 / Math.min(fps, 30)
      const bitrate = Math.round(Math.min(40e6, Math.max(6e6, width * height * fps * 0.12)))
      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate })
      const chunks = []
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data)
      }
      const stopped = new Promise((resolve) => {
        recorder.onstop = () => resolve()
      })
      recorder.start()
      setExporting({ progress: 0.02, prepared: true })

      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      if (typeof track.requestFrame === 'function') {
        for (let index = 0; index < totalFrames; index++) {
          if (cancelRef.current) break
          drawFrame(index)
          track.requestFrame()
          // 每 8 帧让出一次事件循环：预览进度、响应取消
          if (index % 8 === 0) {
            setExporting({ progress: 0.02 + (0.96 * index) / totalFrames, prepared: true })
            await sleep(0)
          }
        }
      } else {
        for (let index = 0; index < totalFrames; index++) {
          if (cancelRef.current) break
          drawFrame(index)
          await sleep(FALLBACK_MS)
          if (index % 8 === 0) setExporting({ progress: 0.02 + (0.96 * index) / totalFrames, prepared: true })
        }
      }
      await sleep(300)
      recorder.stop()
      await stopped
      if (!cancelRef.current && chunks.length) {
        const blob = new Blob(chunks, { type: 'video/webm' })
        const base = storms.length === 1 && storms[0].name ? storms[0].name : '气旋季'
        downloadBlob(
          `${safeFileName(base || '气旋季', '气旋季')}_${timestampSlug()}_f13.webm`,
          blob,
        )
        setNote(
          `已导出 WebM（${width}×${height} · ${fps} fps · ${duration.toFixed(1)} 秒 · ${(blob.size / 1048576).toFixed(1)} MB）`,
        )
      } else if (cancelRef.current) {
        setNote('已取消导出')
      } else {
        setNote('没有录到任何帧，导出失败')
      }
    } catch (error) {
      setNote(`导出失败：${error?.message || error}`)
    } finally {
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          /* 已经停了 */
        }
      }
      if (stream) stream.getTracks().forEach((item) => item.stop())
      setExporting(null)
    }
  }, [season, exporting, size, duration, fps, frameOf, basemap, tail, storms])

  const cancelExport = useCallback(() => {
    cancelRef.current = true
  }, [])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !exporting) {
        event.stopPropagation()
        onClose()
      }
      const tag = event.target?.tagName
      if (event.key === ' ' && !exporting && !['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) {
        event.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, togglePlay, exporting])

  const currentMs = season ? seasonTimeAt(season, elapsed) : null
  const progress = duration > 0 ? Math.min(1, elapsed / duration) : 0
  const cal = currentMs !== null ? new Date(currentMs) : null
  const stamp = cal && Number.isFinite(cal.getTime())
    ? `${cal.getUTCFullYear()}-${String(cal.getUTCMonth() + 1).padStart(2, '0')}-${String(cal.getUTCDate()).padStart(2, '0')} ${String(cal.getUTCHours()).padStart(2, '0')}Z`
    : '—'
  const finished = seasonFinished(season, elapsed)

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !exporting) onClose()
      }}
    >
      <div className="modal modal-anim" role="dialog" aria-label="F13 风格路径动画">
        <header className="modal-head">
          <h2>F13 风格动画</h2>
          <span className="anim-note">
            {storms.length} 条路径 · {season ? `${season.season.days} 天 · ${duration.toFixed(1)} 秒` : '暂无可用时间'}
          </span>
        </header>

        <div className="modal-body anim-body">
          {!season ? (
            <div className="empty-state">
              <p className="empty-title">没有可播放的时间范围</p>
              <p className="empty-desc">
                所选路径里至少要有一个带时间、且达到热带风暴强度的报点，才能生成气旋季动画。
              </p>
            </div>
          ) : (
            <>
              <div className="anim-stage f13-stage">
                <canvas ref={canvasRef} width={PREVIEW_WIDTH} height={PREVIEW_HEIGHT} />
              </div>

              <div className="anim-controls">
                <button type="button" className="btn btn-primary" onClick={togglePlay} disabled={!!exporting}>
                  {playing ? '暂停' : '播放'}
                </button>
                <button type="button" className="btn" onClick={replay} disabled={!!exporting}>
                  重播
                </button>
                <button type="button" className="btn" onClick={jumpToPeak} disabled={!!exporting}>
                  跳到巅峰
                </button>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={0.01}
                  value={Math.min(elapsed, duration)}
                  onChange={onScrub}
                  disabled={!!exporting}
                  aria-label="播放进度"
                />
                <span className="anim-time">
                  {stamp} · {Math.round(progress * 100)}%
                </span>
              </div>

              <div className="anim-options">
                <label>
                  节奏
                  <select
                    value={daySeconds}
                    onChange={(event) => setDaySeconds(Number(event.target.value))}
                    disabled={!!exporting}
                  >
                    {F13_TEMPO_OPTIONS.map((item) => (
                      <option key={item.label} value={item.daySeconds}>
                        {item.label}（{item.daySeconds} 秒/天）
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  帧率
                  <select value={fps} onChange={(event) => setFps(Number(event.target.value))} disabled={!!exporting}>
                    {F13_FPS_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value} fps
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  导出尺寸
                  <select value={sizeKey} onChange={(event) => setSizeKey(event.target.value)} disabled={!!exporting}>
                    {F13_SIZE_OPTIONS.map((item) => (
                      <option key={item.label} value={`${item.width}x${item.height}`}>
                        {item.label}（{item.width}×{item.height}）
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  取景
                  <select value={basin} onChange={(event) => setBasin(event.target.value)} disabled={!!exporting}>
                    {F13_BASINS.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="anim-duration">
                  总时长约 {duration.toFixed(1)} 秒
                  {tail && tail.ledger ? ` · 季 ACE ${tail.ledger.total.toFixed(2)}` : ''}
                  {finished ? ' · 已播完' : ''}
                </span>
              </div>

              {tail && tail.peak ? (
                <div className="anim-hint">
                  片尾峰值：{tail.peak.name} · {tail.peak.text}
                  {tail.ledger && tail.ledger.rows.length ? ` · 台账 ${tail.ledger.rows.length} 条` : ''}
                </div>
              ) : null}
            </>
          )}
        </div>

        <footer className="modal-foot">
          <span className="anim-status">
            {exporting
              ? exporting.prepared
                ? `正在渲染… ${Math.round(exporting.progress * 100)}%`
                : '正在准备图标与画面…'
              : note || '提示：空格键播放 / 暂停；片头 1 秒、片尾 3 秒为定格'}
          </span>
          <div className="spacer" />
          {exporting ? (
            <button type="button" className="btn btn-danger" onClick={cancelExport}>
              取消导出
            </button>
          ) : (
            <button type="button" className="btn" onClick={onClose}>
              关闭
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={exportWebm} disabled={!season || !!exporting}>
            导出 WebM
          </button>
        </footer>
      </div>
    </div>
  )
}
