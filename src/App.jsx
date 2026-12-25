import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MapCanvas from './components/MapCanvas.jsx'
import PointPanel from './components/PointPanel.jsx'
import PointList from './components/PointList.jsx'
import TrackList from './components/TrackList.jsx'
import ShapeSwatch from './components/ShapeSwatch.jsx'
import SavePanel from './components/SavePanel.jsx'
import BdeckPanel from './components/BdeckPanel.jsx'
import GridEditor from './components/GridEditor.jsx'
import AnimationPanel from './components/AnimationPanel.jsx'
import F13AnimationPanel from './components/F13AnimationPanel.jsx'
import { useHistory } from './hooks/useHistory.js'
import { formatAce, totalAce } from './lib/ace.js'
import { createBackground, loadBasemap } from './lib/basemap.js'
import {
  ALL_BASINS,
  BASINS,
  basinName,
  clipStormsToBasin,
  countByBasin,
  pointsBounds,
} from './lib/basins.js'
import { formatBdeck, parseBdeck } from './lib/bdeck.js'
import { renderScene } from './lib/draw.js'
import {
  DEFAULT_INTENSITY,
  DEFAULT_TYPE,
  INTENSITY_ORDER,
  TYPE_ORDER,
  createPoint,
  intensityMeta,
  typeMeta,
  windForIntensity,
} from './lib/storm.js'
import { addHours, latestSynopticTime } from './lib/time.js'
import { clamp, constrainView, createViewport, wrapLon } from './lib/projection.js'
import {
  createStorm,
  countLegacySaves,
  downloadBlob,
  downloadText,
  findLegacyProject,
  listSaves,
  loadLocal,
  migrateLegacySaves,
  parseProject,
  readSave,
  reassignIds,
  removeSave,
  safeFileName,
  saveLocal,
  serializeProject,
  timestampSlug,
  toCsv,
  writeSave,
} from './lib/project.js'

/** 初始视野：覆盖西北太平洋主体（约 74°E ~ 192°E、-10°N ~ 52°N） */
function defaultView() {
  const width = Math.max(640, window.innerWidth - 372)
  const height = Math.max(420, window.innerHeight - 64)
  return constrainView(
    { centerLon: 133, centerLat: 21, scale: Math.min(width / 118, height / 62) },
    width,
    height,
  )
}

const PNG_WIDTHS = [1600, 2400, 3200, 4000]

function draftForNew({ lat, lon, time }) {
  const wind = windForIntensity(DEFAULT_INTENSITY)
  return {
    lat: lat.toFixed(1),
    lon: lon.toFixed(1),
    time,
    type: DEFAULT_TYPE,
    intensity: DEFAULT_INTENSITY,
    pressure: '',
    wind: wind == null ? '' : String(wind),
    note: '',
  }
}

function draftFromPoint(point) {
  return {
    lat: String(point.lat),
    lon: String(point.lon),
    time: point.time || '',
    type: point.type,
    intensity: point.intensity,
    pressure: point.pressure == null ? '' : String(point.pressure),
    wind: point.wind == null ? '' : String(point.wind),
    note: point.note || '',
  }
}

export default function App() {
  const stormHistory = useHistory([])
  const storms = stormHistory.state
  const { commit: commitStorms, set: setStorms, mark: markStorms, undo, redo, endMerge } = stormHistory

  const [activeStormId, setActiveStormId] = useState(null)
  const [view, setView] = useState(defaultView)
  const [basemap, setBasemap] = useState(null)
  const [basemapError, setBasemapError] = useState(null)
  const [background, setBackground] = useState(null)
  const [backgroundTick, setBackgroundTick] = useState(0)
  const [mode, setMode] = useState('satellite')
  const [selectedId, setSelectedId] = useState(null)
  const [pending, setPending] = useState(null)
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState(null)
  const [pngWidth, setPngWidth] = useState(2400)
  // 导出范围：全部（按当前视野）或某个洋区（按该洋区自动取景并截断跨洋区路径）
  const [exportBasin, setExportBasin] = useState(ALL_BASINS)
  const [saves, setSaves] = useState(() => listSaves())
  const [activeSave, setActiveSave] = useState(null)
  const [savePanelOpen, setSavePanelOpen] = useState(false)
  // 正在用 b-deck 文本编辑的路径 id
  const [bdeckEditId, setBdeckEditId] = useState(null)
  // 正在用表格批量编辑的路径 id
  const [gridEditId, setGridEditId] = useState(null)
  const [animOpen, setAnimOpen] = useState(false)
  const [f13Open, setF13Open] = useState(false)
  const [excludedIds, setExcludedIds] = useState(() => new Set())
  // 旧版存储键里找到的工程（仅当本次启动没有可恢复的新版草稿时提示）
  const [legacyProject, setLegacyProject] = useState(null)
  const [legacySaveCount, setLegacySaveCount] = useState(0)
  // 「忽略」后不再提示：旧数据仍在旧键里，之后可用「打开工程」找回
  const [legacyDismissed, setLegacyDismissed] = useState(false)
  const [display, setDisplay] = useState({
    showGrid: true,
    showTrackNames: false,
    showTitle: false,
    showLegend: false,
    showLabels: false,
    showAce: true,
  })

  const mapSizeRef = useRef({ width: 1000, height: 700 })
  // 地图实际尺寸（MapCanvas 上报后才有）；恢复草稿的视野要等它到了再约束
  const [mapSize, setMapSize] = useState(null)
  const pendingViewRef = useRef(null)
  const autoSaveWarnedRef = useRef(false)
  const fileInputRef = useRef(null)
  const bdeckInputRef = useRef(null)

  const activeStorm = useMemo(
    () => storms.find((storm) => storm.id === activeStormId) || storms[0] || null,
    [storms, activeStormId],
  )
  const activeId = activeStorm ? activeStorm.id : null

  /* ------------------------------------------------------------ 资源加载 */

  useEffect(() => {
    let alive = true
    loadBasemap()
      .then((data) => {
        if (alive) setBasemap(data)
      })
      .catch((error) => {
        if (alive) setBasemapError(error?.message || String(error))
      })
    const store = createBackground()
    setBackground(store)
    const unsubscribe = store.subscribe(() => setBackgroundTick((tick) => tick + 1))
    store.warmup().catch(() => {
      if (!alive) return
      setMode('vector')
      setNotice({ text: '卫星背景图未能加载，已切换到矢量底图' })
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const local = loadLocal()
    if (!local) {
      // 新版草稿不存在时才找旧版数据，避免覆盖正在编辑的内容
      const legacy = findLegacyProject()
      if (legacy) {
        setLegacyProject(legacy)
        setLegacySaveCount(countLegacySaves())
      }
      return
    }
    stormHistory.reset(local.storms)
    setActiveStormId(local.storms[0]?.id || null)
    if (local.view) {
      // 真实画布尺寸要等 MapCanvas 挂载后才上报，这里先记下，等尺寸到了再约束
      pendingViewRef.current = local.view
    }
    // 仅在首次挂载时恢复本地草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!mapSize || !pendingViewRef.current) return
    const restored = pendingViewRef.current
    pendingViewRef.current = null
    setView(constrainView(restored, mapSize.width, mapSize.height))
  }, [mapSize])

  useEffect(() => {
    const timer = setTimeout(() => {
      const saved = saveLocal(serializeProject(storms, view))
      if (saved) {
        autoSaveWarnedRef.current = false
        return
      }
      // 只提示一次，避免之后每次改动都弹一遍；保存恢复成功后重新允许提示
      if (autoSaveWarnedRef.current) return
      autoSaveWarnedRef.current = true
      setNotice({ text: '自动保存失败：浏览器本地存储不可用或空间已满，请用「导出工程」备份当前数据' })
    }, 400)
    return () => clearTimeout(timer)
  }, [storms, view])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), notice.action ? 6000 : 3000)
    return () => clearTimeout(timer)
  }, [notice])

  /* -------------------------------------------------------------- 工具 */

  const findPoint = useCallback(
    (pointId) => {
      for (const storm of storms) {
        const point = storm.points.find((item) => item.id === pointId)
        if (point) return { storm, point }
      }
      return null
    },
    [storms],
  )

  const patchStorm = useCallback(
    (stormId, updater) => {
      commitStorms((prev) => prev.map((storm) => (storm.id === stormId ? updater(storm) : storm)))
    },
    [commitStorms],
  )

  /**
   * 改报点字段的两种写法：
   *   patchPoint —— 直接改，不压撤销记录（卡片里边输入边写数据时用，配 markPointHistory）
   *   markPointHistory —— 先把当前状态压进历史，让随后的连续修改整体算一步撤销
   */
  const patchPoint = useCallback(
    (pointId, changes) => {
      const found = findPoint(pointId)
      if (!found) return
      setStorms((prev) =>
        prev.map((storm) =>
          storm.id === found.storm.id
            ? {
                ...storm,
                points: storm.points.map((item) => (item.id === pointId ? { ...item, ...changes } : item)),
              }
            : storm,
        ),
      )
    },
    [findPoint, setStorms],
  )

  /** 通知条上的「撤销」只对产生它的那次操作有效：开始新的编辑就收起旧的可撤销通知 */
  const dismissUndoNotice = () => setNotice((current) => (current && current.action ? null : current))

  const markPointHistory = useCallback(() => {
    markStorms()
    dismissUndoNotice()
  }, [markStorms])

  const nextTime = useCallback(() => {
    const points = activeStorm ? activeStorm.points : []
    const times = points.map((point) => point.time).filter(Boolean)
    if (!times.length) return latestSynopticTime()
    // 取最大的时间而不是数组最后一个：路径可能没有按时间排序
    const latest = times.reduce((max, time) => (String(time) > String(max) ? time : max))
    return addHours(latest, 6)
  }, [activeStorm])

  const handleViewChange = useCallback((next) => setView(next), [])
  const handleSizeChange = useCallback((size) => {
    mapSizeRef.current = size
    setMapSize((prev) => (prev && prev.width === size.width && prev.height === size.height ? prev : { width: size.width, height: size.height }))
  }, [])

  /* ------------------------------------------------------------ 报点操作 */

  const handleMapClick = useCallback(
    ({ lat, lon }) => {
      setSelectedId(null)
      setEditing(null)
      setPending(draftForNew({ lat, lon, time: nextTime() }))
    },
    [nextTime],
  )

  const handleSelect = useCallback(
    (pointId) => {
      setSelectedId(pointId)
      const found = findPoint(pointId)
      if (found) setActiveStormId(found.storm.id)
    },
    [findPoint],
  )

  const openEditor = useCallback(
    (pointId) => {
      const found = findPoint(pointId)
      if (!found) return
      setActiveStormId(found.storm.id)
      setSelectedId(pointId)
      setPending(null)
      setEditing({ id: pointId, draft: draftFromPoint(found.point) })
    },
    [findPoint],
  )

  const handleMovePoint = useCallback(
    (pointId, lat, lon) => {
      const next = { lat: Number(lat.toFixed(1)), lon: Number(wrapLon(lon, 0).toFixed(1)) }
      setStorms((prev) =>
        prev.map((storm) =>
          storm.points.some((item) => item.id === pointId)
            ? {
                ...storm,
                points: storm.points.map((item) => (item.id === pointId ? { ...item, ...next } : item)),
              }
            : storm,
        ),
      )
    },
    [setStorms],
  )

  const handleDragStart = useCallback(() => {
    markStorms()
    dismissUndoNotice()
  }, [markStorms])

  const submitNewPoint = useCallback(
    (values) => {
      const point = createPoint(values)
      if (activeId) {
        patchStorm(activeId, (storm) => ({ ...storm, points: [...storm.points, point] }))
        setNotice({ text: `已添加第 ${(activeStorm?.points.length || 0) + 1} 个报点` })
      } else {
        const storm = { ...createStorm({ name: '', season: String(new Date().getUTCFullYear()) }), points: [point] }
        commitStorms((prev) => [...prev, storm])
        setActiveStormId(storm.id)
        setNotice({ text: '已自动创建一条新路径并添加报点' })
      }
      setPending(null)
      setSelectedId(point.id)
    },
    [activeId, activeStorm, commitStorms, patchStorm],
  )

  const submitEdit = useCallback(
    (values) => {
      if (!editing) return
      const found = findPoint(editing.id)
      if (!found) return
      patchStorm(found.storm.id, (storm) => ({
        ...storm,
        points: storm.points.map((item) => (item.id === editing.id ? { ...item, ...values } : item)),
      }))
      setEditing(null)
      setNotice({ text: '已保存该报点的修改' })
    },
    [editing, findPoint, patchStorm],
  )

  const deletePoint = useCallback(
    (pointId) => {
      if (!storms.some((storm) => storm.points.some((item) => item.id === pointId))) return
      const after = storms.map((storm) => ({
        ...storm,
        points: storm.points.filter((item) => item.id !== pointId),
      }))
      commitStorms(after)
      setSelectedId((current) => (current === pointId ? null : current))
      setEditing((current) => (current && current.id === pointId ? null : current))
      // 只有当前数据仍是这次删除的结果时才撤销，避免误撤之后发生的操作
      setNotice({ text: '已删除 1 个报点', action: { label: '撤销', run: () => undo(after) } })
    },
    [commitStorms, storms, undo],
  )

  const clearActiveTrack = useCallback(() => {
    if (!activeId) return
    const count = activeStorm?.points.length || 0
    if (!count) return
    const name = activeStorm?.name || '未命名路径'
    if (!window.confirm(`确定清空「${name}」的 ${count} 个报点吗？清空后仍可用「撤销」恢复。`)) return
    const after = storms.map((storm) => (storm.id === activeId ? { ...storm, points: [] } : storm))
    commitStorms(after)
    setSelectedId(null)
    setEditing(null)
    setPending(null)
    setNotice({ text: `已清空「${name}」的 ${count} 个报点`, action: { label: '撤销', run: () => undo(after) } })
  }, [activeId, activeStorm, commitStorms, storms, undo])

  const sortByTime = useCallback(() => {
    if (!activeId) return
    patchStorm(activeId, (storm) => ({
      ...storm,
      points: [...storm.points].sort((a, b) => String(a.time || '').localeCompare(String(b.time || ''))),
    }))
    setNotice({ text: '已按报点时间重新排序' })
  }, [activeId, patchStorm])

  /* ------------------------------------------------------------ 路径操作 */

  const addTrack = useCallback(() => {
    const storm = createStorm({ name: '', season: String(new Date().getUTCFullYear()) })
    commitStorms((prev) => [...prev, storm])
    setActiveStormId(storm.id)
    setSelectedId(null)
    setEditing(null)
    setPending(null)
    setNotice({ text: `已新建第 ${storms.length + 1} 条路径，接下来点击地图即为该路径报点` })
  }, [commitStorms, storms.length])

  const removeTrack = useCallback(
    (stormId) => {
      const target = storms.find((storm) => storm.id === stormId)
      if (!target) return
      const name = target.name || '未命名路径'
      if (!window.confirm(`确定删除路径「${name}」（${target.points.length} 个报点）吗？删除后可用「撤销」恢复。`)) return
      const remaining = storms.filter((storm) => storm.id !== stormId)
      commitStorms(remaining)
      if (activeId === stormId) setActiveStormId(remaining[0]?.id || null)
      setSelectedId(null)
      setEditing(null)
      setPending(null)
      setNotice({ text: `已删除路径「${name}」`, action: { label: '撤销', run: () => undo(remaining) } })
    },
    [activeId, commitStorms, storms, undo],
  )

  const renameActive = useCallback(
    (changes) => {
      if (!activeId) return
      // 同一字段的连续输入合并为一步撤销；失焦时 endMerge 结束本次输入会话
      const mergeKey = `rename:${activeId}:${Object.keys(changes).sort().join(',')}`
      commitStorms(
        (prev) => prev.map((storm) => (storm.id === activeId ? { ...storm, ...changes } : storm)),
        mergeKey,
      )
    },
    [activeId, commitStorms],
  )

  /** 载入旧版存储键里的工程：一次 commit，整段可撤销；旧数据本身不删除 */
  const loadLegacyProject = useCallback(() => {
    if (!legacyProject) return
    const stormsIn = reassignIds(legacyProject.payload.storms)
    commitStorms(stormsIn)
    setActiveStormId(stormsIn[0]?.id || null)
    setSelectedId(null)
    setEditing(null)
    setPending(null)
    setExcludedIds(new Set())
    const restoredView = legacyProject.payload.view
    if (restoredView) {
      pendingViewRef.current = restoredView
      if (mapSize) setView(constrainView(restoredView, mapSize.width, mapSize.height))
    }
    const moved = migrateLegacySaves()
    setSaves(listSaves())
    setLegacyProject(null)
    setNotice({
      text: `已载入旧版工程（${stormsIn.length} 条路径 · ${stormsIn.reduce((sum, storm) => sum + storm.points.length, 0)} 个报点）${moved ? `，并迁移了 ${moved} 个软件内存档` : ''}`,
      action: { label: '撤销', run: () => undo(stormsIn) },
    })
  }, [commitStorms, legacyProject, mapSize, undo])

  const dismissLegacyProject = useCallback(() => setLegacyDismissed(true), [])

  const newProject = useCallback(() => {
    const total = storms.reduce((sum, storm) => sum + storm.points.length, 0)
    if (total) {
      const ok = window.confirm(
        `当前有 ${storms.length} 条路径、共 ${total} 个报点，新建将清空全部内容（可用「撤销」恢复）。是否继续？`,
      )
      if (!ok) return
    }
    const after = []
    commitStorms(after)
    setActiveStormId(null)
    setSelectedId(null)
    setEditing(null)
    setPending(null)
    setExcludedIds(new Set())
    setView(defaultView())
    setNotice({ text: '已新建空白工程', action: { label: '撤销', run: () => undo(after) } })
  }, [commitStorms, storms, undo])

  const fitToTrack = useCallback(() => {
    const scope = activeStorm && activeStorm.points.length ? activeStorm : storms.find((s) => s.points.length)
    const points = scope ? scope.points : []
    if (!points.length) {
      setNotice({ text: '还没有报点，无法适配范围' })
      return
    }
    const refLon = points[0].lon
    let minLon = Infinity
    let maxLon = -Infinity
    let minLat = Infinity
    let maxLat = -Infinity
    for (const point of points) {
      const lon = wrapLon(point.lon, refLon)
      if (lon < minLon) minLon = lon
      if (lon > maxLon) maxLon = lon
      if (point.lat < minLat) minLat = point.lat
      if (point.lat > maxLat) maxLat = point.lat
    }
    const { width, height } = mapSizeRef.current
    const lonSpan = Math.max(maxLon - minLon, 10)
    const latSpan = Math.max(maxLat - minLat, 10)
    const scale = clamp(Math.min(width / (lonSpan * 1.35), height / (latSpan * 1.6)), 1, 120)
    setView(
      constrainView(
        { centerLon: (minLon + maxLon) / 2, centerLat: (minLat + maxLat) / 2, scale },
        width,
        height,
      ),
    )
  }, [activeStorm, storms])

  /* -------------------------------------------------------------- 导出 */

  const exportStormIds = useMemo(
    () => storms.filter((storm) => !excludedIds.has(storm.id)).map((storm) => storm.id),
    [storms, excludedIds],
  )

  // 导出用路径集合：先按勾选过滤，再按洋区裁剪（跨洋区的路径在边界处截断）
  const exportStorms = useMemo(
    () => clipStormsToBasin(storms.filter((storm) => !excludedIds.has(storm.id)), exportBasin),
    [storms, excludedIds, exportBasin],
  )

  const basinCounts = useMemo(
    () => countByBasin(storms.filter((storm) => !excludedIds.has(storm.id))),
    [storms, excludedIds],
  )

  /** 洋区导出时把镜头自动框到该洋区的报点范围 */
  const fitBasinView = useCallback((list, width, height) => {
    const bounds = pointsBounds(list)
    if (!bounds) return null
    const lonSpan = Math.max(bounds.lonMax - bounds.lonMin, 10)
    const latSpan = Math.max(bounds.latMax - bounds.latMin, 10)
    const scale = clamp(Math.min(width / (lonSpan * 1.3), height / (latSpan * 1.5)), 0.5, 120)
    return constrainView(
      {
        centerLon: (bounds.lonMin + bounds.lonMax) / 2,
        centerLat: (bounds.latMin + bounds.latMax) / 2,
        scale,
      },
      width,
      height,
    )
  }, [])

  /** 动画沿用 PNG 导出的取景规则：全部用当前视野，指定洋区则自动框到该洋区 */
  const animationView = useMemo(() => {
    if (exportBasin === ALL_BASINS) return view
    const { width, height } = mapSize || mapSizeRef.current
    return fitBasinView(exportStorms, width, height) || view
  }, [exportBasin, exportStorms, fitBasinView, mapSize, view])

  const toggleExportTrack = useCallback((stormId) => {
    setExcludedIds((prev) => {
      const next = new Set(prev)
      if (next.has(stormId)) next.delete(stormId)
      else next.add(stormId)
      return next
    })
  }, [])

  const setAllExportTracks = useCallback(
    (include) => {
      setExcludedIds(include ? new Set() : new Set(storms.map((storm) => storm.id)))
    },
    [storms],
  )

  const exportPng = useCallback(async () => {
    if (!basemap) {
      setNotice({ text: '底图尚未加载完成，请稍候再导出' })
      return
    }
    const selected = exportStorms
    const pointCount = selected.reduce((sum, storm) => sum + storm.points.length, 0)
    if (!pointCount) {
      setNotice({
        text: exportBasin === ALL_BASINS
          ? '所选路径中没有报点，无法导出图片'
          : `${basinName(exportBasin)}内没有报点，无法导出图片`,
      })
      return
    }
    const { width, height } = mapSizeRef.current
    if (!width || !height) {
      setNotice({ text: '地图尚未就绪，请稍候再导出' })
      return
    }
    // 全部：沿用当前地图视野；指定洋区：自动框到该洋区的报点范围
    const frame = exportBasin === ALL_BASINS ? view : fitBasinView(selected, width, height)
    if (!frame) {
      setNotice({ text: '无法确定该洋区的范围，请稍候再导出' })
      return
    }
    const factor = pngWidth / width
    // 导出要清晰：等待目标分辨率层级就绪，而不是退回低清层级
    const bgImage = background ? await background.ensure(factor * frame.scale) : null
    const outWidth = Math.round(width * factor)
    const outHeight = Math.round(height * factor)
    const canvas = document.createElement('canvas')
    canvas.width = outWidth
    canvas.height = outHeight
    const ctx = canvas.getContext('2d')
    const vp = createViewport({
      width: outWidth,
      height: outHeight,
      centerLon: frame.centerLon,
      centerLat: frame.centerLat,
      scale: frame.scale * factor,
      uiScale: frame.scale,
    })
    renderScene(ctx, {
      vp,
      basemap,
      storms: selected,
      ui: { ...display, selectedId: null, pending: null, hoverId: null },
      mode,
      backgroundImage: bgImage,
    })
    canvas.toBlob((blob) => {
      if (!blob) {
        setNotice({ text: '图片生成失败，请重试' })
        return
      }
      const scope = exportBasin === ALL_BASINS ? '' : `_${basinName(exportBasin)}`
      const base = selected.length === 1 ? selected[0].name : '台风路径'
      downloadBlob(`${safeFileName(`${base}${scope}`, '台风路径')}_${timestampSlug()}.png`, blob)
      setNotice({
        text: `已导出 ${outWidth}×${outHeight} 像素 PNG（${exportBasin === ALL_BASINS ? '全部' : basinName(exportBasin)} · ${selected.length} 条路径 · 总 ACE ${formatAce(totalAce(selected))}）`,
      })
    }, 'image/png')
  }, [background, basemap, display, exportBasin, exportStorms, fitBasinView, mode, pngWidth, view])

  const exportCsv = useCallback(() => {
    const rows = exportStorms.map((storm) => ({ storm, points: storm.points }))
    const pointCount = rows.reduce((sum, row) => sum + row.points.length, 0)
    if (!pointCount) {
      setNotice({
        text: exportBasin === ALL_BASINS
          ? '所选路径中没有报点，无法导出坐标'
          : `${basinName(exportBasin)}内没有报点，无法导出坐标`,
      })
      return
    }
    const scope = exportBasin === ALL_BASINS ? '' : `_${basinName(exportBasin)}`
    const base = rows.length === 1 ? rows[0].storm.name : '台风路径'
    downloadText(
      `${safeFileName(`${base}${scope}`, '台风路径')}_${timestampSlug()}.csv`,
      `\ufeff${toCsv(rows)}`,
      'text/csv;charset=utf-8',
    )
    setNotice({ text: `已导出坐标 CSV（${rows.length} 条路径 · 末尾附每条路径 ACE 与总 ACE ${formatAce(totalAce(exportStorms))}）` })
  }, [exportBasin, exportStorms])

  const exportJson = useCallback(() => {
    downloadText(
      `${safeFileName(storms.length === 1 ? storms[0].name : '', '台风路径')}_${timestampSlug()}.json`,
      JSON.stringify(serializeProject(storms, view), null, 2),
      'application/json',
    )
    setNotice({ text: '已导出工程文件' })
  }, [storms, view])

  /* ---------------------------------------------------------- 软件内存档 */

  const defaultSaveName = useMemo(() => {
    const named = storms.find((storm) => storm.name)
    const season = named?.season || storms[0]?.season || ''
    if (named) return season ? `${named.name}（${season}）` : named.name
    return season ? `${season} 年台风路径` : '台风路径'
  }, [storms])

  const saveAsNew = useCallback(
    (name) => {
      try {
        const { id, list } = writeSave({ name, payload: serializeProject(storms, view) })
        setSaves(list)
        setActiveSave({ id, name })
        setNotice({ text: `已保存到软件内：${name}` })
      } catch (error) {
        setNotice({ text: error?.message || String(error) })
      }
    },
    [storms, view],
  )

  const overwriteSave = useCallback(
    (id, name) => {
      try {
        const { list } = writeSave({ id, name, payload: serializeProject(storms, view) })
        setSaves(list)
        setActiveSave({ id, name })
        setNotice({ text: `已覆盖存档：${name}` })
      } catch (error) {
        setNotice({ text: error?.message || String(error) })
      }
    },
    [storms, view],
  )

  const loadSave = useCallback(
    (id) => {
      const data = readSave(id)
      if (!data) {
        setNotice({ text: '存档读取失败，文件可能已损坏' })
        return
      }
      const meta = saves.find((item) => item.id === id)
      commitStorms(data.storms)
      setActiveStormId(data.storms[0]?.id || null)
      if (data.view) setView(constrainView(data.view, mapSizeRef.current.width, mapSizeRef.current.height))
      setSelectedId(null)
      setEditing(null)
      setPending(null)
      setExcludedIds(new Set())
      setActiveSave(meta ? { id, name: meta.name } : null)
      setSavePanelOpen(false)
      setNotice({ text: `已读取存档：${meta?.name || '未命名存档'}` })
    },
    [commitStorms, saves],
  )

  const deleteSave = useCallback(
    (id) => {
      const meta = saves.find((item) => item.id === id)
      if (!window.confirm(`确定删除存档「${meta?.name || '未命名存档'}」吗？删除后无法恢复。`)) return
      try {
        setSaves(removeSave(id))
        setActiveSave((current) => (current && current.id === id ? null : current))
        setNotice({ text: '已删除存档' })
      } catch (error) {
        setNotice({ text: error?.message || String(error) })
      }
    },
    [saves],
  )

  /* --------------------------------------------------------- b-deck 编辑 */

  const bdeckStorm = useMemo(
    () => (bdeckEditId ? storms.find((storm) => storm.id === bdeckEditId) || null : null),
    [bdeckEditId, storms],
  )

  const gridStorm = useMemo(
    () => (gridEditId ? storms.find((storm) => storm.id === gridEditId) || null : null),
    [gridEditId, storms],
  )

  /** 把批量编辑的报点整体写回路径：一次 commit，整段可撤销 */
  const applyGridEdit = useCallback(
    (points) => {
      if (!gridEditId) return
      patchStorm(gridEditId, (storm) => ({ ...storm, points }))
      setGridEditId(null)
      setNotice({ text: `已应用批量编辑（${points.length} 个报点）` })
    },
    [gridEditId, patchStorm],
  )

  /** 把 b-deck 文本解析出的结果写回路径（保留原有 id） */
  const applyBdeckEdit = useCallback(
    (parsed) => {
      if (!bdeckEditId || !parsed) return
      patchStorm(bdeckEditId, (storm) => ({
        ...storm,
        name: parsed.name || storm.name,
        season: parsed.season || storm.season,
        basin: parsed.basin || storm.basin,
        number: parsed.number || storm.number,
        points: parsed.points,
      }))
      setBdeckEditId(null)
      setExcludedIds((prev) => {
        if (!prev.has(bdeckEditId)) return prev
        const next = new Set(prev)
        next.delete(bdeckEditId)
        return next
      })
      setNotice({ text: `已应用 b-deck 修改（${parsed.points.length} 个报点）` })
    },
    [bdeckEditId, patchStorm],
  )

  const importJson = useCallback(
    async (file) => {
      if (!file) return
      try {
        const parsed = parseProject(await file.text())
        const added = reassignIds(parsed.storms)
        const after = [...storms, ...added]
        commitStorms(after)
        setActiveStormId(added[0]?.id || null)
        setSelectedId(null)
        setEditing(null)
        setPending(null)
        setNotice({
          text: `已导入 ${added.length} 条路径，追加在当前 ${storms.length} 条之后`,
          action: { label: '撤销', run: () => undo(after) },
        })
      } catch (error) {
        setNotice({ text: `导入失败：${error?.message || error}` })
      }
    },
    [commitStorms, storms, undo],
  )

  const importBdeck = useCallback(
    async (file) => {
      if (!file) return
      try {
        const result = parseBdeck(await file.text())
        if (!result.storms.length) throw new Error('没有解析到任何报点，请确认是 ATCF b-deck（BEST track）文件')
        const added = reassignIds(result.storms)
        const after = [...storms, ...added]
        commitStorms(after)
        setActiveStormId(added[0].id)
        setSelectedId(null)
        setEditing(null)
        setPending(null)
        const points = added.reduce((sum, storm) => sum + storm.points.length, 0)
        const notes = [`已导入 ${added.length} 条路径 / ${points} 个报点，追加在当前 ${storms.length} 条之后`]
        if (result.duplicates) notes.push(`合并同时次重复记录 ${result.duplicates} 行`)
        if (result.conflicts.length) notes.push(`其中 ${result.conflicts.length} 个时次数值不一致，已保留先出现的一行`)
        if (result.nonBest) notes.push(`忽略非 BEST 行 ${result.nonBest} 行`)
        if (result.skipped) notes.push(`跳过无法识别的 ${result.skipped} 行`)
        if (result.unknownStatus.length) notes.push(`未知状态码 ${result.unknownStatus.join('、')}`)
        setNotice({ text: notes.join('；'), action: { label: '撤销', run: () => undo(after) } })
      } catch (error) {
        setNotice({ text: `导入失败：${error?.message || error}` })
      }
    },
    [commitStorms, storms, undo],
  )

  const exportBdeck = useCallback(() => {
    const selected = exportStorms
    const pointCount = selected.reduce((sum, storm) => sum + storm.points.length, 0)
    if (!pointCount) {
      setNotice({
        text: exportBasin === ALL_BASINS
          ? '所选路径中没有报点，无法导出 b-deck'
          : `${basinName(exportBasin)}内没有报点，无法导出 b-deck`,
      })
      return
    }
    const { text, skipped } = formatBdeck(selected)
    const scope = exportBasin === ALL_BASINS ? '' : `_${basinName(exportBasin)}`
    const base = selected.length === 1 ? selected[0].name : '台风路径'
    downloadText(`${safeFileName(`${base}${scope}`, '台风路径')}.txt`, text, 'text/plain;charset=utf-8')
    const notes = [
      `已导出 b-deck（${selected.length} 条路径 / ${pointCount - skipped} 个报点 · 总 ACE ${formatAce(totalAce(selected))}）`,
    ]
    if (skipped) notes.push(`${skipped} 个报点缺少时间，已跳过`)
    notes.push('b-deck 为定宽格式、没有 ACE 字段，ACE 见 PNG 统计框与坐标 CSV')
    setNotice({ text: notes.join('；') })
  }, [exportBasin, exportStorms])

  /* ------------------------------------------------------------ 快捷键 */

  useEffect(() => {
    const onKeyDown = (event) => {
      const tag = event.target?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (typing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (pending || editing) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault()
        deletePoint(selectedId)
        return
      }
      if (event.key === 'Enter' && selectedId) {
        event.preventDefault()
        openEditor(selectedId)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deletePoint, editing, openEditor, pending, redo, selectedId, undo])

  const totalPoints = useMemo(
    () => storms.reduce((sum, storm) => sum + storm.points.length, 0),
    [storms],
  )

  const usedIntensities = useMemo(() => {
    const used = new Set(storms.flatMap((storm) => storm.points.map((point) => point.intensity)))
    return INTENSITY_ORDER.filter((key) => used.has(key))
  }, [storms])

  const exportableCount = exportStormIds.length

  // ACE：默认按工程量口径统计全部路径，导出时按（筛选 + 洋区裁剪后的）导出集合统计
  const projectAce = useMemo(() => totalAce(storms), [storms])
  const exportAce = useMemo(() => totalAce(exportStorms), [exportStorms])

  return (
    <div className="app">
      <header className="app-head">
        <div className="brand">
          <span className="brand-title">气旋工作室</span>
          <span className="brand-sub">维基风格 · 离线底图 · 可绘多条路径</span>
        </div>

        <div className="head-fields">
          <label className="head-field">
            <span>当前路径名称</span>
            <input
              type="text"
              placeholder="如 海葵"
              disabled={!activeStorm}
              value={activeStorm ? activeStorm.name : ''}
              onChange={(event) => renameActive({ name: event.target.value })}
              onBlur={endMerge}
            />
          </label>
          <label className="head-field head-field-narrow">
            <span>年份</span>
            <input
              type="text"
              inputMode="numeric"
              placeholder="2026"
              disabled={!activeStorm}
              value={activeStorm ? activeStorm.season : ''}
              onChange={(event) => renameActive({ season: event.target.value })}
              onBlur={endMerge}
            />
          </label>
        </div>

        <div className="head-actions">
          <button type="button" className="btn" onClick={() => undo()} disabled={!stormHistory.canUndo} title="撤销（Ctrl+Z）">
            撤销
          </button>
          <button type="button" className="btn" onClick={redo} disabled={!stormHistory.canRedo} title="重做（Ctrl+Shift+Z）">
            重做
          </button>
          <span className="divider" />
          <button type="button" className="btn" onClick={newProject}>
            新建
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
            title="导入 .json 工程文件（追加到现有路径，不覆盖）"
          >
            打开工程
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => bdeckInputRef.current?.click()}
            title="导入 ATCF b-deck（BEST track）文件，追加到现有路径；风圈数据会被忽略"
          >
            导入 b-deck
          </button>
          <button type="button" className="btn" onClick={() => setSavePanelOpen(true)}>
            存档
          </button>
          <button
            type="button"
            className="btn"
            onClick={exportJson}
            title="导出为 .json 工程文件（可拷给别人或换电脑继续编辑）"
          >
            导出工程文件
          </button>
          <span className="divider" />
          <button type="button" className="btn btn-primary" onClick={exportPng}>
            导出 PNG
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setAnimOpen(true)}
            title="按报点时间回放路径，可导出 WebM 视频"
          >
            路径动画
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setF13Open(true)}
            title="F13 成片风格：整季时间轴、气旋图标、日期环、ACE 进度条，可导出 WebM"
          >
            气旋季动画
          </button>
          <button type="button" className="btn" onClick={exportCsv}>
            导出坐标
          </button>
          <button
            type="button"
            className="btn"
            onClick={exportBdeck}
            title="按 ATCF b-deck 格式导出，风圈一律写 0"
          >
            导出 b-deck
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden-input"
            onChange={(event) => {
              importJson(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          <input
            ref={bdeckInputRef}
            type="file"
            accept=".txt,.bst,.bdeck,text/plain"
            className="hidden-input"
            onChange={(event) => {
              importBdeck(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar">
          <section className="panel">
            <div className="panel-head">
              <h3>路径</h3>
              <span className="panel-note" title="累积气旋能量（10⁴ kt²）：6 小时正报且热带性质 TC、强度 TS–C5、风速 ≥ 35 kt 的报点风速平方和">
                总 ACE {formatAce(projectAce)}
              </span>
              <span className="export-tracks-actions">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setBdeckEditId(activeId)}
                  disabled={!activeStorm || !activeStorm.points.length}
                  title="用 b-deck 文本编辑当前路径"
                >
                  编辑 b-deck
                </button>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setGridEditId(activeId)}
                  disabled={!activeStorm || !activeStorm.points.length}
                  title="以表格方式批量修改报点字段"
                >
                  批量编辑
                </button>
                <button type="button" className="link-btn" onClick={addTrack}>
                  + 新建路径
                </button>
              </span>
            </div>
            <TrackList
              storms={storms}
              activeId={activeId}
              onActivate={setActiveStormId}
              onDelete={removeTrack}
            />
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>报点{activeStorm?.name ? ` · ${activeStorm.name}` : ''}</h3>
              <button type="button" className="link-btn" onClick={fitToTrack}>
                适配范围
              </button>
            </div>
            <PointList
              storm={activeStorm || { points: [] }}
              selectedId={selectedId}
              onSelect={handleSelect}
              onEdit={openEditor}
              onDelete={deletePoint}
              onSortByTime={sortByTime}
              onClearAll={clearActiveTrack}
            />
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>底图</h3>
              <span className="panel-note">维基经典背景</span>
            </div>
            <div className="segmented">
              {[
                ['satellite', '卫星底图'],
                ['vector', '矢量底图'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`segmented-item ${mode === key ? 'segmented-item-active' : ''}`}
                  onClick={() => setMode(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="panel-tip">
              卫星底图为 NASA Blue Marble（公有领域），等距圆柱投影；矢量底图为离线 Natural Earth 海岸线。
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>导出设置</h3>
              <span className="panel-note">
                已选 {exportableCount} / {storms.length} 条 · 导出 ACE {formatAce(exportAce)}
              </span>
            </div>
            {storms.length > 1 && (
              <div className="export-tracks">
                <div className="export-tracks-head">
                  <span>包含的路径</span>
                  <span className="export-tracks-actions">
                    <button type="button" className="link-btn" onClick={() => setAllExportTracks(true)}>
                      全选
                    </button>
                    <button type="button" className="link-btn" onClick={() => setAllExportTracks(false)}>
                      全不选
                    </button>
                  </span>
                </div>
                <ul className="check-list">
                  {storms.map((storm) => (
                    <li key={storm.id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={!excludedIds.has(storm.id)}
                          onChange={() => toggleExportTrack(storm.id)}
                        />
                        <span>
                          {storm.name || '未命名路径'}
                          <em className="check-note">{storm.points.length} 点</em>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <label className="field">
              <span className="field-label">
                导出洋区
                <em className="field-hint">跨洋区的路径会在边界处截断</em>
              </span>
              <select value={exportBasin} onChange={(event) => setExportBasin(event.target.value)}>
                <option value={ALL_BASINS}>全部（按当前地图视野）</option>
                {BASINS.map((basin) => (
                  <option key={basin.key} value={basin.key}>
                    {basin.name}（{basinCounts[basin.key]} 个报点）
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">PNG 宽度</span>
              <select value={pngWidth} onChange={(event) => setPngWidth(Number(event.target.value))}>
                {PNG_WIDTHS.map((width) => (
                  <option key={width} value={width}>
                    {width} 像素
                  </option>
                ))}
              </select>
            </label>
            <p className="panel-tip">
              {exportBasin === ALL_BASINS
                ? '导出内容与当前地图视野、下方显示选项保持一致。'
                : `导出${basinName(exportBasin)}：镜头自动框到该洋区的报点范围，区外报点被裁掉。`}
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>显示选项</h3>
            </div>
            <div className="check-list">
              {[
                ['showGrid', '经纬网格与度数标注'],
                ['showTrackNames', '路径名称标注'],
                ['showTitle', '总标题'],
                ['showLegend', '强度图例'],
                ['showLabels', '报点时间标注'],
                ['showAce', 'ACE 统计框（各路径与合计）'],
              ].map(([key, label]) => (
                <label key={key} className="check">
                  <input
                    type="checkbox"
                    checked={display[key]}
                    onChange={(event) => setDisplay((prev) => ({ ...prev, [key]: event.target.checked }))}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>强度图例</h3>
              <span className="panel-note">萨菲尔-辛普森</span>
            </div>
            <ul className="legend">
              {INTENSITY_ORDER.map((key) => {
                const meta = intensityMeta(key)
                const used = usedIntensities.includes(key)
                return (
                  <li key={key} className={used ? 'legend-item legend-item-used' : 'legend-item'}>
                    <span className="swatch" style={{ background: meta.color }} />
                    <span className="legend-name">{meta.name}</span>
                    <span className="legend-short">{meta.short}</span>
                  </li>
                )
              })}
            </ul>
            <p className="panel-tip">
              颜色只表示强度，取自维基百科 Template:Storm colour 现行标准；温带气旋等非热带性质同样按强度上色。
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>形状图例</h3>
              <span className="panel-note">系统性质</span>
            </div>
            <ul className="legend legend-single">
              {TYPE_ORDER.map((key) => {
                const meta = typeMeta(key)
                return (
                  <li key={key} className="legend-item legend-item-used">
                    <ShapeSwatch shape={meta.shape} color="#8fa3bb" />
                    <span className="legend-name">{meta.name}</span>
                    <span className="legend-short">{meta.short}</span>
                  </li>
                )
              })}
            </ul>
            <p className="panel-tip">
              热带气旋用圆、副热带用方块，温带气旋 / 扰动低压区 / 残余低涡统一用等边三角。
            </p>
          </section>
        </aside>

        <main className="map-area">
          <MapCanvas
            storms={storms}
            view={view}
            onViewChange={handleViewChange}
            basemap={basemap}
            mode={mode}
            background={background}
            backgroundVersion={backgroundTick}
            selectedId={selectedId}
            pending={pending}
            display={display}
            onSelect={handleSelect}
            onAddPoint={handleMapClick}
            onMovePoint={handleMovePoint}
            onEditPoint={openEditor}
            onDeletePoint={deletePoint}
            onPatchPoint={patchPoint}
            onMarkPoint={markPointHistory}
            onDragStart={handleDragStart}
            onSizeChange={handleSizeChange}
          />

          <div className="map-hint">
            滚轮缩放 · 拖拽平移 · 点击地图给当前路径报点 · 拖拽圆点微调 · 单击圆点看详情 · 双击圆点编辑
          </div>

          {notice && (
            <div className="notice">
              <span>{notice.text}</span>
              {notice.action && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    notice.action.run()
                    setNotice(null)
                  }}
                >
                  {notice.action.label}
                </button>
              )}
            </div>
          )}

          {legacyProject && !legacyDismissed && (
            <div className="notice notice-legacy">
              <span>
                检测到旧版「台风路径报点工具」留下的工程（{legacyProject.payload.storms.length} 条路径 ·{' '}
                {legacyProject.payload.storms.reduce((sum, storm) => sum + storm.points.length, 0)} 个报点
                {legacySaveCount > 0 ? ` · ${legacySaveCount} 个软件内存档` : ''}）。载入会用旧工程替换当前视图。
              </span>
              <button type="button" className="link-btn" onClick={loadLegacyProject}>
                载入旧工程
              </button>
              <button type="button" className="link-btn" onClick={dismissLegacyProject}>
                忽略
              </button>
            </div>
          )}

          {!basemap && (
            <div className="map-overlay">
              {basemapError ? (
                <>
                  <strong>底图加载失败</strong>
                  <span>{basemapError}</span>
                  <span>请确认 public/geo 下的 Natural Earth 数据文件存在，然后刷新页面。</span>
                </>
              ) : (
                <strong>正在加载离线底图…</strong>
              )}
            </div>
          )}

          {basemap && totalPoints === 0 && (
            <div className="map-overlay map-overlay-hint">
              <strong>点击地图任意位置开始报点</strong>
              <span>第一个报点会自动创建一条新路径；也可以在左侧「路径」里先新建多条路径分别绘制。</span>
            </div>
          )}
        </main>
      </div>

      {pending && (
        <PointPanel
          mode="create"
          draft={pending}
          onSubmit={submitNewPoint}
          onCancel={() => setPending(null)}
        />
      )}

      {editing && (
        <PointPanel
          mode="edit"
          draft={editing.draft}
          onSubmit={submitEdit}
          onDelete={() => deletePoint(editing.id)}
          onCancel={() => setEditing(null)}
        />
      )}

      {savePanelOpen && (
        <SavePanel
          saves={saves}
          activeSave={activeSave}
          defaultName={defaultSaveName}
          onSaveNew={saveAsNew}
          onOverwrite={overwriteSave}
          onLoad={loadSave}
          onDelete={deleteSave}
          onClose={() => setSavePanelOpen(false)}
        />
      )}

      {bdeckStorm && (
        <BdeckPanel
          storm={bdeckStorm}
          onApply={applyBdeckEdit}
          onClose={() => setBdeckEditId(null)}
        />
      )}

      {gridStorm && (
        <GridEditor
          storm={gridStorm}
          onApply={applyGridEdit}
          onClose={() => setGridEditId(null)}
        />
      )}

      {animOpen && (
        <AnimationPanel
          storms={exportStorms}
          basemap={basemap}
          background={background}
          mode={mode}
          display={display}
          view={animationView}
          frameWidth={mapSize?.width || mapSizeRef.current.width}
          frameHeight={mapSize?.height || mapSizeRef.current.height}
          onClose={() => setAnimOpen(false)}
        />
      )}

      {f13Open && (
        <F13AnimationPanel storms={exportStorms} basemap={basemap} background={background} onClose={() => setF13Open(false)} />
      )}
    </div>
  )
}
