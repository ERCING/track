import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ShapeSwatch from './ShapeSwatch.jsx'
import PointMetrics from './PointMetrics.jsx'
import { clamp, constrainView, createViewport, formatLat, formatLon, minScaleFor } from '../lib/projection.js'
import { drawBase, hitTestPoint, renderScene } from '../lib/draw.js'
import { intensityMeta, typeMeta } from '../lib/storm.js'
import { formatTimeFull } from '../lib/time.js'

const MAX_SCALE = 260
const CLICK_TOLERANCE = 5
const DRAG_THRESHOLD = 4
/** 报点详情卡片的估算尺寸，用于把它限制在画布内 */
const CARD_WIDTH = 236
const CARD_HEIGHT = 238

export default function MapCanvas(props) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const baseRef = useRef({ key: '', basemap: null, background: null, canvas: null })
  const hoverRef = useRef(null)
  const dragRef = useRef(null)
  const cardRef = useRef(null)
  // 点击报点后弹出的详情卡片：{ pointId, x, y }，坐标为相对画布左上角的 CSS 像素
  const [card, setCard] = useState(null)

  // 绘制与事件处理都在命令式回调里跑，统一从 ref 读取最新 props。
  // 这里直接整体存入 props（而不是逐个解构），避免漏掉某个属性导致运行时 ReferenceError。
  const ctxRef = useRef({})
  ctxRef.current = props

  const getVp = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return null
    return createViewport({ width, height, ...ctxRef.current.view })
  }, [])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const vp = getVp()
    if (!canvas || !vp) return
    const {
      storms: list,
      basemap: base,
      selectedId: sel,
      pending: pend,
      display: ui,
      mode = 'vector',
      background = null,
    } = ctxRef.current
    // 按当前缩放在分级金字塔里选层；未就绪时先退回已加载的层级
    const bg = background ? background.acquire(vp.uiScale) : null

    const dpr = window.devicePixelRatio || 1
    const pw = Math.max(1, Math.round(vp.width * dpr))
    const ph = Math.max(1, Math.round(vp.height * dpr))
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
    }
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    let baseCanvas = null
    if (base || bg) {
      const key = [
        pw, ph,
        vp.centerLon.toFixed(3),
        vp.centerLat.toFixed(3),
        vp.scale.toFixed(3),
        ui.showGrid ? 1 : 0,
        mode,
        bg ? bg.naturalWidth : 0,
      ].join('|')
      const cache = baseRef.current
      if (cache.key !== key || cache.basemap !== base || cache.background !== bg || !cache.canvas) {
        const target = cache.canvas && cache.canvas.width === pw && cache.canvas.height === ph
          ? cache.canvas
          : Object.assign(document.createElement('canvas'), { width: pw, height: ph })
        const bctx = target.getContext('2d')
        bctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        bctx.clearRect(0, 0, vp.width, vp.height)
        drawBase(bctx, vp, base, { showGrid: ui.showGrid, mode, backgroundImage: bg })
        baseRef.current = { key, basemap: base, background: bg, canvas: target }
      }
      baseCanvas = baseRef.current.canvas
    }

    renderScene(ctx, {
      vp,
      basemap: base,
      storms: list,
      ui: { ...ui, selectedId: sel, pending: pend, hoverId: hoverRef.current },
      baseCanvas,
      mode,
      backgroundImage: bg,
    })
  }, [getVp])

  useLayoutEffect(() => {
    redraw()
  })

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const report = () => {
      const canvas = canvasRef.current
      if (canvas) {
        ctxRef.current.onSizeChange?.({ width: canvas.clientWidth, height: canvas.clientHeight })
      }
      redraw()
    }
    report()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(report)
    observer.observe(el)
    return () => observer.disconnect()
  }, [redraw])

  // 滚轮缩放：以指针位置为锚点
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (event) => {
      event.preventDefault()
      setCard(null)
      const vp = getVp()
      if (!vp) return
      const rect = canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const lon = vp.fromX(x)
      const lat = vp.fromY(y)
      const next = clamp(
        vp.scale * Math.exp(-event.deltaY * 0.0016),
        minScaleFor(vp.width, vp.height),
        MAX_SCALE,
      )
      ctxRef.current.onViewChange(
        constrainView({
          centerLon: lon - (x - vp.width / 2) / next,
          centerLat: lat + (y - vp.height / 2) / next,
          scale: next,
        }, vp.width, vp.height),
      )
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [getVp])

  // 详情卡片的关闭时机：点击卡片之外、按 Esc、视野变化（平移/缩放后锚点会失准）
  useEffect(() => {
    if (!card) return
    const onDown = (event) => {
      if (cardRef.current && cardRef.current.contains(event.target)) return
      setCard(null)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setCard(null)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [card])

  useEffect(() => {
    setCard(null)
  }, [props.view])

  const localPoint = (event) => {
    const rect = canvasRef.current.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const setCursor = (value) => {
    if (canvasRef.current) canvasRef.current.style.cursor = value
  }

  /** 按报点 id 找到报点及其所属路径 */
  const findPoint = (pointId) => {
    for (const storm of ctxRef.current.storms || []) {
      const point = storm.points.find((item) => item.id === pointId)
      if (point) return { point, storm }
    }
    return null
  }

  const handlePointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const canvas = canvasRef.current
    const vp = getVp()
    if (!canvas || !vp) return
    const { x, y } = localPoint(event)
    const hit = hitTestPoint(ctxRef.current.storms, vp, x, y, CLICK_TOLERANCE)
    // 详情卡片开着时，点在空白处只关卡片，避免顺手又报一个点
    if (card) {
      setCard(null)
      if (!hit) return
    }
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      /* 忽略不支持指针捕获的环境 */
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: x,
      startY: y,
      moved: false,
      mode: hit ? 'point' : 'pan',
      pointId: hit ? hit.id : null,
      startView: { ...ctxRef.current.view },
    }
  }

  const handlePointerMove = (event) => {
    const { x, y } = localPoint(event)
    const drag = dragRef.current

    if (!drag) {
      const vp = getVp()
      if (!vp) return
      const hit = hitTestPoint(ctxRef.current.storms, vp, x, y, CLICK_TOLERANCE)
      const id = hit ? hit.id : null
      if (id !== hoverRef.current) {
        hoverRef.current = id
        setCursor(id ? 'pointer' : 'crosshair')
        redraw()
      }
      return
    }

    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > DRAG_THRESHOLD) {
      drag.moved = true
      if (drag.mode === 'point') {
        setCursor('move')
        ctxRef.current.onDragStart?.()
      } else {
        setCursor('grabbing')
      }
    }
    if (!drag.moved) return

    const vp = getVp()
    if (!vp) return
    const api = ctxRef.current
    if (drag.mode === 'pan') {
      api.onViewChange(
        constrainView({
          centerLon: drag.startView.centerLon - (x - drag.startX) / vp.scale,
          centerLat: drag.startView.centerLat + (y - drag.startY) / vp.scale,
          scale: vp.scale,
        }, vp.width, vp.height),
      )
    } else {
      api.onMovePoint(drag.pointId, clamp(vp.fromY(y), -90, 90), vp.fromX(x))
    }
  }

  const handlePointerUp = (event) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    try {
      canvasRef.current.releasePointerCapture(event.pointerId)
    } catch {
      /* 忽略 */
    }

    if (drag.moved) {
      setCursor(hoverRef.current ? 'pointer' : 'crosshair')
      return
    }

    if (drag.mode === 'point') {
      ctxRef.current.onSelect(drag.pointId)
      const vp = getVp()
      const found = vp ? findPoint(drag.pointId) : null
      setCard(
        found
          ? {
              pointId: found.point.id,
              x: clamp(vp.toX(found.point.lon) + 14, 4, Math.max(4, vp.width - CARD_WIDTH)),
              y: clamp(vp.toY(found.point.lat) + 14, 4, Math.max(4, vp.height - CARD_HEIGHT)),
            }
          : null,
      )
      return
    }

    const vp = getVp()
    if (!vp) return
    const { x, y } = localPoint(event)
    setCursor('crosshair')
    ctxRef.current.onAddPoint({
      lat: clamp(vp.fromY(y), -90, 90),
      lon: vp.fromX(x),
    })
  }

  const handleDoubleClick = (event) => {
    const vp = getVp()
    if (!vp) return
    const { x, y } = localPoint(event)
    const hit = hitTestPoint(ctxRef.current.storms, vp, x, y, CLICK_TOLERANCE)
    if (hit) ctxRef.current.onEditPoint?.(hit.id)
  }

  const handlePointerLeave = () => {
    if (dragRef.current) return
    if (hoverRef.current !== null) {
      hoverRef.current = null
      setCursor('crosshair')
      redraw()
    }
  }

  const cardFound = card ? findPoint(card.pointId) : null
  const cardPoint = cardFound ? cardFound.point : null
  const cardStorm = cardFound ? cardFound.storm : null
  const cardType = cardPoint ? typeMeta(cardPoint.type) : null
  const cardIntensity = cardPoint ? intensityMeta(cardPoint.intensity) : null
  const closeCard = () => setCard(null)

  return (
    <div className="map-canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="map-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
      />

      {card && cardPoint && (
        <div ref={cardRef} className="map-point-card" style={{ left: card.x, top: card.y }}>
          <header className="map-point-card-head">
            <span className="map-point-card-title">
              <ShapeSwatch shape={cardType.shape} color={cardIntensity.color} size={12} />
              {cardStorm?.name || '未命名路径'}
            </span>
            <button type="button" className="icon-btn" onClick={closeCard} aria-label="关闭">✕</button>
          </header>

          <dl className="map-point-card-rows">
            <div>
              <dt>强度</dt>
              <dd>{cardIntensity.name}</dd>
            </div>
            <div>
              <dt>时间</dt>
              <dd>{formatTimeFull(cardPoint.time)}</dd>
            </div>
            <div>
              <dt>位置</dt>
              <dd>{formatLat(cardPoint.lat)} {formatLon(cardPoint.lon)}</dd>
            </div>
            <div>
              <dt>性质</dt>
              <dd>{cardType.name}</dd>
            </div>
            <PointMetrics
              point={cardPoint}
              onMark={() => ctxRef.current.onMarkPoint?.()}
              onPatch={(changes) => ctxRef.current.onPatchPoint?.(card.pointId, changes)}
            />
            {cardPoint.note && (
              <div>
                <dt>备注</dt>
                <dd>{cardPoint.note}</dd>
              </div>
            )}
          </dl>

          <footer className="map-point-card-foot">
            <button
              type="button"
              className="btn"
              onClick={() => {
                const id = card.pointId
                closeCard()
                ctxRef.current.onEditPoint?.(id)
              }}
            >
              编辑
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                const id = card.pointId
                closeCard()
                ctxRef.current.onDeletePoint?.(id)
              }}
            >
              删除
            </button>
          </footer>
        </div>
      )}
    </div>
  )
}
