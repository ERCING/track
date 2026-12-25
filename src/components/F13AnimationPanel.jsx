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
  groupStormsBySeason,
  seasonFrame,
  seasonFinished,
  seasonTimeAt,
  stormBounds,
  unionBounds,
} from '../lib/f13-animation.js'
import { loadPlaces } from '../lib/basemap.js'
import {
  aceScaleFor,
  drawF13Base,
  ensureIcons,
  renderF13Frame,
  seasonTail,
  viewportFromFrame,
} from '../lib/f13-scene.js'
import { downloadBlob, safeFileName, timestampSlug } from '../lib/project.js'

/** 预览画布短边（逻辑像素）；实际像素按屏幕像素比放大 */
const PREVIEW_SHORT = 540
const ASPECT = 16 / 9
const PREVIEW_WIDTH = Math.round(PREVIEW_SHORT * ASPECT)
const PREVIEW_HEIGHT = PREVIEW_SHORT

// VP8 优先：实测 1080p30 实时录制时 VP9 软件编码会在开头丢掉数秒帧，VP8 能稳定写满 30 fps
const WEBM_MIMES = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']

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
 * 气旋季成片（F13-inspired，自绘图标与中性 HUD）：
 * 写实卫星底图 + 整季保留的分色轨迹 + 移动图标/名称 + 风速气压卡 + ACE/日期表盘。
 * 预览与导出走同一个 renderF13Frame；导出把底图烘焙一次，再按真实帧间隔推给 MediaRecorder。
 */
export default function F13AnimationPanel({ storms, basemap, background = null, onClose }) {
  const groups = useMemo(() => groupStormsBySeason(storms), [storms])
  const [seasonKey, setSeasonKey] = useState(() => groups[0]?.key || '')
  const activeGroup = useMemo(
    () => groups.find((group) => group.key === seasonKey) || groups[0] || null,
    [groups, seasonKey],
  )
  const seasonStorms = activeGroup ? activeGroup.storms : []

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
  const [places, setPlaces] = useState([])
  const [bgTick, setBgTick] = useState(0)
  const cancelRef = useRef(false)
  const canvasRef = useRef(null)
  const baseRef = useRef({ key: '', canvas: null })

  const size = useMemo(
    () => F13_SIZE_OPTIONS.find((item) => `${item.width}x${item.height}` === sizeKey) || F13_SIZE_OPTIONS[1],
    [sizeKey],
  )

  const season = useMemo(
    () => buildSeasonTimeline(seasonStorms, { fps, daySeconds }),
    [seasonStorms, fps, daySeconds],
  )
  const duration = season ? season.duration : 0

  const tail = useMemo(() => {
    if (!seasonStorms.length) return null
    const data = seasonTail(seasonStorms)
    return { ...data, maxAce: aceScaleFor(data) }
  }, [seasonStorms])

  // 镜头：选固定洋区时用完整盆地；AUTO 则框住本季全部已走路径，整季稳定不追着单个气旋跑
  const seasonBounds = useMemo(
    () => unionBounds(seasonStorms.map((storm) => stormBounds(storm)).filter(Boolean)),
    [seasonStorms],
  )
  const viewFor = useCallback(
    (width, height) => {
      const fixed = frameBounds(basinFrame(basin))
      if (fixed) return fitBounds(null, fixed, width / height, { pad: 1.06, minSpan: 24 })
      return fitBounds(seasonBounds, null, width / height, { pad: 1.16, minSpan: 60 })
    },
    [basin, seasonBounds],
  )

  const frameOf = useCallback(
    (t, width, height) => ({
      frame: seasonFrame(seasonStorms, season, t),
      viewFrame: viewFor(width, height),
    }),
    [seasonStorms, season, viewFor],
  )

  // 图标、城市名与卫星图：任一异步资源到位后重画预览
  useEffect(() => {
    let alive = true
    loadAllIcons().then((map) => {
      if (alive) setIcons(map)
    })
    loadPlaces()
      .then((list) => {
        if (alive) setPlaces(list)
      })
      .catch(() => {
        /* 没有城市名图层时底图仍可渲染 */
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!background || typeof background.subscribe !== 'function') return undefined
    return background.subscribe(() => setBgTick((value) => value + 1))
  }, [background])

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

  // 预览：按屏幕像素比渲染；卫星底图与城市名烘焙一次，之后每帧只重画轨迹、图标与 HUD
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
    const vp = viewportFromFrame(viewFrame, width, height)
    const satellite = background && typeof background.acquire === 'function'
      ? background.acquire(vp.scale)
      : null
    const baseKey = [
      width, height, viewFrame.centerLon, viewFrame.centerLat, viewFrame.spanLon, viewFrame.spanLat,
      basemap ? 'vector' : 'none', satellite ? `${satellite.src}:${satellite.naturalWidth}` : 'no-sat', places.length,
    ].join('|')
    let base = baseRef.current
    if (base.key !== baseKey || !base.canvas) {
      const baked = document.createElement('canvas')
      baked.width = width
      baked.height = height
      drawF13Base(baked.getContext('2d'), vp, basemap, { satelliteImage: satellite, places })
      base = { key: baseKey, canvas: baked }
      baseRef.current = base
    }
    renderF13Frame(ctx, {
      width,
      height,
      frame,
      viewFrame,
      basemap,
      baseCanvas: base.canvas,
      icons,
      tail,
      frameIndex: Math.round(t * fps),
      fps,
    })
  }, [elapsed, duration, season, frameOf, basemap, icons, tail, fps, places, background, bgTick])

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
   * 导出 WebM：先按目标分辨率烘焙一次底图，再以真实帧间隔绘制并 requestFrame。
   * MediaRecorder 按采样时刻写时间戳；旧实现把整段帧一次性推完，成片会被压成几秒快放。
   * 实时推帧使输出时长与界面标注一致（30 fps 的 53 秒成片需要约 53 秒录制）。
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
      let placeList = places
      if (!placeList.length) placeList = await loadPlaces().catch(() => [])
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      const { viewFrame } = frameOf(0, width, height)
      const vp = viewportFromFrame(viewFrame, width, height)
      const satellite = background && typeof background.ensure === 'function'
        ? await background.ensure(vp.scale).catch(() => null)
        : null
      const baked = document.createElement('canvas')
      baked.width = width
      baked.height = height
      drawF13Base(baked.getContext('2d'), vp, basemap, { satelliteImage: satellite, places: placeList })
      if (cancelRef.current) {
        setNote('已取消导出')
        return
      }

      const totalFrames = Math.max(1, Math.round(duration * fps))
      const drawFrame = (index) => {
        const t = Math.min(duration, index / fps)
        const { frame } = frameOf(t, width, height)
        renderF13Frame(ctx, {
          width, height, frame, viewFrame, basemap, baseCanvas: baked, icons: iconMap, tail, frameIndex: index, fps,
        })
      }
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      drawFrame(0)
      stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0]
      const frameMs = 1000 / fps
      const bitrate = Math.round(Math.min(50e6, Math.max(8e6, width * height * fps * 0.16)))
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

      if (typeof track.requestFrame === 'function') {
        const startedAt = performance.now()
        for (let index = 0; index < totalFrames; index++) {
          const wait = startedAt + index * frameMs - performance.now()
          if (wait > 0.5) await sleep(wait)
          if (cancelRef.current) break
          drawFrame(index)
          track.requestFrame()
          if (index % 4 === 0) {
            setExporting({ progress: 0.02 + (0.96 * index) / totalFrames, prepared: true })
          }
        }
        if (!cancelRef.current) {
          await sleep(frameMs)
          setExporting({ progress: 0.99, prepared: true })
        }
      } else {
        for (let index = 0; index < totalFrames; index++) {
          if (cancelRef.current) break
          drawFrame(index)
          await sleep(frameMs)
          if (index % 4 === 0) setExporting({ progress: 0.02 + (0.96 * index) / totalFrames, prepared: true })
        }
      }
      await sleep(160)
      recorder.stop()
      await stopped
      if (!cancelRef.current && chunks.length) {
        const blob = new Blob(chunks, { type: 'video/webm' })
        const base = seasonStorms.length === 1 && seasonStorms[0].name
          ? seasonStorms[0].name
          : `气旋季_${activeGroup?.key || ''}`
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
  }, [season, exporting, size, duration, fps, frameOf, basemap, tail, seasonStorms, places, background, activeGroup])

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
      <div className="modal modal-anim" role="dialog" aria-label="气旋季动画（F13 风格）">
        <header className="modal-head">
          <h2>气旋季动画</h2>
          <span className="anim-note">
            {season ? `${activeGroup?.label || ''} 风季 · ${seasonStorms.length} 条有效路径 · ${Number(season.season.days.toFixed(1))} 天 · ${duration.toFixed(1)} 秒` : '暂无可用时间'}
          </span>
        </header>

        <div className="modal-body anim-body">
          {!season ? (
            <div className="empty-state">
              <p className="empty-title">没有可播放的时间范围</p>
              <p className="empty-desc">
                工程里至少要有一条带有效报点的路径，才能生成气旋季动画。空路径不会计入片长或路径数。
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
                  风季
                  <select
                    value={activeGroup?.key || ''}
                    onChange={(event) => setSeasonKey(event.target.value)}
                    disabled={!!exporting}
                  >
                    {groups.map((group) => (
                      <option key={group.key} value={group.key}>
                        {group.label}（{group.storms.length} 条）
                      </option>
                    ))}
                  </select>
                </label>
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
              : note || '提示：空格键播放 / 暂停；整季轨迹保留，片头 1 秒、片尾 3 秒为定格'}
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
