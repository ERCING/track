import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { drawBase, renderScene } from '../lib/draw.js'
import {
  ANIMATION_DEFAULTS,
  FPS_OPTIONS,
  SPEED_OPTIONS,
  WIDTH_OPTIONS,
  buildTimeline,
  durationSeconds,
  formatTimeMs,
  sceneAtElapsed,
  timeAtElapsed,
} from '../lib/animation.js'
import { createViewport } from '../lib/projection.js'
import { downloadBlob, safeFileName, timestampSlug } from '../lib/project.js'

const PREVIEW_WIDTH = 960

const WEBM_MIMES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

function pickWebmMime() {
  if (typeof MediaRecorder === 'undefined') return null
  for (const mime of WEBM_MIMES) {
    if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mime)) return mime
  }
  return null
}

/**
 * 路径动画：按所有报点的时间范围回放「路径逐段长出」的过程。
 * 预览与导出共用 renderScene（与 导出 PNG 同一套底图 / 配色 / 图例），只不过给的是截断到 t 时刻的场景。
 */
export default function AnimationPanel({
  storms,
  basemap,
  background,
  mode,
  display,
  view,
  frameWidth,
  frameHeight,
  onClose,
}) {
  const timeline = useMemo(() => buildTimeline(storms), [storms])
  const [speed, setSpeed] = useState(ANIMATION_DEFAULTS.hoursPerSecond)
  const [fps, setFps] = useState(ANIMATION_DEFAULTS.fps)
  const [outWidth, setOutWidth] = useState(1920)
  const duration = useMemo(() => (timeline ? durationSeconds(timeline, speed) : 0), [timeline, speed])

  const [elapsed, setElapsed] = useState(0)
  const elapsedRef = useRef(0)
  const [playing, setPlaying] = useState(false)
  // null = 没在导出；{ progress: 0..1, prepared: boolean }
  const [exporting, setExporting] = useState(null)
  const [note, setNote] = useState('')
  const [bgTick, setBgTick] = useState(0)

  const cancelExportRef = useRef(false)
  const canvasRef = useRef(null)
  const baseRef = useRef({ key: '', canvas: null })

  const previewWidth = PREVIEW_WIDTH
  const previewHeight = Math.max(
    2,
    Math.round(((PREVIEW_WIDTH * (frameHeight || 600)) / (frameWidth || 1000)) / 2) * 2,
  )

  const seek = useCallback((value) => {
    elapsedRef.current = value
    setElapsed(value)
  }, [])

  // 时间轴变了（路径被改）：回到开头重来
  useEffect(() => {
    elapsedRef.current = 0
    setElapsed(0)
    setPlaying(false)
  }, [timeline])

  // 时长变了（切速度）：把当前进度夹回合法范围
  useEffect(() => {
    const next = Math.max(0, Math.min(elapsedRef.current, duration))
    elapsedRef.current = next
    setElapsed(next)
  }, [duration])

  // 播放：requestAnimationFrame 累计真实时间（秒），映射到风暴时间
  useEffect(() => {
    if (!playing || !timeline) return undefined
    if (elapsedRef.current >= duration) {
      elapsedRef.current = 0
      setElapsed(0)
    }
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
  }, [playing, duration, timeline])

  // 底图/卫星图加载完成后重画一帧
  useEffect(() => {
    if (!background || typeof background.subscribe !== 'function') return undefined
    return background.subscribe(() => setBgTick((value) => value + 1))
  }, [background])

  // 预览画布：clamp 到时间轴 → 画底图（缓存）→ 画 t 时刻的场景
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !timeline || !view) return
    const ctx = canvas.getContext('2d')
    const factor = previewWidth / (frameWidth || 1000)
    const vp = createViewport({
      width: previewWidth,
      height: previewHeight,
      centerLon: view.centerLon,
      centerLat: view.centerLat,
      scale: view.scale * factor,
      uiScale: view.scale,
    })
    const bgImage = background ? background.acquire(vp.uiScale) : null
    const key = [
      vp.width,
      vp.height,
      vp.centerLon,
      vp.centerLat,
      vp.scale,
      mode,
      display.showGrid !== false,
      bgImage ? `${bgImage.src}:${bgImage.naturalWidth}` : '',
    ].join('|')
    let base = baseRef.current
    if (base.key !== key) {
      const baseCanvas = document.createElement('canvas')
      baseCanvas.width = vp.width
      baseCanvas.height = vp.height
      drawBase(baseCanvas.getContext('2d'), vp, basemap, {
        showGrid: display.showGrid !== false,
        mode,
        backgroundImage: bgImage,
      })
      base = { key, canvas: baseCanvas }
      baseRef.current = base
    }
    const scene = sceneAtElapsed(storms, timeline, elapsed, speed)
    renderScene(ctx, {
      vp,
      basemap,
      storms: scene,
      ui: { ...display, selectedId: null, pending: null, hoverId: null },
      baseCanvas: base.canvas,
      mode,
      backgroundImage: bgImage,
    })
  }, [elapsed, speed, timeline, storms, view, mode, display, basemap, background, bgTick, previewHeight, previewWidth, frameWidth])

  const togglePlay = useCallback(() => {
    if (!timeline) return
    if (playing) {
      setPlaying(false)
      return
    }
    if (elapsedRef.current >= duration) seek(0)
    setPlaying(true)
  }, [duration, playing, seek, timeline])

  const replay = useCallback(() => {
    if (!timeline) return
    seek(0)
    setPlaying(true)
  }, [seek, timeline])

  const onScrub = useCallback(
    (event) => {
      setPlaying(false)
      seek(Number(event.target.value))
    },
    [seek],
  )

  /** 录制 WebM：真实时间逐帧渲染到离屏画布 → captureStream → MediaRecorder */
  const exportWebm = useCallback(async () => {
    if (!timeline || exporting) return
    if (!basemap) {
      setNote('底图尚未加载完成，请稍候再导出')
      return
    }
    const mime = pickWebmMime()
    if (!mime || typeof HTMLCanvasElement === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
      setNote('当前环境不支持 WebM 录制（需要 canvas.captureStream + MediaRecorder），请用桌面版或新版 Chrome 导出')
      return
    }
    const width = frameWidth || 1000
    const height = frameHeight || 600
    const outH = Math.max(2, Math.round(((outWidth * height) / width) / 2) * 2)
    setPlaying(false)
    cancelExportRef.current = false
    setNote('')
    setExporting({ progress: 0, prepared: false })

    let recorder = null
    let stream = null
    try {
      const factor = outWidth / width
      const vp = createViewport({
        width: outWidth,
        height: outH,
        centerLon: view.centerLon,
        centerLat: view.centerLat,
        scale: view.scale * factor,
        uiScale: view.scale,
      })
      const bgImage = background ? await background.ensure(factor * view.scale) : null
      const canvas = document.createElement('canvas')
      canvas.width = outWidth
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      const baseCanvas = document.createElement('canvas')
      baseCanvas.width = outWidth
      baseCanvas.height = outH
      drawBase(baseCanvas.getContext('2d'), vp, basemap, {
        showGrid: display.showGrid !== false,
        mode,
        backgroundImage: bgImage,
      })
      const ui = { ...display, selectedId: null, pending: null, hoverId: null }
      const drawAt = (t) => {
        renderScene(ctx, {
          vp,
          basemap,
          storms: sceneAtElapsed(storms, timeline, t, speed),
          ui,
          baseCanvas,
          mode,
          backgroundImage: bgImage,
        })
      }

      drawAt(0)
      stream = canvas.captureStream(fps)
      const bitrate = Math.round(Math.min(24e6, Math.max(4e6, outWidth * outH * 0.12)))
      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate })
      const chunks = []
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data)
      }
      const stopped = new Promise((resolve) => {
        recorder.onstop = () => resolve()
      })
      recorder.start()
      setExporting({ progress: 0, prepared: true })

      const t0 = performance.now()
      let lastReport = 0
      await new Promise((resolve) => {
        const step = () => {
          if (cancelExportRef.current) {
            resolve()
            return
          }
          const t = Math.min(duration, (performance.now() - t0) / 1000)
          drawAt(t)
          if (performance.now() - lastReport > 120) {
            lastReport = performance.now()
            setExporting({ progress: duration > 0 ? t / duration : 1, prepared: true })
          }
          if (t >= duration) {
            resolve()
            return
          }
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
      // 让最后一帧真正进入编码器
      await new Promise((resolve) => setTimeout(resolve, 120))
      recorder.stop()
      await stopped
      if (!cancelExportRef.current && chunks.length) {
        const blob = new Blob(chunks, { type: 'video/webm' })
        const base = storms.length === 1 ? storms[0].name : '台风路径'
        downloadBlob(`${safeFileName(base || '台风路径', '台风路径')}_${timestampSlug()}_animation.webm`, blob)
        setNote(
          `已导出 WebM（${outWidth}×${outH} · ${fps} fps · ${duration.toFixed(1)} 秒 · ${(blob.size / 1048576).toFixed(1)} MB）`,
        )
      } else if (cancelExportRef.current) {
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
      if (stream) stream.getTracks().forEach((track) => track.stop())
      setExporting(null)
    }
  }, [timeline, exporting, basemap, frameWidth, frameHeight, outWidth, view, background, display, mode, storms, speed, fps, duration])

  const cancelExport = useCallback(() => {
    cancelExportRef.current = true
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

  const currentMs = timeline ? timeAtElapsed(timeline, elapsed, speed) : null
  const progress = duration > 0 ? Math.min(1, elapsed / duration) : 0

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !exporting) onClose()
      }}
    >
      <div className="modal modal-anim" role="dialog" aria-label="路径动画">
        <header className="modal-head">
          <h2>路径动画</h2>
          <span className="anim-note">
            {storms.length} 条路径 · {timeline ? `${timeline.spanHours.toFixed(1)} 小时生命史` : '暂无可用时间'}
          </span>
        </header>

        <div className="modal-body anim-body">
          {!timeline ? (
            <div className="empty-state">
              <p className="empty-title">没有可播放的时间范围</p>
              <p className="empty-desc">
                所选路径里至少要有两个不同的报点时间才能生成动画。先在地图上添加报点并填好时间吧。
              </p>
            </div>
          ) : (
            <>
              <div className="anim-stage">
                <canvas ref={canvasRef} width={previewWidth} height={previewHeight} />
              </div>

              <div className="anim-controls">
                <button type="button" className="btn btn-primary" onClick={togglePlay} disabled={!!exporting}>
                  {playing ? '暂停' : '播放'}
                </button>
                <button type="button" className="btn" onClick={replay} disabled={!!exporting}>
                  重播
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
                  {formatTimeMs(currentMs)} · {Math.round(progress * 100)}%
                </span>
              </div>

              <div className="anim-options">
                <label>
                  速度
                  <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} disabled={!!exporting}>
                    {SPEED_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value} 小时/秒
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  帧率
                  <select value={fps} onChange={(event) => setFps(Number(event.target.value))} disabled={!!exporting}>
                    {FPS_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value} fps
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  导出宽度
                  <select value={outWidth} onChange={(event) => setOutWidth(Number(event.target.value))} disabled={!!exporting}>
                    {WIDTH_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value} px
                      </option>
                    ))}
                  </select>
                </label>
                <span className="anim-duration">总时长约 {duration.toFixed(1)} 秒</span>
              </div>
            </>
          )}
        </div>

        <footer className="modal-foot">
          <span className="anim-status">
            {exporting
              ? exporting.prepared
                ? `正在录制… ${Math.round(exporting.progress * 100)}%`
                : '正在准备底图…'
              : note || '提示：空格键播放 / 暂停'}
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
          <button type="button" className="btn btn-primary" onClick={exportWebm} disabled={!timeline || !!exporting}>
            导出 WebM
          </button>
        </footer>
      </div>
    </div>
  )
}
