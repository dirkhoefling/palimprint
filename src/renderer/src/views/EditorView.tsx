import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import {
  Stage,
  Layer,
  Image as KImage,
  Rect,
  Ellipse,
  Arrow,
  Line,
  Text,
  Group,
  Circle,
  Path,
  Transformer
} from 'react-konva'
import Konva from 'konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import type { ArrowStyle, Doc, NumFormat, NumStyle, Shape, TextRun, Tool } from '../editor-types'
import {
  BLUR_RADIUS, BUBBLE_FONT, BUBBLE_PAD, bubbleFitHeight, bubbleLayout, bubblePath,
  bubbleRuns, bubbleTailDefault, layoutBubbleText, layoutTextRuns, numberLabel,
  parseNumberValue, runsHaveStyle, runsToText, textRuns
} from '../editor-types'
import { htmlToRuns, runsToHtml, trimRunsEnd } from '../rich-text'
import { svgFromDoc, parseSvg } from '../svg'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Selection id of the background bitmap layer (never a shape id). */
const BG_ID = '__bg__'

/** Screen-pixel padding around the canvas inside the stage, so transformer
 *  anchors and drag handles of objects at the canvas edge stay reachable. */
const VIEW_PAD = 16

/** Per-tool stroke widths, persisted so new editor windows reuse them. */
const WIDTHS_KEY = 'palimprint.strokeWidths'
function loadStrokeWidths(): Partial<Record<Tool, number>> {
  try {
    return JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}') as Partial<Record<Tool, number>>
  } catch {
    return {}
  }
}

/** Other last-used object styles (persisted): settings changed on an object
 *  become the defaults for newly created objects. */
const STYLE_KEY = 'palimprint.stylePrefs'
interface StylePrefs {
  cornerRadius?: number
  textFontSize?: number
  emojiFontSize?: number
  numFormat?: NumFormat
  numGroup?: string
}
function loadStylePrefs(): StylePrefs {
  try {
    return JSON.parse(localStorage.getItem(STYLE_KEY) ?? '{}') as StylePrefs
  } catch {
    return {}
  }
}

const COLORS = ['#e11d48', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#111111', '#ffffff']
const EMOJIS = ['✅', '❌', '⚠️', '❗', '❓', '⭐', '🔥', '💡', '👍', '👉']

const ARROW_STYLES: { id: ArrowStyle; icon: string; label: string }[] = [
  { id: 'solid', icon: '→', label: 'Solid arrow' },
  { id: 'dashed', icon: '⇢', label: 'Dashed arrow' },
  { id: 'double', icon: '↔', label: 'Double-headed arrow' },
  { id: 'double-dashed', icon: '⇠⇢', label: 'Dashed double-headed arrow' }
]

const NUM_STYLES: { id: NumStyle; icon: string; label: string }[] = [
  { id: 'circle', icon: '●', label: 'Circle badge' },
  { id: 'square', icon: '■', label: 'Rounded square badge' },
  { id: 'pin', icon: '📍', label: 'Pin with pointer (rotate to aim)' }
]

const TOOLS: { id: Tool; icon: string; label: string }[] = [
  { id: 'select', icon: '⌖', label: 'Select / move (V)' },
  { id: 'crop', icon: '✂', label: 'Crop image (C)' },
  { id: 'rect', icon: '▭', label: 'Rectangle (R)' },
  { id: 'ellipse', icon: '◯', label: 'Ellipse (E)' },
  { id: 'arrow', icon: '↗', label: 'Arrow (A)' },
  { id: 'line', icon: '─', label: 'Line (L)' },
  { id: 'pen', icon: '✎', label: 'Freehand pen (P)' },
  { id: 'text', icon: 'T', label: 'Text (T)' },
  { id: 'bubble', icon: '💬', label: 'Speech bubble (S)' },
  { id: 'number', icon: '①', label: 'Numbered marker (N)' },
  { id: 'emoji', icon: '☺', label: 'Icon / emoji stamp (I)' },
  { id: 'blur', icon: '▒', label: 'Blur (U)' },
  { id: 'redact', icon: '▮', label: 'Redact / solid block (B)' },
  { id: 'ocr', icon: '🔍', label: 'Extract text via AI (O) — configure in Settings' }
]

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select', c: 'crop', r: 'rect', e: 'ellipse', a: 'arrow',
  l: 'line', p: 'pen', t: 'text', s: 'bubble', n: 'number', i: 'emoji',
  u: 'blur', b: 'redact', o: 'ocr'
}

// Drag-to-draw tools: existing shapes can be selected/moved/resized while these
// are active, and the tool stays active after drawing (no auto-switch to select).
const DRAW_TOOLS = new Set<Tool>(['rect', 'ellipse', 'arrow', 'line', 'pen', 'redact', 'blur'])

// Tools in which clicking an existing object selects/moves/resizes it (empty
// space still creates a new object). Draw tools plus the stamp/text tools.
const EDIT_TOOLS = new Set<Tool>([...DRAW_TOOLS, 'emoji', 'number', 'bubble', 'text'])

let shapeCounter = 0
function newId(): string {
  return `s-${Date.now()}-${shapeCounter++}`
}

function useImg(src: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    if (!src) return
    const el = new window.Image()
    el.onload = (): void => setImg(el)
    el.src = src
  }, [src])
  return img
}

/** A pasted bitmap overlay (its data URL lives in the shape's src). */
function PastedImage({
  s, common, onResize, onReady
}: {
  s: Shape
  common: Record<string, unknown>
  onResize: (patch: Partial<Shape>) => void
  onReady?: () => void
}): React.JSX.Element | null {
  const img = useImg(s.src ?? '')
  useEffect(() => {
    if (img) onReady?.()
  }, [img, onReady])
  if (!img) return null
  return (
    <KImage {...common} image={img} x={s.x} y={s.y} width={s.width} height={s.height}
      onTransformEnd={(e: KonvaEventObject<Event>) => {
        const nd = e.target
        onResize({
          x: nd.x(), y: nd.y(),
          width: Math.max(8, (s.width ?? 0) * nd.scaleX()),
          height: Math.max(8, (s.height ?? 0) * nd.scaleY())
        })
        nd.scale({ x: 1, y: 1 })
      }}
    />
  )
}

/**
 * A blur region: renders the content underneath it (background plus every
 * shape below it in the layer order, passed as children in image coordinates)
 * into a cached, blur-filtered Konva group, clipped to the shape's rectangle.
 */
function BlurGroup({
  s, common, isDraft, zoom, contentKey, onResize, children
}: {
  s: Shape
  common: Record<string, unknown>
  isDraft: boolean
  zoom: number
  /** Changes whenever the content below the region changes — triggers re-caching. */
  contentKey: string
  onResize: (patch: Partial<Shape>) => void
  children: React.ReactNode
}): React.JSX.Element {
  const innerRef = useRef<Konva.Group | null>(null)
  const x = s.x ?? 0
  const y = s.y ?? 0
  const w = s.width ?? 0
  const h = s.height ?? 0
  const radius = s.blurRadius ?? BLUR_RADIUS

  useEffect(() => {
    const g = innerRef.current
    if (!g) return
    if (w < 2 || h < 2) {
      g.clearCache()
      return
    }
    // Cache a padded region so pixels at the rectangle's edge blur with their
    // real neighbourhood (the clip hides the padding). pixelRatio 1 keeps the
    // blur in image pixels, independent of the current zoom.
    const pad = radius * 2
    g.cache({ x: x - pad, y: y - pad, width: w + pad * 2, height: h + pad * 2, pixelRatio: 1 })
    g.getLayer()?.batchDraw()
  }, [contentKey, x, y, w, h, radius])

  // The blurred visual and the interactive rectangle are separate siblings:
  // the visual group contains a full-size copy of the image, and Konva's
  // client-rect calculation ignores clipping — putting the shape id on that
  // group made the transformer frame the whole image instead of the region.
  return (
    <Fragment>
      <Group x={x} y={y} clipX={0} clipY={0} clipWidth={w} clipHeight={h} listening={false}>
        <Group ref={innerRef} x={-x} y={-y}
          // Konva's stack blur ≈ Gaussian with σ = radius/2, so double the
          // stored radius to match the SVG export's feGaussianBlur stdDeviation.
          filters={[Konva.Filters.Blur]} blurRadius={radius * 2}
        >
          {children}
        </Group>
      </Group>
      <Rect {...common} x={x} y={y} width={w} height={h} fill="transparent"
        stroke={isDraft ? '#38bdf8' : undefined}
        dash={isDraft ? [6 / zoom, 4 / zoom] : undefined}
        strokeWidth={isDraft ? 1.5 / zoom : 0}
        onTransformEnd={(e: KonvaEventObject<Event>) => {
          const nd = e.target
          onResize({
            x: nd.x(), y: nd.y(),
            width: Math.max(4, w * nd.scaleX()),
            height: Math.max(4, h * nd.scaleY())
          })
          nd.scale({ x: 1, y: 1 })
        }}
      />
    </Fragment>
  )
}

export default function EditorView({ captureId }: { captureId: string }): React.JSX.Element {
  const [doc, setDoc] = useState<Doc>({ bg: '', shapes: [], counter: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [color, setColor] = useState(COLORS[0])
  const [strokeWidth, setStrokeWidth] = useState(3)
  const [emoji, setEmoji] = useState(EMOJIS[0])
  const [numStyle, setNumStyle] = useState<NumStyle>('circle')
  const [numFormat, setNumFormat] = useState<NumFormat>(() => loadStylePrefs().numFormat ?? 'digit')
  const [numGroup, setNumGroup] = useState<string>(() => loadStylePrefs().numGroup ?? 'A')
  const [arrowStyle, setArrowStyle] = useState<ArrowStyle>('solid')
  // Each tool remembers its own stroke width (persisted across editor
  // windows); arrows default to a beefy 12px.
  const [storedWidths] = useState(loadStrokeWidths)
  const strokeWidthByTool = useRef(storedWidths)
  const [storedStyles] = useState(loadStylePrefs)
  const stylePrefs = useRef(storedStyles)
  const saveStylePref = useCallback((patch: StylePrefs): void => {
    Object.assign(stylePrefs.current, patch)
    localStorage.setItem(STYLE_KEY, JSON.stringify(stylePrefs.current))
  }, [])
  useEffect(() => {
    setStrokeWidth(strokeWidthByTool.current[tool] ?? (tool === 'arrow' ? 12 : 3))
  }, [tool])
  const [blurRadius, setBlurRadius] = useState(BLUR_RADIUS)
  const [bubbleFontSize, setBubbleFontSize] = useState<number | 'auto'>(16)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; shapeId: string } | null>(null)
  // Live position while the bubble-tail handle is being dragged (committed on release).
  const [tailDrag, setTailDrag] = useState<{ id: string; x: number; y: number } | null>(null)
  // Live box while a bubble is being resized via its box rect (committed on
  // transform end); the bubble is redrawn at this size instead of scaled.
  const [boxLive, setBoxLive] = useState<
    { id: string; x: number; y: number; w: number; h: number } | null
  >(null)
  const richRef = useRef<HTMLDivElement | null>(null)
  // Live position while an arrow/line endpoint handle is being dragged (committed on release).
  const [ptDrag, setPtDrag] = useState<{ id: string; index: number; x: number; y: number } | null>(null)
  // Live corner radius while a rect's rounding handle is dragged.
  const [radDrag, setRadDrag] = useState<{ id: string; r: number } | null>(null)
  const [ocrBox, setOcrBox] = useState<Box | null>(null)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrResult, setOcrResult] = useState<{ text: string; box: Box } | null>(null)
  // Selection is a list; most single-object features use the derived
  // selectedId, which is null when nothing or several objects are selected.
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null
  const setSelectedId = useCallback(
    (id: string | null): void => setSelectedIds(id ? [id] : []),
    []
  )
  // Live rubber-band rectangle while marquee-selecting in the select tool.
  const [selBox, setSelBox] = useState<Box | null>(null)
  const [draft, setDraft] = useState<Shape | null>(null)
  const [cropBox, setCropBox] = useState<Box | null>(null)
  const [editing, setEditing] = useState<{ shape: Shape; isNew: boolean } | null>(null)
  const [numEditing, setNumEditing] = useState<{
    id: string
    value: number
    x: number
    y: number
    fontSize: number
    color: string
  } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [toast, setToast] = useState('')

  const historyRef = useRef<Doc[]>([])
  const futureRef = useRef<Doc[]>([])
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const selectedIdsRef = useRef<string[]>([])
  selectedIdsRef.current = selectedIds
  // Active marquee gesture (select tool): where it started, whether shift/ctrl
  // was held (additive), whether it began on the bg layer, and if it moved
  // far enough to count as a drag rather than a click.
  const marqueeRef = useRef<{
    start: { x: number; y: number }
    additive: boolean
    onBg: boolean
    moved: boolean
    box?: Box
  } | null>(null)
  // While dragging one shape of a multi-selection: the other selected nodes
  // and their start positions, moved along live and committed together.
  const dragGroupRef = useRef<{
    draggedId: string
    origin: { x: number; y: number }
    others: { id: string; node: Konva.Node; x0: number; y0: number }[]
  } | null>(null)
  const stageRef = useRef<Konva.Stage | null>(null)
  const trRef = useRef<Konva.Transformer | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const docRef = useRef(doc)
  docRef.current = doc

  const bgImg = useImg(doc.bg)
  // The background bitmap is a layer on a transparent canvas: it keeps its
  // natural size and sits at (bgX, bgY). The canvas itself is the union of
  // the bitmap and all shapes — measured after each render by the auto-grow/
  // shrink effect below and cached here (falls back to the bitmap size).
  const bgW = doc.bgW ?? bgImg?.naturalWidth ?? 0
  const bgH = doc.bgH ?? bgImg?.naturalHeight ?? 0
  const bgX = doc.bgX ?? 0
  const bgY = doc.bgY ?? 0
  // Shapes with index < bgZ render below the background bitmap.
  const bgZ = Math.min(doc.bgZ ?? 0, doc.shapes.length)
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number } | null>(null)
  const imgW = canvasDims?.w ?? bgW
  const imgH = canvasDims?.h ?? bgH
  // Bumped when an image layer finishes loading, so measuring effects re-run
  // (a fresh capture has nothing but its screenshot layer to size the canvas).
  const [imgReadyTick, setImgReadyTick] = useState(0)
  const bumpImgReady = useCallback((): void => setImgReadyTick((t) => t + 1), [])

  // A new background bitmap (open / crop) invalidates the measured canvas.
  useEffect(() => setCanvasDims(null), [doc.bg])

  // ------------------------------------------------------------ document --

  useEffect(() => {
    document.title = 'Palimprint Editor'
    void window.api.captureData(captureId).then((cd) => {
      if (!cd) {
        console.warn('[editor] no capture data for id', captureId)
        return
      }
      console.warn(`[editor] capture data: kind=${cd.kind} length=${cd.data.length}`)
      if (cd.kind === 'png') {
        // New captures open as a transparent canvas with the screenshot as a
        // regular image layer — same as pasted images, so every layer
        // function (move, resize, reorder, delete) applies uniformly.
        const el = new window.Image()
        el.onload = (): void => {
          setDoc({
            bg: '',
            shapes: [{
              id: newId(), type: 'image', x: 0, y: 0,
              width: el.naturalWidth, height: el.naturalHeight,
              src: cd.data, color: COLORS[0], strokeWidth: 3
            }],
            counter: 1
          })
        }
        el.src = cd.data
      } else {
        const parsed = parseSvg(cd.data)
        if (parsed) {
          console.warn(`[editor] svg parsed: shapes=${parsed.shapes.length} bg=${parsed.bg.length}`)
          setDoc(parsed)
        } else {
          console.warn('[editor] svg parse FAILED')
        }
      }
    })
  }, [captureId])

  const fitZoom = useCallback((w: number, h: number): number => {
    const wrap = wrapRef.current
    if (!wrap || !w || !h) return 1
    return Math.min(
      1,
      (wrap.clientWidth - 48 - VIEW_PAD * 2) / w,
      (wrap.clientHeight - 48 - VIEW_PAD * 2) / h
    )
  }, [])

  const fittedRef = useRef(false)
  useEffect(() => {
    if (imgW && imgH && !fittedRef.current) {
      fittedRef.current = true
      console.warn(`[editor] canvas sized ${imgW}x${imgH}`)
      setZoom(fitZoom(imgW, imgH))
    }
  }, [imgW, imgH, fitZoom])

  const dirtyRef = useRef(false)
  const markDirty = useCallback((dirty: boolean): void => {
    if (dirtyRef.current !== dirty) {
      dirtyRef.current = dirty
      window.api.editorSetDirty(dirty)
    }
  }, [])

  const commit = useCallback((next: Doc): void => {
    historyRef.current.push(docRef.current)
    if (historyRef.current.length > 50) historyRef.current.shift()
    futureRef.current = []
    // Update the ref immediately so several commits in the same tick (e.g. a
    // multi-selection transform fires transformend once per node) compose
    // instead of each starting from the same stale doc.
    docRef.current = next
    setDoc(next)
    markDirty(true)
  }, [markDirty])

  const undo = useCallback((): void => {
    const prev = historyRef.current.pop()
    if (prev) {
      futureRef.current.push(docRef.current)
      setDoc(prev)
      setSelectedId(null)
      markDirty(true)
    }
  }, [markDirty])

  const redo = useCallback((): void => {
    const next = futureRef.current.pop()
    if (next) {
      historyRef.current.push(docRef.current)
      setDoc(next)
      setSelectedId(null)
      markDirty(true)
    }
  }, [markDirty])

  const showToast = useCallback((msg: string): void => {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2200)
  }, [])

  // -------------------------------------------------------------- export --

  /** Runs fn with selection UI (transformer, drag handles) hidden. */
  const withUiHidden = useCallback(<T,>(fn: () => T): T | '' => {
    const stage = stageRef.current
    if (!stage) return ''
    const tr = trRef.current
    const handles = stage.find('.ui-handle')
    tr?.visible(false)
    handles.forEach((h) => h.visible(false))
    stage.draw()
    try {
      return fn()
    } finally {
      handles.forEach((h) => h.visible(true))
      tr?.visible(true)
      stage.draw()
    }
  }, [])

  const exportDataURL = useCallback((): string => {
    const stage = stageRef.current
    if (!stage) return ''
    return withUiHidden(() =>
      stage.toDataURL({
        x: VIEW_PAD,
        y: VIEW_PAD,
        width: imgW * zoom,
        height: imgH * zoom,
        pixelRatio: 1 / zoom,
        mimeType: 'image/png'
      })
    )
  }, [withUiHidden, imgW, imgH, zoom])

  const doCopy = useCallback(async (): Promise<void> => {
    setSelectedId(null)
    const url = exportDataURL()
    if (url) {
      await window.api.copyImage(url)
      showToast('Copied to clipboard')
    }
  }, [exportDataURL, showToast])

  /** Copies only the selected object(s) as a transparent PNG — a single
   *  shape/bg layer directly, several as a composition over their union
   *  bounds. Returns false when nothing is selected. */
  const copySelectedObject = useCallback(async (): Promise<boolean> => {
    const sel = selectedIds
    if (!sel.length) return false
    const stage = stageRef.current
    if (!stage) return false

    let url = ''
    if (sel.length === 1) {
      const node = stage.findOne(`#${sel[0]}`)
      if (!node) return false
      const shape = docRef.current.shapes.find((s) => s.id === sel[0])
      url = withUiHidden(() =>
        shape?.type === 'blur'
          ? // A blur region's own node is a transparent rect — capture the
            // visible (blurred) stage area at its bounds instead.
            stage.toDataURL({
              x: (shape.x ?? 0) * zoom + VIEW_PAD, y: (shape.y ?? 0) * zoom + VIEW_PAD,
              width: (shape.width ?? 0) * zoom, height: (shape.height ?? 0) * zoom,
              pixelRatio: 1 / zoom, mimeType: 'image/png'
            })
          : node.toDataURL({ pixelRatio: 1 / zoom, mimeType: 'image/png' })
      )
    } else {
      // Multi-selection: hide everything else (incl. the bg layer) and grab
      // the stage over the selection's union bounds.
      const layer = stage.getLayers()[0]
      if (!layer) return false
      const nodes = sel
        .map((id) => stage.findOne(`#${id}`))
        .filter((n): n is Konva.Node => Boolean(n))
      if (!nodes.length) return false
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const n of nodes) {
        const r = n.getClientRect({ relativeTo: layer })
        minX = Math.min(minX, r.x)
        minY = Math.min(minY, r.y)
        maxX = Math.max(maxX, r.x + r.width)
        maxY = Math.max(maxY, r.y + r.height)
      }
      const selSet = new Set(sel)
      const hidden: Konva.Node[] = []
      const hide = (n: Konva.Node | undefined): void => {
        if (n && n.visible()) {
          n.visible(false)
          hidden.push(n)
        }
      }
      if (!selSet.has(BG_ID)) hide(stage.findOne(`#${BG_ID}`) ?? undefined)
      docRef.current.shapes
        .filter((s) => !selSet.has(s.id))
        .forEach((s) => hide(stage.findOne(`#${s.id}`) ?? undefined))
      try {
        url = withUiHidden(() =>
          stage.toDataURL({
            x: minX * zoom + VIEW_PAD, y: minY * zoom + VIEW_PAD,
            width: (maxX - minX) * zoom, height: (maxY - minY) * zoom,
            pixelRatio: 1 / zoom, mimeType: 'image/png'
          })
        )
      } finally {
        hidden.forEach((n) => n.visible(true))
        stage.draw()
      }
    }

    if (!url) return false
    await window.api.copyImage(url)
    showToast(sel.length === 1 ? 'Object copied to clipboard' : `${sel.length} objects copied to clipboard`)
    return true
  }, [selectedIds, withUiHidden, zoom, showToast])

  /** Saves the SVG document to the library; returns the file name (null on failure). */
  const doSaveSvg = useCallback(async (): Promise<string | null> => {
    if (!imgW || !imgH) {
      console.warn('[editor] save skipped — background image not loaded yet')
      showToast('Image still loading — try again in a moment')
      return null
    }
    try {
      const svg = svgFromDoc(docRef.current, imgW, imgH, bgW, bgH)
      const file = await window.api.editorSaveSvg(captureId, svg)
      markDirty(false)
      showToast(`Saved: ${file}`)
      return file
    } catch (err) {
      console.warn(`[editor] save failed: ${String(err)}`)
      showToast('Saving failed')
      return null
    }
  }, [captureId, imgW, imgH, bgW, bgH, showToast, markDirty])

  // Save requested by the main process (close-with-unsaved-changes dialog).
  const saveFnRef = useRef(doSaveSvg)
  saveFnRef.current = doSaveSvg
  const saveListenerRef = useRef(false)
  useEffect(() => {
    if (saveListenerRef.current) return
    saveListenerRef.current = true
    window.api.onEditorRequestSave(() => {
      void saveFnRef.current().then((file) => window.api.editorSaveDone(Boolean(file)))
    })
  }, [])

  /** Exports a flattened PNG to the library; returns the file name (null on failure). */
  const doSavePng = useCallback(async (): Promise<string | null> => {
    setSelectedId(null)
    const url = exportDataURL()
    if (!url) return null
    const file = await window.api.editorSave(url)
    showToast(`Exported: ${file}`)
    return file
  }, [exportDataURL, showToast])

  // Dragging a save button out of the window saves first (same as a click)
  // and hands the resulting file to the OS drag, so it can be dropped into
  // Explorer, mail clients, chats etc.
  const dragOutFile = (e: React.DragEvent, save: () => Promise<string | null>): void => {
    e.preventDefault()
    void save().then((file) => {
      if (file) window.api.editorDragFile(file)
    })
  }

  const doSaveAs = useCallback(async (): Promise<void> => {
    if (!imgW || !imgH) return
    setSelectedId(null)
    const png = exportDataURL()
    const svg = svgFromDoc(docRef.current, imgW, imgH, bgW, bgH)
    if (png) {
      const p = await window.api.editorSaveAs({ png, svg })
      if (p) {
        markDirty(false)
        showToast(`Saved: ${p}`)
      }
    }
  }, [exportDataURL, imgW, imgH, bgW, bgH, showToast, markDirty])

  // ---------------------------------------------------------------- crop --

  const applyCrop = useCallback((): void => {
    if (!cropBox) return
    const rx = Math.max(0, Math.round(cropBox.x))
    const ry = Math.max(0, Math.round(cropBox.y))
    const rw = Math.min(imgW - rx, Math.round(cropBox.width))
    const rh = Math.min(imgH - ry, Math.round(cropBox.height))
    if (rw < 4 || rh < 4) return
    const stage = stageRef.current
    const layer = stage?.getLayers()[0]

    // Legacy bg bitmap: bake its cropped region into a new bitmap at (0,0).
    let bgPatch: Partial<Doc> = {}
    if (doc.bg && bgImg) {
      const canvas = document.createElement('canvas')
      canvas.width = rw
      canvas.height = rh
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(bgImg, bgX - rx, bgY - ry, bgW, bgH)
      bgPatch = { bg: canvas.toDataURL('image/png'), bgX: 0, bgY: 0, bgW: undefined, bgH: undefined }
    }

    const shapes = doc.shapes.flatMap((s): Shape[] => {
      const n = stage?.findOne(`#${s.id}`)
      // Shapes entirely outside the crop are removed.
      if (n && layer) {
        const r = n.getClientRect({ relativeTo: layer })
        if (r.x >= rx + rw || r.y >= ry + rh || r.x + r.width <= rx || r.y + r.height <= ry) {
          return []
        }
      }
      // Image layers: bake the crop into their bitmap so only the part inside
      // the crop survives (at the bitmap's native pixel density).
      if (s.type === 'image' && s.src) {
        const el = (n as Konva.Image | undefined)?.image() as HTMLImageElement | undefined
        const sx = s.x ?? 0
        const sy = s.y ?? 0
        const sw = s.width ?? 0
        const sh = s.height ?? 0
        const dx1 = Math.max(sx, rx)
        const dy1 = Math.max(sy, ry)
        const dx2 = Math.min(sx + sw, rx + rw)
        const dy2 = Math.min(sy + sh, ry + rh)
        const needsCut = dx1 > sx || dy1 > sy || dx2 < sx + sw || dy2 < sy + sh
        if (el?.naturalWidth && sw > 0 && sh > 0 && dx2 > dx1 && dy2 > dy1 && needsCut) {
          const scaleX = el.naturalWidth / sw
          const scaleY = el.naturalHeight / sh
          const c = document.createElement('canvas')
          c.width = Math.max(1, Math.round((dx2 - dx1) * scaleX))
          c.height = Math.max(1, Math.round((dy2 - dy1) * scaleY))
          const cctx = c.getContext('2d')
          if (cctx) {
            cctx.drawImage(
              el,
              (dx1 - sx) * scaleX, (dy1 - sy) * scaleY,
              (dx2 - dx1) * scaleX, (dy2 - dy1) * scaleY,
              0, 0, c.width, c.height
            )
            return [{
              ...s,
              x: dx1 - rx, y: dy1 - ry,
              width: dx2 - dx1, height: dy2 - dy1,
              src: c.toDataURL('image/png')
            }]
          }
        }
      }
      // Everything else just shifts into the new origin.
      return [{ ...s, x: (s.x ?? 0) - rx, y: (s.y ?? 0) - ry }]
    })

    commit({ ...doc, ...bgPatch, shapes })
    setCropBox(null)
    setTool('select')
    fittedRef.current = false
  }, [cropBox, bgImg, bgX, bgY, bgW, bgH, imgW, imgH, doc, commit])

  // ------------------------------------------------------- stage pointer --

  const pointerPos = (): { x: number; y: number } | null => {
    const stage = stageRef.current
    const p = stage?.getPointerPosition()
    if (!p) return null
    return { x: (p.x - VIEW_PAD) / zoom, y: (p.y - VIEW_PAD) / zoom }
  }

  // Walks up from the clicked Konva node to find which shape (if any) it belongs to.
  const shapeIdAt = (node: Konva.Node | null): string | null => {
    let n: Konva.Node | null | undefined = node
    while (n) {
      const id = typeof n.id === 'function' ? n.id() : ''
      if (id && docRef.current.shapes.some((s) => s.id === id)) return id
      n = n.getParent?.() ?? null
    }
    return null
  }

  // Hit-test for creation tools: image layers count as drawing surface (the
  // screenshot itself is one), so clicking them starts a new shape instead of
  // selecting. Selecting/moving images happens in the select tool.
  const drawableHitId = (node: Konva.Node | null): string | null => {
    const id = shapeIdAt(node)
    if (!id) return null
    const s = docRef.current.shapes.find((sh) => sh.id === id)
    return s?.type === 'image' ? null : id
  }

  // True when the click landed on a resize handle of the selection transformer.
  const isOnTransformer = (node: Konva.Node | null): boolean => {
    let n: Konva.Node | null | undefined = node
    while (n) {
      if (typeof n.getClassName === 'function' && n.getClassName() === 'Transformer') return true
      n = n.getParent?.() ?? null
    }
    return false
  }

  const openNumEdit = (s: Shape): void => {
    setSelectedId(null)
    setNumEditing({
      id: s.id,
      value: s.value ?? 0,
      x: s.x ?? 0,
      y: s.y ?? 0,
      fontSize: s.fontSize ?? 16,
      color: s.color
    })
  }

  const onStageMouseDown = (e: KonvaEventObject<MouseEvent>): void => {
    if (editing || numEditing) return
    // Let the transformer handle its own resize handles in any tool.
    if (isOnTransformer(e.target)) return
    const pos = pointerPos()
    if (!pos) return
    const stage = stageRef.current
    const clickedEmpty = e.target === stage || e.target.name() === 'bg-image'

    if (tool === 'select') {
      const onBg = e.target.name() === 'bg-image'
      // A selected bg layer is draggable (alone or as part of a group) —
      // let Konva move it instead of starting a marquee.
      if (onBg && selectedIdsRef.current.includes(BG_ID)) return
      if (clickedEmpty) {
        // Could be a click (select bg / clear) or a marquee drag — decided by
        // travel distance on mouseup.
        marqueeRef.current = {
          start: pos,
          moved: false,
          onBg,
          additive: e.evt.shiftKey || e.evt.ctrlKey || e.evt.metaKey
        }
      }
      return
    }
    setSelectedId(null)

    if (tool === 'crop') {
      dragStartRef.current = pos
      setCropBox({ x: pos.x, y: pos.y, width: 0, height: 0 })
      return
    }
    if (tool === 'ocr') {
      if (ocrBusy) return
      dragStartRef.current = pos
      setOcrBox({ x: pos.x, y: pos.y, width: 0, height: 0 })
      return
    }
    if (tool === 'text') {
      // Click an existing object to select/move/resize it (double-click on a
      // text opens its editor); empty space creates a new text.
      // Ctrl forces creation: skip the click-selects-existing-object path.
      if (!clickedEmpty && !e.evt.ctrlKey) {
        const hitId = drawableHitId(e.target)
        if (hitId) {
          setSelectedId(hitId)
          return
        }
      }
      // Keep the browser's default mousedown focus change from stealing focus
      // from the textarea we're about to mount (it would blur-commit empty
      // text and close the editor immediately).
      e.evt.preventDefault()
      setEditing({
        shape: {
          id: newId(), type: 'text', x: pos.x, y: pos.y,
          text: '', fontSize: stylePrefs.current.textFontSize ?? 20, color, strokeWidth
        },
        isNew: true
      })
      return
    }
    if (tool === 'bubble') {
      // Click an existing object to select/move it; empty space places a new
      // bubble and opens its text editor right away.
      // Ctrl forces creation: skip the click-selects-existing-object path.
      if (!clickedEmpty && !e.evt.ctrlKey) {
        const hitId = drawableHitId(e.target)
        if (hitId) {
          setSelectedId(hitId)
          return
        }
      }
      // Same focus guard as the text tool above.
      e.evt.preventDefault()
      setEditing({
        shape: {
          id: newId(), type: 'bubble', x: pos.x, y: pos.y,
          width: 180, height: 80, text: '',
          fontSize: bubbleFontSize === 'auto' ? 16 : bubbleFontSize,
          fontAuto: bubbleFontSize === 'auto', color, strokeWidth
        },
        isNew: true
      })
      return
    }
    if (tool === 'number') {
      // Click an existing object to select/move it (double-click renumbers);
      // empty space adds the next number in the sequence.
      // Ctrl forces creation: skip the click-selects-existing-object path.
      if (!clickedEmpty && !e.evt.ctrlKey) {
        const hitId = drawableHitId(e.target)
        if (hitId) {
          setSelectedId(hitId)
          return
        }
      }
      // New tags inherit the size of the most recently added number tag (which
      // reflects any resize done to it), so a resized size carries forward.
      const lastNum = [...doc.shapes].reverse().find((d) => d.type === 'number')
      // Every numbering format counts on its own: the grouped format keeps a
      // counter per group letter (older docs fall back to deriving from the
      // shapes), the others use per-format counters (the legacy doc.counter
      // doubles as the digit sequence).
      const value =
        numFormat === 'alnum'
          ? doc.groupCounters?.[numGroup] ??
            1 + doc.shapes.reduce(
              (m, sh) =>
                sh.type === 'number' && (sh.numFormat ?? 'digit') === 'alnum' &&
                (sh.numGroup ?? 'A') === numGroup
                  ? Math.max(m, sh.value ?? 0)
                  : m,
              0
            )
          : doc.counters?.[numFormat] ?? (numFormat === 'digit' ? doc.counter : 1)
      commit({
        ...doc,
        shapes: [...doc.shapes, {
          id: newId(), type: 'number', x: pos.x, y: pos.y,
          value, fontSize: lastNum?.fontSize ?? 16,
          numStyle, numFormat,
          ...(numFormat === 'alnum' ? { numGroup } : {}),
          rotation: 0, color, strokeWidth
        }],
        counter: numFormat === 'digit' ? value + 1 : doc.counter,
        counters:
          numFormat === 'alnum'
            ? doc.counters
            : { ...doc.counters, [numFormat]: value + 1 },
        groupCounters:
          numFormat === 'alnum'
            ? { ...doc.groupCounters, [numGroup]: value + 1 }
            : doc.groupCounters
      })
      return
    }
    if (tool === 'emoji') {
      // Click an existing object to select/move/resize it; empty space stamps
      // a new emoji.
      // Ctrl forces creation: skip the click-selects-existing-object path.
      if (!clickedEmpty && !e.evt.ctrlKey) {
        const hitId = drawableHitId(e.target)
        if (hitId) {
          setSelectedId(hitId)
          return
        }
      }
      commit({
        ...doc,
        shapes: [...doc.shapes, {
          id: newId(), type: 'emoji', x: pos.x, y: pos.y,
          text: emoji, fontSize: stylePrefs.current.emojiFontSize ?? 40, color, strokeWidth
        }]
      })
      return
    }

    // Drawing tools: clicking an existing object selects it (move/resize like
    // select mode) instead of drawing a new one; empty space starts a new shape.
    if (!clickedEmpty) {
      const hitId = drawableHitId(e.target)
      if (hitId) {
        setSelectedId(hitId)
        return
      }
    }

    dragStartRef.current = pos
    if (tool === 'rect' || tool === 'ellipse' || tool === 'redact' || tool === 'blur') {
      setDraft({
        id: newId(), type: tool, x: pos.x, y: pos.y, width: 0, height: 0, color, strokeWidth,
        ...(tool === 'blur' ? { blurRadius } : {}),
        ...(tool === 'rect' ? { cornerRadius: stylePrefs.current.cornerRadius ?? 2 } : {})
      })
    } else if (tool === 'arrow' || tool === 'line') {
      setDraft({
        id: newId(), type: tool, points: [pos.x, pos.y, pos.x, pos.y], color, strokeWidth,
        ...(tool === 'arrow' ? { arrowStyle } : {})
      })
    } else if (tool === 'pen') {
      setDraft({ id: newId(), type: 'pen', points: [pos.x, pos.y], color, strokeWidth })
    }
  }

  const onStageMouseMove = (): void => {
    const pos = pointerPos()
    const start = dragStartRef.current
    if (!pos) return

    // Marquee moves are handled window-level so the gesture survives leaving
    // the stage (see the effect below onStageMouseUp).
    if (marqueeRef.current && tool === 'select') return

    if (tool === 'crop' && start && cropBox) {
      setCropBox({
        x: Math.min(start.x, pos.x),
        y: Math.min(start.y, pos.y),
        width: Math.abs(pos.x - start.x),
        height: Math.abs(pos.y - start.y)
      })
      return
    }
    if (tool === 'ocr' && start && ocrBox) {
      setOcrBox({
        x: Math.min(start.x, pos.x),
        y: Math.min(start.y, pos.y),
        width: Math.abs(pos.x - start.x),
        height: Math.abs(pos.y - start.y)
      })
      return
    }
    if (!draft || !start) return
    if (draft.type === 'rect' || draft.type === 'ellipse' || draft.type === 'redact' || draft.type === 'blur') {
      setDraft({
        ...draft,
        x: Math.min(start.x, pos.x),
        y: Math.min(start.y, pos.y),
        width: Math.abs(pos.x - start.x),
        height: Math.abs(pos.y - start.y)
      })
    } else if (draft.type === 'arrow' || draft.type === 'line') {
      setDraft({ ...draft, points: [start.x, start.y, pos.x, pos.y] })
    } else if (draft.type === 'pen') {
      setDraft({ ...draft, points: [...(draft.points ?? []), pos.x, pos.y] })
    }
  }

  const runOcr = useCallback(
    async (box: Box): Promise<void> => {
      const stage = stageRef.current
      if (!stage) return
      const rx = Math.max(0, Math.round(box.x))
      const ry = Math.max(0, Math.round(box.y))
      const rw = Math.min(imgW - rx, Math.round(box.width))
      const rh = Math.min(imgH - ry, Math.round(box.height))
      if (rw < 8 || rh < 8) {
        setOcrBox(null)
        return
      }
      // Rasterize the rendered stage region (works for layered documents
      // without a bg bitmap, and includes resized/moved image layers as seen).
      const url = withUiHidden(() =>
        stage.toDataURL({
          x: rx * zoom + VIEW_PAD, y: ry * zoom + VIEW_PAD,
          width: rw * zoom, height: rh * zoom,
          pixelRatio: 1 / zoom, mimeType: 'image/png'
        })
      )
      if (!url) return
      setOcrBusy(true)
      showToast('Extracting text…')
      try {
        const res = await window.api.ocrImage(url)
        if (res.ok) {
          setOcrResult({ text: res.text ?? '', box })
        } else {
          showToast(res.error ?? 'Text extraction failed')
        }
      } finally {
        setOcrBusy(false)
        setOcrBox(null)
      }
    },
    [withUiHidden, zoom, imgW, imgH, showToast]
  )

  const onStageMouseUp = (): void => {
    dragStartRef.current = null
    // An active marquee is resolved by the window-level mouseup handler.
    if (marqueeRef.current && tool === 'select') return
    if (tool === 'ocr' && ocrBox && !ocrBusy) {
      void runOcr(ocrBox)
      return
    }
    if (!draft) return
    const tooSmall =
      (draft.width !== undefined && draft.width < 3 && draft.height !== undefined && draft.height < 3) ||
      (draft.points !== undefined && draft.points.length === 4 &&
        Math.abs(draft.points[0] - draft.points[2]) < 3 &&
        Math.abs(draft.points[1] - draft.points[3]) < 3)
    if (!tooSmall) {
      commit({ ...doc, shapes: [...doc.shapes, draft] })
      // Keep the current tool active so multiple shapes can be drawn in a row.
      setSelectedId(draft.id)
    }
    setDraft(null)
  }

  // Marquee tracking lives on the window so the rubber band keeps working
  // when the cursor leaves the stage — and can even start outside it (see
  // the canvas-wrap mousedown handler below).
  useEffect(() => {
    const toDoc = (cx: number, cy: number): { x: number; y: number } | null => {
      const el = stageRef.current?.container()
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: (cx - r.left - VIEW_PAD) / zoom, y: (cy - r.top - VIEW_PAD) / zoom }
    }
    const onMove = (e: MouseEvent): void => {
      const mq = marqueeRef.current
      if (!mq) return
      const pos = toDoc(e.clientX, e.clientY)
      if (!pos) return
      if (!mq.moved && Math.hypot(pos.x - mq.start.x, pos.y - mq.start.y) > 3 / zoom) {
        mq.moved = true
      }
      if (mq.moved) {
        const box = {
          x: Math.min(mq.start.x, pos.x),
          y: Math.min(mq.start.y, pos.y),
          width: Math.abs(pos.x - mq.start.x),
          height: Math.abs(pos.y - mq.start.y)
        }
        mq.box = box
        setSelBox(box)
      }
    }
    const onUp = (): void => {
      const mq = marqueeRef.current
      if (!mq) return
      marqueeRef.current = null
      const box = mq.box
      setSelBox(null)
      if (mq.moved && box) {
        // Select every shape whose rendered bounds intersect the box. The bg
        // layer joins only when the box fully contains it — mere overlap
        // would grab the screenshot on almost every marquee.
        const stage = stageRef.current
        const layer = stage?.getLayers()[0]
        const hits =
          stage && layer
            ? docRef.current.shapes
                .filter((s) => {
                  const n = stage.findOne(`#${s.id}`)
                  if (!n) return false
                  const r = n.getClientRect({ relativeTo: layer })
                  return (
                    r.x < box.x + box.width && r.x + r.width > box.x &&
                    r.y < box.y + box.height && r.y + r.height > box.y
                  )
                })
                .map((s) => s.id)
            : []
        const bgContained =
          bgX >= box.x && bgY >= box.y &&
          bgX + bgW <= box.x + box.width && bgY + bgH <= box.y + box.height
        const all = bgContained ? [BG_ID, ...hits] : hits
        setSelectedIds((prev) => (mq.additive ? [...new Set([...prev, ...all])] : all))
      } else if (!mq.moved) {
        // Plain click: on the bg layer selects it (Ctrl/Shift toggles it in
        // the selection), on empty space clears (additive click keeps).
        if (mq.onBg) {
          setSelectedIds((prev) =>
            mq.additive
              ? prev.includes(BG_ID) ? prev.filter((i) => i !== BG_ID) : [...prev, BG_ID]
              : [BG_ID]
          )
        } else if (!mq.additive) setSelectedIds([])
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [zoom, bgX, bgY, bgW, bgH])

  // Lets a marquee start in the dark workspace around the stage.
  const onWrapMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (tool !== 'select' || editing || numEditing) return
    const t = e.target as HTMLElement
    // The stage arms its own marquee; text editors keep their clicks.
    if (['CANVAS', 'TEXTAREA', 'INPUT'].includes(t.tagName)) return
    const wrap = wrapRef.current
    const el = stageRef.current?.container()
    if (!wrap || !el) return
    const wr = wrap.getBoundingClientRect()
    // Ignore presses on the scrollbars.
    if (e.clientX - wr.left > wrap.clientWidth || e.clientY - wr.top > wrap.clientHeight) return
    const sr = el.getBoundingClientRect()
    e.preventDefault()
    marqueeRef.current = {
      start: {
        x: (e.clientX - sr.left - VIEW_PAD) / zoom,
        y: (e.clientY - sr.top - VIEW_PAD) / zoom
      },
      moved: false,
      onBg: false,
      additive: e.shiftKey || e.ctrlKey || e.metaKey
    }
  }

  // ------------------------------------------------------ shape mutation --

  const updateShape = useCallback((id: string, patch: Partial<Shape>): void => {
    if (id === BG_ID) return // background layer has no shape properties
    const d = docRef.current
    commit({ ...d, shapes: d.shapes.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  }, [commit])

  /** Moves an object within the layer order. Shapes and the bg layer form ONE
   *  combined order (the bg occupies slot bgZ), so 'front'/'back' mean the
   *  top/bottom of everything and single steps traverse the bg slot too. */
  const reorderShape = useCallback((id: string, dir: 'front' | 'forward' | 'backward' | 'back'): void => {
    const d = docRef.current
    const hasBg = Boolean(d.bg)
    const bgSlot = Math.min(d.bgZ ?? 0, d.shapes.length)
    const ids = d.shapes.map((s) => s.id)
    if (hasBg) ids.splice(bgSlot, 0, BG_ID)
    const idx = ids.indexOf(id)
    if (idx === -1) return
    ids.splice(idx, 1)
    const to =
      dir === 'front' ? ids.length
      : dir === 'back' ? 0
      : dir === 'forward' ? Math.min(ids.length, idx + 1)
      : Math.max(0, idx - 1)
    if (to === idx) return
    ids.splice(to, 0, id)
    const byId = new Map(d.shapes.map((s) => [s.id, s]))
    const shapes = ids
      .filter((i) => i !== BG_ID)
      .map((i) => byId.get(i))
      .filter((s): s is Shape => Boolean(s))
    commit({ ...d, shapes, ...(hasBg ? { bgZ: ids.indexOf(BG_ID) } : {}) })
  }, [commit])

  const deleteSelected = useCallback((): void => {
    // The background layer can be moved but not deleted.
    const ids = new Set(selectedIds.filter((i) => i !== BG_ID))
    if (!ids.size) return
    const d = docRef.current
    commit({ ...d, shapes: d.shapes.filter((s) => !ids.has(s.id)) })
    setSelectedIds([])
  }, [selectedIds, commit])

  /** Applies a patch to several shapes in one history step (bg layer skipped). */
  const updateShapes = useCallback((ids: string[], patch: Partial<Shape>): void => {
    const set = new Set(ids.filter((i) => i !== BG_ID))
    if (!set.size) return
    const d = docRef.current
    commit({ ...d, shapes: d.shapes.map((s) => (set.has(s.id) ? { ...s, ...patch } : s)) })
  }, [commit])

  const finishTextEdit = useCallback((input: string | TextRun[]): void => {
    if (!editing) return
    const runs = trimRunsEnd(typeof input === 'string' ? [{ text: input }] : input)
    const trimmed = runsToText(runs)
    const patch: Partial<Shape> = { text: trimmed }
    if (editing.shape.type === 'bubble') {
      patch.runs = runsHaveStyle(runs) ? runs : undefined
      // Text that does not fit grows the bubble downwards.
      const sh = { ...editing.shape, ...patch }
      patch.height = bubbleFitHeight(bubbleLayout(sh), sh.height ?? 0)
    } else if (editing.shape.type === 'text') {
      // Always explicit: a text box without runs is the legacy all-bold look.
      patch.runs = runs
    }
    const d = docRef.current
    if (editing.isNew) {
      if (trimmed) {
        commit({ ...d, shapes: [...d.shapes, { ...editing.shape, ...patch }] })
      }
    } else if (trimmed) {
      commit({ ...d, shapes: d.shapes.map((s) => (s.id === editing.shape.id ? { ...s, ...patch } : s)) })
    } else {
      commit({ ...d, shapes: d.shapes.filter((s) => s.id !== editing.shape.id) })
    }
    setEditing(null)
  }, [editing, commit])

  // Focus the rich editor and select its text when editing starts (a
  // contenteditable div has no autoFocus).
  useEffect(() => {
    const el = richRef.current
    if (!el || !editing) return
    el.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    // A new text box starts bold (its default look): prime the typing style.
    if (editing.shape.type === 'text' && editing.isNew && !editing.shape.text) {
      document.execCommand('bold')
    }
  }, [editing])

  const finishNumEdit = useCallback(
    (raw: string): void => {
      if (!numEditing) return
      const d = docRef.current
      const sh = d.shapes.find((s) => s.id === numEditing.id)
      const fmt = (sh?.numFormat ?? 'digit') as NumFormat
      let parsed = parseNumberValue(raw, fmt)
      // A bare group letter ("A", "B") picks the next number after what
      // actually exists in that group: with A1, A2 present, "A" becomes A3
      // (deliberately canvas-derived, not counter-based — deleted tags free
      // their numbers again here).
      if (!parsed && fmt === 'alnum' && /^[A-Za-z]+$/.test(raw.trim())) {
        const group = raw.trim().toUpperCase()
        parsed = {
          value:
            1 + d.shapes.reduce(
              (m, s2) =>
                s2.id !== numEditing.id &&
                s2.type === 'number' && (s2.numFormat ?? 'digit') === 'alnum' &&
                (s2.numGroup ?? 'A') === group
                  ? Math.max(m, s2.value ?? 0)
                  : m,
              0
            ),
          group
        }
      }
      if (parsed) {
        // Renumber the edited marker and continue its format's own sequence
        // from here — e.g. after typing "B1" the next grouped tag is B2.
        const group = parsed.group ?? sh?.numGroup ?? 'A'
        commit({
          ...d,
          shapes: d.shapes.map((s) =>
            s.id === numEditing.id
              ? { ...s, value: parsed.value, ...(fmt === 'alnum' ? { numGroup: group } : {}) }
              : s
          ),
          counter: fmt === 'digit' ? parsed.value + 1 : d.counter,
          counters:
            fmt === 'alnum' ? d.counters : { ...d.counters, [fmt]: parsed.value + 1 },
          groupCounters:
            fmt === 'alnum'
              ? { ...d.groupCounters, [group]: parsed.value + 1 }
              : d.groupCounters
        })
        if (fmt === 'alnum') {
          // The edited group becomes the active one for the next tags.
          setNumGroup(group)
          saveStylePref({ numGroup: group })
        }
      }
      setNumEditing(null)
    },
    [numEditing, commit, saveStylePref]
  )

  // ---------------------------------------------------------- transformer --

  useEffect(() => {
    const stage = stageRef.current
    const tr = trRef.current
    if (!tr) return
    if (selectedIds.length && (tool === 'select' || EDIT_TOOLS.has(tool)) && !editing && !numEditing) {
      // Bubbles attach through their box rect so the frame hugs the box and
      // leaves the tail (and its handle) outside.
      const nodes = selectedIds
        .map((id) => stage?.findOne(`#${id}-box`) ?? stage?.findOne(`#${id}`))
        .filter((n): n is Konva.Node => Boolean(n))
      if (nodes.length) {
        tr.nodes(nodes)
        return
      }
    }
    tr.nodes([])
  }, [selectedIds, tool, doc, editing, numEditing])

  const multiSelected = selectedIds.length > 1

  // Per-object outlines inside a multi-selection, so the members are visible
  // beyond the transformer's union frame. Measured from the rendered nodes;
  // hidden while a drag/transform is in progress (the frame tracks those).
  const [selOutlines, setSelOutlines] = useState<
    { id: string; x: number; y: number; width: number; height: number }[]
  >([])
  useEffect(() => {
    const stage = stageRef.current
    const layer = stage?.getLayers()[0]
    if (
      !stage || !layer || selectedIds.length <= 1 ||
      !(tool === 'select' || EDIT_TOOLS.has(tool)) || editing || numEditing
    ) {
      setSelOutlines((p) => (p.length ? [] : p))
      return
    }
    setSelOutlines(
      selectedIds
        .map((id) => {
          const n = stage.findOne(`#${id}`)
          if (!n) return null
          const r = n.getClientRect({ relativeTo: layer })
          return { id, x: r.x, y: r.y, width: r.width, height: r.height }
        })
        .filter((o): o is { id: string; x: number; y: number; width: number; height: number } =>
          Boolean(o)
        )
    )
  }, [selectedIds, doc, zoom, tool, editing, numEditing])

  const setOutlinesVisible = (v: boolean): void => {
    stageRef.current?.find('.sel-outline').forEach((n) => n.visible(v))
  }
  const selectedShape = doc.shapes.find((s) => s.id === selectedId) ?? null
  const bgSelected = selectedId === BG_ID
  const resizable =
    multiSelected ||
    bgSelected ||
    (selectedShape &&
      ['rect', 'ellipse', 'redact', 'blur', 'bubble', 'text', 'emoji', 'number', 'image'].includes(selectedShape.type))
  const cornersOnly =
    multiSelected ||
    bgSelected ||
    (selectedShape && ['text', 'emoji', 'number', 'image'].includes(selectedShape.type))
  const rotatable =
    !multiSelected &&
    (selectedShape?.type === 'text' ||
      (selectedShape?.type === 'number' && (selectedShape.numStyle ?? 'circle') === 'pin'))

  // ------------------------------------------------------------ keyboard --

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes(target.tagName)) return
      if (editing) return

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault(); undo(); return
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault(); redo(); return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault(); void doSaveSvg(); return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        // Select everything: all shapes plus the base image layer.
        e.preventDefault()
        setTool('select')
        setSelectedIds([BG_ID, ...docRef.current.shapes.map((s) => s.id)])
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        // With a selection, copy just that object; otherwise the whole canvas.
        e.preventDefault()
        void copySelectedObject().then((ok) => { if (!ok) void doCopy() })
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelected(); return
      }
      if (e.key === 'Escape') {
        if (ocrResult) setOcrResult(null)
        else if (cropBox) setCropBox(null)
        else if (ocrBox) setOcrBox(null)
        else setSelectedId(null)
        return
      }
      if (e.key === 'Enter' && cropBox) {
        applyCrop(); return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = TOOL_KEYS[e.key.toLowerCase()]
        if (t) {
          setTool(t)
          setSelectedIds([])
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, cropBox, ocrBox, ocrResult, undo, redo, doSaveSvg, doCopy, copySelectedObject, deleteSelected, applyCrop])

  // ------------------------------------------------------------- paste --

  // Ctrl+V pastes clipboard content into the document: a bitmap becomes a
  // movable/resizable image overlay, plain text becomes a text annotation.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const target = e.target as HTMLElement
      // Let text fields (annotation editors, number input) handle their own paste.
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes(target?.tagName)) return
      if (editing || numEditing) return
      if (!imgW || !imgH) return

      const items = Array.from(e.clipboardData?.items ?? [])
      const imgItem = items.find((it) => it.type.startsWith('image/'))
      if (imgItem) {
        e.preventDefault()
        const file = imgItem.getAsFile()
        if (!file) return
        const reader = new FileReader()
        reader.onload = (): void => {
          const src = String(reader.result)
          const el = new window.Image()
          el.onload = (): void => {
            // Paste at original size; only shrink when it would not fit the
            // canvas at all (never enlarge).
            const scale = Math.min(1, imgW / el.width, imgH / el.height)
            const w = Math.max(8, el.width * scale)
            const h = Math.max(8, el.height * scale)
            const id = newId()
            const d = docRef.current
            commit({
              ...d,
              shapes: [...d.shapes, {
                id, type: 'image', x: (imgW - w) / 2, y: (imgH - h) / 2,
                width: w, height: h, src, color, strokeWidth
              }]
            })
            setTool('select')
            setSelectedId(id)
          }
          el.src = src
        }
        reader.readAsDataURL(file)
        return
      }

      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text.trim()) {
        e.preventDefault()
        const id = newId()
        const d = docRef.current
        commit({
          ...d,
          shapes: [...d.shapes, {
            id, type: 'text', x: imgW * 0.3, y: imgH * 0.45,
            text: text.trim(), fontSize: stylePrefs.current.textFontSize ?? 20, color, strokeWidth
          }]
        })
        setTool('select')
        setSelectedId(id)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [editing, numEditing, imgW, imgH, color, strokeWidth, commit])

  // --------------------------------------------- canvas auto-grow/shrink --

  // The canvas is always the union of the background bitmap and all shapes:
  // moving a shape beyond an edge grows it, moving it back (or deleting it)
  // shrinks it again; the area outside the bitmap stays transparent. Shapes
  // are measured through their rendered Konva nodes, so text width, arrow-
  // heads, pins etc. are exact. When the union's top-left moves, everything
  // (bitmap and shapes) is shifted so the canvas origin stays at (0,0) — a
  // plain setDoc, not a commit, so it doesn't pollute undo history: every
  // history snapshot is self-consistent either way.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const hasBg = Boolean(doc.bg)
    // After open/crop, wait for the new bitmap to load — measuring against
    // the stale one would shift everything based on wrong bounds. Layered
    // documents have no bg bitmap; their bounds come from the shapes alone.
    if (hasBg && (!bgImg || !bgW || !bgH || bgImg.src !== doc.bg)) return
    const layer = stage.getLayers()[0]
    if (!layer) return
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    if (hasBg) {
      minX = bgX
      minY = bgY
      maxX = bgX + bgW
      maxY = bgY + bgH
    }
    for (const s of doc.shapes) {
      const node = stage.findOne(`#${s.id}`)
      if (!node) continue
      const r = node.getClientRect({ relativeTo: layer })
      minX = Math.min(minX, r.x)
      minY = Math.min(minY, r.y)
      maxX = Math.max(maxX, r.x + r.width)
      maxY = Math.max(maxY, r.y + r.height)
    }
    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return
    // Re-anchor the union's top-left at (0,0). Half-pixel tolerance so stroke
    // antialiasing can't cause an endless shift loop.
    if (Math.abs(minX) > 0.5 || Math.abs(minY) > 0.5) {
      const dx = -Math.round(minX)
      const dy = -Math.round(minY)
      setDoc({
        ...doc,
        ...(hasBg ? { bgX: bgX + dx, bgY: bgY + dy } : {}),
        shapes: doc.shapes.map((s) => ({ ...s, x: (s.x ?? 0) + dx, y: (s.y ?? 0) + dy }))
      })
      return // the effect reruns on the shifted doc and sets the size then
    }
    const w = Math.max(1, Math.ceil(maxX - 0.5))
    const h = Math.max(1, Math.ceil(maxY - 0.5))
    setCanvasDims((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }))
  }, [doc, bgImg, bgW, bgH, bgX, bgY, imgReadyTick])

  // Ctrl+wheel zoom (non-passive so we can preventDefault)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => Math.min(4, Math.max(0.1, z * (e.deltaY > 0 ? 0.9 : 1.1))))
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => wrap.removeEventListener('wheel', onWheel)
  }, [])

  // ------------------------------------------------------------- shapes --

  const canEditShapes = (tool === 'select' || EDIT_TOOLS.has(tool)) && !editing && !numEditing
  // Konva node position → stored shape x/y (ellipses render center-anchored).
  const nodePosToShape = (sh: Shape, x: number, y: number): { x: number; y: number } =>
    sh.type === 'ellipse'
      ? { x: x - (sh.width ?? 0) / 2, y: y - (sh.height ?? 0) / 2 }
      : { x, y }
  // Selecting an object activates its tool, so its options are in the toolbar.
  const activateToolFor = (s: Shape | undefined): void => {
    if (s && s.type !== 'image') setTool(s.type as Tool)
  }
  const clickSelect = (s: Shape, evt: MouseEvent | TouchEvent): void => {
    if (!canEditShapes) return
    // In creation tools Ctrl+click creates a new object (handled by the stage
    // mousedown), so it must not toggle the selection here.
    if (tool !== 'select' && 'ctrlKey' in evt && evt.ctrlKey) return
    const additive = 'shiftKey' in evt && (evt.shiftKey || evt.ctrlKey || evt.metaKey)
    if (!additive) activateToolFor(s)
    setSelectedIds((prev) => {
      if (!additive) return prev.length === 1 && prev[0] === s.id ? prev : [s.id]
      // Shift/Ctrl-click toggles membership (bg layer may be part of a group).
      return prev.includes(s.id) ? prev.filter((i) => i !== s.id) : [...prev, s.id]
    })
  }
  // ---- group drag: shared by shapes and the bg layer -----------------------
  const groupDragStart = (id: string, e: KonvaEventObject<DragEvent>): void => {
    // Ctrl+drag in a creation tool draws a new object — don't drag the
    // existing one underneath.
    if (tool !== 'select' && (e.evt as MouseEvent | undefined)?.ctrlKey) {
      e.target.stopDrag()
      return
    }
    const sel = selectedIdsRef.current
    if (!sel.includes(id)) {
      // Dragging an unselected object selects it alone (and its tool).
      setSelectedIds([id])
      activateToolFor(docRef.current.shapes.find((sh) => sh.id === id))
      return
    }
    if (sel.length > 1) {
      const stage = stageRef.current
      const others = sel
        .filter((i) => i !== id)
        .map((i) => {
          const node = stage?.findOne(`#${i}`)
          return node ? { id: i, node, x0: node.x(), y0: node.y() } : null
        })
        .filter((o): o is { id: string; node: Konva.Node; x0: number; y0: number } => Boolean(o))
      dragGroupRef.current = {
        draggedId: id,
        origin: { x: e.target.x(), y: e.target.y() },
        others
      }
      setOutlinesVisible(false)
    }
  }
  const groupDragMove = (id: string, e: KonvaEventObject<DragEvent>): void => {
    const g = dragGroupRef.current
    if (!g || g.draggedId !== id) return
    const dx = e.target.x() - g.origin.x
    const dy = e.target.y() - g.origin.y
    g.others.forEach((o) => o.node.position({ x: o.x0 + dx, y: o.y0 + dy }))
  }
  /** Commits a finished group drag in one history step (bg layer included).
   *  Returns false when this drag was not a group drag. */
  const groupDragEnd = (id: string, e: KonvaEventObject<DragEvent>): boolean => {
    const g = dragGroupRef.current
    if (!g || g.draggedId !== id) return false
    dragGroupRef.current = null
    setOutlinesVisible(true)
    const pos = new Map<string, { x: number; y: number }>([
      [id, { x: e.target.x(), y: e.target.y() }],
      ...g.others.map((o): [string, { x: number; y: number }] => [o.id, { x: o.node.x(), y: o.node.y() }])
    ])
    const d = docRef.current
    const bgPos = pos.get(BG_ID)
    commit({
      ...d,
      ...(bgPos ? { bgX: bgPos.x, bgY: bgPos.y } : {}),
      shapes: d.shapes.map((sh) => {
        const p = pos.get(sh.id)
        return p ? { ...sh, ...nodePosToShape(sh, p.x, p.y) } : sh
      })
    })
    return true
  }

  const shapeEvents = (s: Shape): Record<string, unknown> => {
    // In creation tools image layers behave as canvas: clicks draw on them
    // instead of selecting/moving them (that's the select tool's job).
    const imageAsCanvas = s.type === 'image' && tool !== 'select'
    return {
    id: s.id,
    draggable: canEditShapes && !imageAsCanvas,
    onClick: (e: KonvaEventObject<MouseEvent>) => !imageAsCanvas && clickSelect(s, e.evt),
    onTap: (e: KonvaEventObject<TouchEvent>) => !imageAsCanvas && clickSelect(s, e.evt),
    onDragStart: (e: KonvaEventObject<DragEvent>) => groupDragStart(s.id, e),
    onDragMove: (e: KonvaEventObject<DragEvent>) => groupDragMove(s.id, e),
    onDragEnd: (e: KonvaEventObject<DragEvent>) => {
      if (!groupDragEnd(s.id, e)) {
        updateShape(s.id, nodePosToShape(s, e.target.x(), e.target.y()))
      }
    }
    }
  }

  // ghost = a non-interactive copy rendered inside a blur region (no node id,
  // so Konva ids stay unique; events are blocked by the group's listening=false).
  const renderShape = (s: Shape, isDraft = false, ghost = false): React.JSX.Element | null => {
    const common = ghost ? {} : isDraft ? { id: s.id } : shapeEvents(s)
    switch (s.type) {
      case 'rect': {
        const w = s.width ?? 0
        const h = s.height ?? 0
        const maxR = Math.max(0, Math.min(w, h) / 2)
        const liveR = !ghost && radDrag?.id === s.id ? radDrag.r : null
        const r = Math.max(0, Math.min(maxR, liveR ?? s.cornerRadius ?? 2))
        const showRadHandle =
          !ghost && !isDraft && selectedId === s.id && canEditShapes && w > 12 && h > 12
        return (
          <Group key={s.id} {...common} x={s.x} y={s.y}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const nd = e.target
              updateShape(s.id, {
                x: nd.x(), y: nd.y(),
                width: Math.max(4, w * nd.scaleX()),
                height: Math.max(4, h * nd.scaleY())
              })
              nd.scale({ x: 1, y: 1 })
            }}
          >
            <Rect width={w} height={h}
              stroke={s.color} strokeWidth={s.strokeWidth} cornerRadius={r}
            />
            {showRadHandle && (
              // Rounding handle on the top edge: drag right to round the
              // corners, drag fully left for sharp corners.
              <Circle name="ui-handle" x={r} y={0} radius={5 / zoom}
                fill="#fbbf24" stroke="#b45309" strokeWidth={1.5 / zoom}
                draggable
                onDragMove={(e: KonvaEventObject<DragEvent>) => {
                  e.cancelBubble = true
                  const nr = Math.max(0, Math.min(maxR, e.target.x()))
                  e.target.position({ x: nr, y: 0 })
                  setRadDrag({ id: s.id, r: nr })
                }}
                onDragEnd={(e: KonvaEventObject<DragEvent>) => {
                  e.cancelBubble = true
                  setRadDrag(null)
                  const nr = Math.round(Math.max(0, Math.min(maxR, e.target.x())))
                  updateShape(s.id, { cornerRadius: nr })
                  saveStylePref({ cornerRadius: nr })
                }}
              />
            )}
          </Group>
        )
      }
      case 'redact':
        return (
          <Rect key={s.id} {...common} x={s.x} y={s.y} width={s.width} height={s.height}
            fill={s.color}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const n = e.target
              updateShape(s.id, {
                x: n.x(), y: n.y(),
                width: Math.max(4, (s.width ?? 0) * n.scaleX()),
                height: Math.max(4, (s.height ?? 0) * n.scaleY())
              })
              n.scale({ x: 1, y: 1 })
            }}
          />
        )
      case 'blur': {
        // Blur everything below this shape in the layer order: the background
        // plus ghost copies of the earlier shapes. Other blur regions are
        // skipped — their area is blurred by this region anyway.
        const idx = doc.shapes.findIndex((d) => d.id === s.id)
        const belowAll = idx === -1 ? doc.shapes : doc.shapes.slice(0, idx)
        // The bg layer is part of the blurred content only when it sits below
        // this region; the ghosts around it keep the document's layer order.
        const cut = Math.min(bgZ, belowAll.length)
        const bgBelow = Boolean(bgImg) && (idx === -1 || bgZ <= idx)
        const under = belowAll.slice(0, cut).filter((d) => d.type !== 'blur')
        const over = belowAll.slice(cut).filter((d) => d.type !== 'blur')
        // Pasted-image data URLs can be huge — key them by length, not content.
        const contentKey =
          (bgBelow ? `bg${cut}|` : '|') +
          JSON.stringify(belowAll, (k, v) => (k === 'src' ? (v as string).length : v))
        return (
          <BlurGroup key={s.id} s={s} common={common} isDraft={isDraft} zoom={zoom}
            contentKey={contentKey}
            onResize={(patch) => updateShape(s.id, patch)}
          >
            {under.map((d) => renderShape(d, false, true))}
            {bgBelow && <KImage image={bgImg ?? undefined} x={bgX} y={bgY} width={bgW} height={bgH} />}
            {over.map((d) => renderShape(d, false, true))}
          </BlurGroup>
        )
      }
      case 'bubble': {
        const live = !ghost && boxLive?.id === s.id ? boxLive : null
        const sw = s.width ?? 0
        const sh = s.height ?? 0
        const w = live?.w ?? sw
        const h = live?.h ?? sh
        // While resizing, the group stays put and the drawing is offset to
        // the live box; the transformer tracks the box rect, not the group.
        const ox = live ? live.x - (s.x ?? 0) : 0
        const oy = live ? live.y - (s.y ?? 0) : 0
        // Tail tip in the group's coordinates. It stays put on the canvas
        // while the box is resized, so in the live (offset) drawing it is
        // shifted back by the offset.
        const def = bubbleTailDefault(sw, sh)
        const tail0 = { x: s.tailX ?? def.x, y: s.tailY ?? def.y }
        const tailLive = !ghost && tailDrag?.id === s.id ? tailDrag : null
        const tx = tailLive?.x ?? tail0.x - ox
        const ty = tailLive?.y ?? tail0.y - oy
        const showHandle = !ghost && !isDraft && !live && selectedId === s.id && canEditShapes
        const layout = layoutBubbleText(bubbleRuns(s), w, h, s.fontAuto ? 'auto' : (s.fontSize ?? 16))
        const fs = layout.fontSize
        return (
          <Group key={s.id} {...common} x={s.x} y={s.y}
            onDblClick={() => setEditing({ shape: s, isNew: false })}
          >
            <Path x={ox} y={oy} data={bubblePath(w, h, tx, ty)} fill="rgba(255,255,255,0.92)"
              stroke={s.color} strokeWidth={s.strokeWidth} lineJoin="round"
              shadowColor="rgba(0,0,0,0.25)" shadowBlur={4} shadowOffsetY={1}
            />
            {layout.lines.flatMap((line, i) =>
              line.map((seg, j) => (
                <Text key={`${i}-${j}`}
                  x={ox + BUBBLE_PAD + seg.x} y={oy + BUBBLE_PAD + i * fs}
                  text={seg.text} fontSize={fs} fontFamily={BUBBLE_FONT}
                  fontStyle={
                    seg.bold && seg.italic ? 'italic bold' : seg.bold ? 'bold' : seg.italic ? 'italic' : 'normal'
                  }
                  textDecoration={seg.underline ? 'underline' : ''}
                  fill="#111827" listening={false}
                />
              ))
            )}
            {!ghost && !isDraft && (
              // Invisible box the transformer resizes; the bubble follows via
              // boxLive and the rect is reset once the size is committed.
              <Rect id={`${s.id}-box`} name="bubble-box" x={0} y={0} width={sw} height={sh}
                listening={false}
                onTransform={(e: KonvaEventObject<Event>) => {
                  const nd = e.target
                  setBoxLive({
                    id: s.id,
                    x: (s.x ?? 0) + nd.x(), y: (s.y ?? 0) + nd.y(),
                    w: Math.max(40, sw * nd.scaleX()), h: Math.max(28, sh * nd.scaleY())
                  })
                }}
                onTransformEnd={(e: KonvaEventObject<Event>) => {
                  const nd = e.target
                  const nw = Math.max(40, sw * nd.scaleX())
                  const nh = Math.max(28, sh * nd.scaleY())
                  setBoxLive(null)
                  updateShape(s.id, {
                    x: (s.x ?? 0) + nd.x(), y: (s.y ?? 0) + nd.y(),
                    width: nw, height: nh,
                    // The tail tip keeps its canvas position: re-express it
                    // relative to the moved box origin (made explicit here).
                    tailX: tail0.x - nd.x(),
                    tailY: tail0.y - nd.y()
                  })
                  nd.setAttrs({ x: 0, y: 0, scaleX: 1, scaleY: 1 })
                }}
              />
            )}
            {showHandle && (
              <Circle name="ui-handle" x={tx} y={ty} radius={6 / zoom}
                fill="#ffffff" stroke="#38bdf8" strokeWidth={1.5 / zoom}
                draggable
                onDragMove={(e: KonvaEventObject<DragEvent>) => {
                  e.cancelBubble = true
                  setTailDrag({ id: s.id, x: e.target.x(), y: e.target.y() })
                }}
                onDragEnd={(e: KonvaEventObject<DragEvent>) => {
                  e.cancelBubble = true
                  setTailDrag(null)
                  updateShape(s.id, { tailX: e.target.x(), tailY: e.target.y() })
                }}
              />
            )}
          </Group>
        )
      }
      case 'ellipse': {
        const w = s.width ?? 0
        const h = s.height ?? 0
        return (
          <Ellipse key={s.id} {...common}
            x={(s.x ?? 0) + w / 2} y={(s.y ?? 0) + h / 2}
            radiusX={Math.max(2, w / 2)} radiusY={Math.max(2, h / 2)}
            stroke={s.color} strokeWidth={s.strokeWidth}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const n = e.target
              const nw = Math.max(4, w * n.scaleX())
              const nh = Math.max(4, h * n.scaleY())
              updateShape(s.id, { x: n.x() - nw / 2, y: n.y() - nh / 2, width: nw, height: nh })
              n.scale({ x: 1, y: 1 })
            }}
          />
        )
      }
      case 'arrow':
      case 'line': {
        // Group keeps the endpoint handles glued to the shape while the whole
        // arrow is dragged, and lets shapeIdAt resolve handle clicks to it.
        const base = s.points ?? []
        const live = !ghost && ptDrag?.id === s.id ? ptDrag : null
        // Handle indices 0/1 are the endpoints, 2/3 the bend control points.
        const liveEnd = live && live.index < 2 ? live : null
        const liveCtrl = live && live.index >= 2 ? live : null
        const pts = liveEnd
          ? base.map((v, i) =>
              i === liveEnd.index * 2 ? liveEnd.x : i === liveEnd.index * 2 + 1 ? liveEnd.y : v
            )
          : base
        // Bend controls (arrows only) default onto the straight shaft's thirds.
        const defCtrl =
          pts.length >= 4
            ? [
                pts[0] + (pts[2] - pts[0]) / 3, pts[1] + (pts[3] - pts[1]) / 3,
                pts[0] + ((pts[2] - pts[0]) * 2) / 3, pts[1] + ((pts[3] - pts[1]) * 2) / 3
              ]
            : []
        const ctrlBase = s.ctrl ?? defCtrl
        const ctrl = liveCtrl
          ? ctrlBase.map((v, i) =>
              i === (liveCtrl.index - 2) * 2
                ? liveCtrl.x
                : i === (liveCtrl.index - 2) * 2 + 1
                ? liveCtrl.y
                : v
            )
          : ctrlBase
        const bent =
          s.type === 'arrow' && ctrl.length === 4 && (s.ctrl !== undefined || liveCtrl !== null)
        const renderPts = bent
          ? [pts[0], pts[1], ctrl[0], ctrl[1], ctrl[2], ctrl[3], pts[2], pts[3]]
          : pts
        const showHandles =
          !ghost && !isDraft && selectedId === s.id && canEditShapes && base.length >= 4
        return (
          <Group key={s.id} {...common} x={s.x ?? 0} y={s.y ?? 0}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              // Multi-selection resize: bake the transformer's scale into the
              // point list (single selection uses the endpoint handles instead).
              const nd = e.target
              const sx = nd.scaleX()
              const sy = nd.scaleY()
              updateShape(s.id, {
                x: nd.x(), y: nd.y(),
                points: (s.points ?? []).map((v, i) => (i % 2 === 0 ? v * sx : v * sy)),
                ctrl: s.ctrl ? s.ctrl.map((v, i) => (i % 2 === 0 ? v * sx : v * sy)) : undefined
              })
              nd.scale({ x: 1, y: 1 })
            }}
          >
            {s.type === 'arrow' ? (
              <Arrow points={renderPts} bezier={bent}
                stroke={s.color} fill={s.color} strokeWidth={s.strokeWidth}
                pointerLength={6 + s.strokeWidth * 2.5} pointerWidth={6 + s.strokeWidth * 2.5}
                pointerAtBeginning={s.arrowStyle === 'double' || s.arrowStyle === 'double-dashed'}
                dash={
                  s.arrowStyle === 'dashed' || s.arrowStyle === 'double-dashed'
                    ? [s.strokeWidth * 3, s.strokeWidth * 2.5]
                    : undefined
                }
                lineCap="round"
              />
            ) : (
              <Line points={pts} stroke={s.color} strokeWidth={s.strokeWidth} lineCap="round" />
            )}
            {showHandles &&
              [0, 1].map((idx) => (
                <Circle key={idx} name="ui-handle" x={pts[idx * 2]} y={pts[idx * 2 + 1]} radius={6 / zoom}
                  fill="#ffffff" stroke="#38bdf8" strokeWidth={1.5 / zoom}
                  draggable
                  onDragMove={(e: KonvaEventObject<DragEvent>) => {
                    e.cancelBubble = true
                    setPtDrag({ id: s.id, index: idx, x: e.target.x(), y: e.target.y() })
                  }}
                  onDragEnd={(e: KonvaEventObject<DragEvent>) => {
                    e.cancelBubble = true
                    setPtDrag(null)
                    const p = [...base]
                    p[idx * 2] = e.target.x()
                    p[idx * 2 + 1] = e.target.y()
                    updateShape(s.id, { points: p })
                  }}
                />
              ))}
            {showHandles && s.type === 'arrow' &&
              [2, 3].map((idx) => (
                <Circle key={idx} name="ui-handle"
                  x={ctrl[(idx - 2) * 2]} y={ctrl[(idx - 2) * 2 + 1]} radius={5 / zoom}
                  fill="#fbbf24" stroke="#b45309" strokeWidth={1.5 / zoom}
                  draggable
                  onDragMove={(e: KonvaEventObject<DragEvent>) => {
                    e.cancelBubble = true
                    setPtDrag({ id: s.id, index: idx, x: e.target.x(), y: e.target.y() })
                  }}
                  onDragEnd={(e: KonvaEventObject<DragEvent>) => {
                    e.cancelBubble = true
                    setPtDrag(null)
                    const c = [...ctrlBase]
                    c[(idx - 2) * 2] = e.target.x()
                    c[(idx - 2) * 2 + 1] = e.target.y()
                    updateShape(s.id, { ctrl: c })
                  }}
                />
              ))}
          </Group>
        )
      }
      case 'pen':
        return (
          <Line key={s.id} {...common} x={s.x ?? 0} y={s.y ?? 0} points={s.points ?? []}
            stroke={s.color} strokeWidth={s.strokeWidth}
            lineCap="round" lineJoin="round" tension={0.4}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const nd = e.target
              const sx = nd.scaleX()
              const sy = nd.scaleY()
              updateShape(s.id, {
                x: nd.x(), y: nd.y(),
                points: (s.points ?? []).map((v, i) => (i % 2 === 0 ? v * sx : v * sy))
              })
              nd.scale({ x: 1, y: 1 })
            }}
          />
        )
      case 'text': {
        const fs = s.fontSize ?? 20
        const layout = layoutTextRuns(textRuns(s), fs)
        return (
          <Group key={s.id} {...common} x={s.x} y={s.y} rotation={s.rotation ?? 0}
            onDblClick={() => setEditing({ shape: s, isNew: false })}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const n = e.target
              const nfs = Math.max(8, fs * n.scaleY())
              updateShape(s.id, { x: n.x(), y: n.y(), rotation: n.rotation(), fontSize: nfs })
              saveStylePref({ textFontSize: Math.round(nfs) })
              n.scale({ x: 1, y: 1 })
            }}
          >
            {layout.lines.flatMap((line, i) =>
              line.map((seg, j) => (
                <Text key={`${i}-${j}`} x={seg.x} y={i * fs} text={seg.text} fontSize={fs}
                  fontFamily={BUBBLE_FONT}
                  fontStyle={
                    seg.bold && seg.italic ? 'italic bold' : seg.bold ? 'bold' : seg.italic ? 'italic' : 'normal'
                  }
                  textDecoration={seg.underline ? 'underline' : ''}
                  fill={s.color} stroke="rgba(0,0,0,0.35)" strokeWidth={0.6}
                />
              ))
            )}
          </Group>
        )
      }
      case 'emoji':
        return (
          <Text key={s.id} {...common} x={s.x} y={s.y} text={s.text} fontSize={s.fontSize}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const n = e.target
              const fs = Math.max(10, (s.fontSize ?? 40) * n.scaleY())
              updateShape(s.id, { x: n.x(), y: n.y(), fontSize: fs })
              saveStylePref({ emojiFontSize: Math.round(fs) })
              n.scale({ x: 1, y: 1 })
            }}
          />
        )
      case 'number': {
        const r = Math.max(10, (s.fontSize ?? 16) * 0.95)
        const style = s.numStyle ?? 'circle'
        const rot = style === 'pin' ? (s.rotation ?? 0) : 0
        const shadow = {
          shadowColor: 'rgba(0,0,0,0.4)',
          shadowBlur: 4,
          shadowOffsetY: 1
        }
        return (
          <Group key={s.id} {...common} x={s.x} y={s.y} rotation={rot}
            onDblClick={() => (tool === 'select' || tool === 'number') && openNumEdit(s)}
            onTransform={(e: KonvaEventObject<Event>) => {
              // Keep the digit upright while the badge (and its pointer) rotate.
              const g = e.target as Konva.Group
              const t = g.findOne<Konva.Text>('.num-text')
              if (t) t.rotation(-g.rotation())
            }}
            onTransformEnd={(e: KonvaEventObject<Event>) => {
              const n = e.target
              updateShape(s.id, {
                x: n.x(), y: n.y(),
                rotation: n.rotation(),
                fontSize: Math.max(8, (s.fontSize ?? 16) * n.scaleY())
              })
              n.scale({ x: 1, y: 1 })
            }}
          >
            {style === 'pin' && (
              <Line
                points={[-r * 0.6, r * 0.35, r * 0.6, r * 0.35, 0, r * 1.95]}
                closed fill={s.color} stroke="#ffffff" strokeWidth={2} {...shadow}
              />
            )}
            {style === 'square' ? (
              <Rect x={-r} y={-r} width={r * 2} height={r * 2} cornerRadius={r * 0.35}
                fill={s.color} stroke="#ffffff" strokeWidth={2} {...shadow}
              />
            ) : (
              <Circle radius={r} fill={s.color} stroke="#ffffff" strokeWidth={2} {...shadow} />
            )}
            <Text name="num-text" x={0} y={0} offsetX={r} offsetY={r}
              width={r * 2} height={r * 2} rotation={-rot}
              align="center" verticalAlign="middle"
              text={numberLabel(s)}
              fontSize={r * Math.min(1.05, 2.1 / numberLabel(s).length)}
              fontStyle="bold" fill="#ffffff"
            />
          </Group>
        )
      }
      case 'image':
        return (
          <PastedImage key={s.id} s={s} common={common}
            onResize={(patch) => updateShape(s.id, patch)}
            onReady={bumpImgReady}
          />
        )
      default:
        return null
    }
  }

  // -------------------------------------------------------------- render --

  const stageW = Math.max(1, imgW * zoom + VIEW_PAD * 2)
  const stageH = Math.max(1, imgH * zoom + VIEW_PAD * 2)

  return (
    <div className="editor-root">
      <div className="toolbar">
        <div className="tool-group">
          {TOOLS.map((t) => (
            <button key={t.id} title={t.label}
              className={'tool-btn' + (tool === t.id ? ' active' : '')}
              onClick={() => {
                setTool(t.id)
                setSelectedIds([])
                if (t.id !== 'crop') setCropBox(null)
                if (t.id !== 'ocr') setOcrBox(null)
              }}
            >
              {t.icon}
            </button>
          ))}
        </div>
        <div className="tool-group">
          {COLORS.map((c) => (
            <button key={c} title={c}
              className={'swatch' + ((selectedShape?.color ?? color) === c ? ' active' : '')}
              style={{ background: c }}
              onClick={() => {
                setColor(c)
                if (selectedIds.length) updateShapes(selectedIds, { color: c })
              }}
            />
          ))}
          <select className="width-select" title="Stroke width"
            value={selectedShape?.strokeWidth ?? strokeWidth}
            onChange={(e) => {
              const w = Number(e.target.value)
              setStrokeWidth(w)
              if (selectedIds.length) {
                // Restyled objects define the default for new ones of their kind.
                updateShapes(selectedIds, { strokeWidth: w })
                const sel = new Set(selectedIds)
                doc.shapes
                  .filter((sh) => sel.has(sh.id) && sh.type !== 'image')
                  .forEach((sh) => { strokeWidthByTool.current[sh.type as Tool] = w })
              } else {
                strokeWidthByTool.current[tool] = w
              }
              localStorage.setItem(WIDTHS_KEY, JSON.stringify(strokeWidthByTool.current))
            }}
          >
            {(() => {
              const list = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32]
              const cur = selectedShape?.strokeWidth ?? strokeWidth
              // Keep odd widths from older documents selectable/displayable.
              const all = list.includes(cur) ? list : [...list, cur].sort((a, b) => a - b)
              return all.map((w) => (
                <option key={w} value={w}>{w} px</option>
              ))
            })()}
          </select>
        </div>
        {tool === 'emoji' && (
          <div className="tool-group">
            {EMOJIS.map((em) => (
              <button key={em}
                className={'emoji-btn' + (emoji === em ? ' active' : '')}
                onClick={() => setEmoji(em)}
              >
                {em}
              </button>
            ))}
          </div>
        )}
        {(tool === 'blur' || selectedShape?.type === 'blur') && (
          <div className="tool-group">
            <select className="width-select" title="Blur strength"
              value={selectedShape?.type === 'blur' ? (selectedShape.blurRadius ?? BLUR_RADIUS) : blurRadius}
              onChange={(e) => {
                const r = Number(e.target.value)
                setBlurRadius(r)
                if (selectedId && selectedShape?.type === 'blur') {
                  updateShape(selectedId, { blurRadius: r })
                }
              }}
            >
              {[4, 8, 12, 16, 24, 32].map((r) => (
                <option key={r} value={r}>blur {r}</option>
              ))}
            </select>
          </div>
        )}
        {(tool === 'arrow' || selectedShape?.type === 'arrow') && (
          <div className="tool-group">
            {ARROW_STYLES.map((st) => {
              const active =
                (selectedShape?.type === 'arrow'
                  ? (selectedShape.arrowStyle ?? 'solid')
                  : arrowStyle) === st.id
              return (
                <button key={st.id} title={st.label}
                  className={'emoji-btn' + (active ? ' active' : '')}
                  onClick={() => {
                    setArrowStyle(st.id)
                    if (selectedId && selectedShape?.type === 'arrow') {
                      updateShape(selectedId, { arrowStyle: st.id })
                    }
                  }}
                >
                  {st.icon}
                </button>
              )
            })}
          </div>
        )}
        {(tool === 'number' || selectedShape?.type === 'number') && (
          <div className="tool-group">
            <select className="width-select" title="Numbering format"
              value={
                selectedShape?.type === 'number' ? (selectedShape.numFormat ?? 'digit') : numFormat
              }
              onChange={(e) => {
                const f = e.target.value as NumFormat
                setNumFormat(f)
                saveStylePref({ numFormat: f })
                if (selectedId && selectedShape?.type === 'number') {
                  updateShape(selectedId, {
                    numFormat: f,
                    ...(f === 'alnum' ? { numGroup: selectedShape.numGroup ?? numGroup } : {})
                  })
                }
              }}
            >
              <option value="digit">1, 2, 3</option>
              <option value="upper">A, B, C</option>
              <option value="lower">a, b, c</option>
              <option value="alnum">A1, A2 …</option>
            </select>
            {(selectedShape?.type === 'number'
              ? (selectedShape.numFormat ?? 'digit')
              : numFormat) === 'alnum' && (
              <select className="width-select" title="Group letter"
                value={
                  selectedShape?.type === 'number' ? (selectedShape.numGroup ?? 'A') : numGroup
                }
                onChange={(e) => {
                  const g = e.target.value
                  setNumGroup(g)
                  saveStylePref({ numGroup: g })
                  if (selectedId && selectedShape?.type === 'number') {
                    updateShape(selectedId, { numGroup: g })
                  }
                }}
              >
                {Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            )}
            {NUM_STYLES.map((st) => (
              <button key={st.id} title={st.label}
                className={'emoji-btn' + (numStyle === st.id ? ' active' : '')}
                onClick={() => {
                  setNumStyle(st.id)
                  if (selectedId && selectedShape?.type === 'number') {
                    updateShape(selectedId, { numStyle: st.id })
                  }
                }}
              >
                {st.icon}
              </button>
            ))}
          </div>
        )}
        {(tool === 'bubble' || selectedShape?.type === 'bubble') && (
          <div className="tool-group">
            <select className="width-select" title="Bubble text size"
              value={
                selectedShape?.type === 'bubble'
                  ? (selectedShape.fontAuto ? 'auto' : String(selectedShape.fontSize ?? 16))
                  : String(bubbleFontSize)
              }
              onChange={(e) => {
                const v = e.target.value
                const next = v === 'auto' ? ('auto' as const) : Number(v)
                setBubbleFontSize(next)
                if (selectedId && selectedShape?.type === 'bubble') {
                  const patch: Partial<Shape> =
                    next === 'auto' ? { fontAuto: true } : { fontAuto: false, fontSize: next }
                  const sh = { ...selectedShape, ...patch }
                  patch.height = bubbleFitHeight(bubbleLayout(sh), sh.height ?? 0)
                  updateShape(selectedId, patch)
                }
              }}
            >
              <option value="auto">A auto</option>
              {[10, 12, 14, 16, 18, 20, 24, 28, 32, 40].map((fs) => (
                <option key={fs} value={String(fs)}>A {fs}</option>
              ))}
            </select>
          </div>
        )}
        {cropBox && cropBox.width > 3 && (
          <div className="tool-group">
            <button className="btn small primary" onClick={applyCrop}>✓ Apply crop</button>
            <button className="btn small" onClick={() => setCropBox(null)}>✕ Cancel</button>
          </div>
        )}
        <div className="tool-group">
          <button className="tool-btn" title="Undo (Ctrl+Z)" onClick={undo}>↩</button>
          <button className="tool-btn" title="Redo (Ctrl+Y)" onClick={redo}>↪</button>
        </div>
        <div className="tool-group">
          <button className="tool-btn" title="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.1, z / 1.2))}>−</button>
          <span className="zoom-label">{Math.round(zoom * 100)}%</span>
          <button className="tool-btn" title="Zoom in"
            onClick={() => setZoom((z) => Math.min(4, z * 1.2))}>+</button>
          <button className="tool-btn" title="Fit to window"
            onClick={() => setZoom(fitZoom(imgW, imgH))}>⤢</button>
        </div>
        <div className="toolbar-spacer" />
        <div className="tool-group">
          <button className="btn" onClick={() => void doCopy()} title="Copy result to clipboard (Ctrl+C)">
            Copy
          </button>
          <button
            className="btn primary"
            onClick={() => void doSaveSvg()}
            draggable
            onDragStart={(e) => dragOutFile(e, doSaveSvg)}
            title="Save editable SVG document to library — layers stay editable (Ctrl+S). Drag out to drop the file into another app."
          >
            Save SVG
          </button>
          <button
            className="btn"
            onClick={() => void doSavePng()}
            draggable
            onDragStart={(e) => dragOutFile(e, doSavePng)}
            title="Export flattened PNG image to library. Drag out to drop the file into another app."
          >
            Export PNG
          </button>
          <button className="btn" onClick={() => void doSaveAs()}>Save as…</button>
        </div>
      </div>

      <div className="canvas-wrap" ref={wrapRef} onMouseDown={onWrapMouseDown}>
        <div className="stage-holder" style={{ width: stageW, height: stageH }}>
          <Stage
            ref={stageRef}
            width={stageW}
            height={stageH}
            scaleX={zoom}
            scaleY={zoom}
            onMouseDown={onStageMouseDown}
            onMouseMove={onStageMouseMove}
            onMouseUp={onStageMouseUp}
            onContextMenu={(e: KonvaEventObject<PointerEvent>) => {
              e.evt.preventDefault()
              const hitId =
                shapeIdAt(e.target) ?? (e.target.name() === 'bg-image' ? BG_ID : null)
              if (hitId) {
                setSelectedId(hitId)
                if (hitId !== BG_ID) {
                  activateToolFor(doc.shapes.find((sh) => sh.id === hitId))
                }
                setCtxMenu({ x: e.evt.clientX, y: e.evt.clientY, shapeId: hitId })
              } else {
                setCtxMenu(null)
              }
            }}
            style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
          >
            <Layer x={VIEW_PAD / zoom} y={VIEW_PAD / zoom}>
              {doc.shapes.slice(0, bgZ).map((s) => renderShape(s))}
              {bgImg && (
                <KImage image={bgImg} id={BG_ID} name="bg-image"
                  x={bgX} y={bgY} width={bgW} height={bgH}
                  // Draggable only once selected (alone or in a group) — a drag
                  // on the unselected bg is a marquee gesture instead.
                  draggable={
                    tool === 'select' && selectedIds.includes(BG_ID) && !editing && !numEditing
                  }
                  onDragStart={(e: KonvaEventObject<DragEvent>) => groupDragStart(BG_ID, e)}
                  onDragMove={(e: KonvaEventObject<DragEvent>) => groupDragMove(BG_ID, e)}
                  onDragEnd={(e: KonvaEventObject<DragEvent>) => {
                    if (!groupDragEnd(BG_ID, e)) {
                      commit({ ...docRef.current, bgX: e.target.x(), bgY: e.target.y() })
                    }
                  }}
                  onTransformEnd={(e: KonvaEventObject<Event>) => {
                    const nd = e.target
                    commit({
                      ...docRef.current,
                      bgX: nd.x(), bgY: nd.y(),
                      bgW: Math.max(8, bgW * nd.scaleX()),
                      bgH: Math.max(8, bgH * nd.scaleY())
                    })
                    nd.scale({ x: 1, y: 1 })
                  }}
                />
              )}
              {doc.shapes.slice(bgZ).map((s) => renderShape(s))}
              {draft && renderShape(draft, true)}
              {cropBox && (
                <>
                  <Rect x={0} y={0} width={imgW} height={cropBox.y} fill="rgba(0,0,0,0.5)" listening={false} />
                  <Rect x={0} y={cropBox.y + cropBox.height} width={imgW}
                    height={Math.max(0, imgH - cropBox.y - cropBox.height)} fill="rgba(0,0,0,0.5)" listening={false} />
                  <Rect x={0} y={cropBox.y} width={cropBox.x} height={cropBox.height} fill="rgba(0,0,0,0.5)" listening={false} />
                  <Rect x={cropBox.x + cropBox.width} y={cropBox.y}
                    width={Math.max(0, imgW - cropBox.x - cropBox.width)} height={cropBox.height} fill="rgba(0,0,0,0.5)" listening={false} />
                  <Rect x={cropBox.x} y={cropBox.y} width={cropBox.width} height={cropBox.height}
                    stroke="#38bdf8" dash={[8 / zoom, 5 / zoom]} strokeWidth={1.5 / zoom} listening={false} />
                </>
              )}
              {ocrBox && (
                <Rect name="ui-handle" x={ocrBox.x} y={ocrBox.y} width={ocrBox.width} height={ocrBox.height}
                  stroke="#a78bfa" fill="rgba(167,139,250,0.12)"
                  dash={[8 / zoom, 5 / zoom]} strokeWidth={1.5 / zoom} listening={false}
                />
              )}
              {selBox && (
                <Rect x={selBox.x} y={selBox.y} width={selBox.width} height={selBox.height}
                  stroke="#38bdf8" fill="rgba(56,189,248,0.10)"
                  dash={[6 / zoom, 4 / zoom]} strokeWidth={1 / zoom} listening={false}
                />
              )}
              {selOutlines.map((o) => (
                <Rect key={o.id} name="ui-handle sel-outline"
                  x={o.x} y={o.y} width={o.width} height={o.height}
                  stroke="#38bdf8" dash={[4 / zoom, 3 / zoom]} strokeWidth={1 / zoom}
                  listening={false}
                />
              ))}
              {/* Document boundary — the stage extends VIEW_PAD beyond it.
                  Named ui-handle so every capture/export path hides it. */}
              <Rect name="ui-handle" x={0} y={0} width={imgW} height={imgH}
                stroke="rgba(255,255,255,0.18)" strokeWidth={1 / zoom} listening={false}
              />
              <Transformer
                ref={trRef}
                onTransformStart={() => setOutlinesVisible(false)}
                onTransformEnd={() => setOutlinesVisible(true)}
                rotateEnabled={Boolean(rotatable)}
                resizeEnabled={Boolean(resizable)}
                enabledAnchors={
                  cornersOnly
                    ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
                    : undefined
                }
                keepRatio={Boolean(cornersOnly)}
                anchorSize={8}
                borderStroke="#38bdf8"
                anchorStroke="#38bdf8"
                anchorFill="#ffffff"
              />
            </Layer>
          </Stage>
          {editing && (() => {
            // Rich-text editor (bold/italic/underline via Ctrl+B/I/U or the
            // small bar above). Bubbles: covers the inner text box, wraps and
            // grows with the text (the bubble follows on commit). Text boxes:
            // free size, no wrapping, bold by default.
            const s = editing.shape
            const bubble = s.type === 'bubble'
            const fs = bubble ? bubbleLayout(s).fontSize : (s.fontSize ?? 20)
            const left = ((s.x ?? 0) + (bubble ? BUBBLE_PAD : 0)) * zoom + VIEW_PAD
            const top = ((s.y ?? 0) + (bubble ? BUBBLE_PAD : 0)) * zoom + VIEW_PAD
            const exec = (cmd: 'bold' | 'italic' | 'underline'): void => {
              richRef.current?.focus()
              document.execCommand(cmd)
            }
            return (
              <>
                <div className="rich-bar" style={{ left, top: top - 30 }}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <button title="Bold (Ctrl+B)" onClick={() => exec('bold')}><b>B</b></button>
                  <button title="Italic (Ctrl+I)" onClick={() => exec('italic')}><i>I</i></button>
                  <button title="Underline (Ctrl+U)" onClick={() => exec('underline')}><u>U</u></button>
                </div>
                <div
                  key={s.id}
                  ref={richRef}
                  className={`text-edit rich${bubble ? '' : ' free'}`}
                  contentEditable
                  suppressContentEditableWarning
                  spellCheck={false}
                  dangerouslySetInnerHTML={{ __html: runsToHtml(bubble ? bubbleRuns(s) : textRuns(s)) }}
                  style={
                    bubble
                      ? {
                          left, top,
                          width: Math.max(40, ((s.width ?? 0) - 2 * BUBBLE_PAD) * zoom),
                          minHeight: Math.max(24, ((s.height ?? 0) - 2 * BUBBLE_PAD) * zoom),
                          fontSize: fs * zoom
                        }
                      : { left, top, fontSize: fs * zoom, color: s.color }
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      finishTextEdit(htmlToRuns(e.currentTarget))
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditing(null)
                      return
                    }
                    if (e.ctrlKey || e.metaKey) {
                      const k = e.key.toLowerCase()
                      if (k === 'b' || k === 'i' || k === 'u') {
                        e.preventDefault()
                        exec(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline')
                      }
                    }
                  }}
                  onBlur={(e) => finishTextEdit(htmlToRuns(e.currentTarget))}
                />
              </>
            )
          })()}
          {numEditing && (
            <input
              className="num-edit"
              autoFocus
              type="text"
              defaultValue={numberLabel(
                doc.shapes.find((s) => s.id === numEditing.id) ?? { value: numEditing.value }
              )}
              style={{
                left: numEditing.x * zoom + VIEW_PAD,
                top: numEditing.y * zoom + VIEW_PAD,
                width: numEditing.fontSize * 2.4 * zoom,
                height: numEditing.fontSize * 2.4 * zoom,
                fontSize: numEditing.fontSize * 1.1 * zoom
              }}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  finishNumEdit((e.target as HTMLInputElement).value)
                }
                if (e.key === 'Escape') setNumEditing(null)
              }}
              onBlur={(e) => finishNumEdit(e.target.value)}
            />
          )}
        </div>
      </div>

      <div className="statusbar">
        <span>{imgW} × {imgH} px</span>
        <span>{doc.shapes.length} annotation{doc.shapes.length === 1 ? '' : 's'}</span>
        <span className="statusbar-hint">
          {tool === 'text'
            ? 'Click empty space to add text · click existing text to select, move or resize · double-click to edit it'
            : tool === 'ocr'
            ? ocrBusy
              ? 'Extracting text…'
              : 'Drag over the text you want to extract — the selected region is sent to the configured AI provider'
            : tool === 'crop'
            ? 'Drag to choose the crop area, then Enter or “Apply crop”'
            : tool === 'number'
              ? 'Click empty space for the next number · click a tag to move it, double-click to renumber · Esc to deselect'
              : tool === 'bubble'
                ? 'Click empty space to add a speech bubble · drag the round handle to aim the tail · double-click to edit text'
                : tool === 'emoji'
                ? 'Click empty space to stamp an emoji · click an existing object to select, move or resize it · Esc to deselect'
                : DRAW_TOOLS.has(tool)
                  ? 'Drag on empty space to draw · click an existing object to select, move or resize it · Esc to deselect'
                  : 'V select · C crop · R rect · A arrow · T text · N number · Ctrl+Z undo · Ctrl+S save'}
        </span>
      </div>

      {ocrResult && (
        <>
          <div className="ctx-backdrop" onMouseDown={() => setOcrResult(null)} />
          <div className="ocr-modal">
            <h3>Extracted text</h3>
            <textarea
              autoFocus
              defaultValue={ocrResult.text}
              placeholder="(no text found)"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOcrResult(null)
              }}
            />
            <div className="ocr-modal-buttons">
              <button className="btn primary"
                onClick={(e) => {
                  const ta = (e.currentTarget.closest('.ocr-modal') as HTMLElement)
                    .querySelector('textarea') as HTMLTextAreaElement
                  void navigator.clipboard.writeText(ta.value)
                  showToast('Copied to clipboard')
                }}
              >
                Copy
              </button>
              <button className="btn"
                onClick={(e) => {
                  const ta = (e.currentTarget.closest('.ocr-modal') as HTMLElement)
                    .querySelector('textarea') as HTMLTextAreaElement
                  const trimmed = ta.value.replace(/\s+$/, '')
                  if (trimmed) {
                    const d = docRef.current
                    commit({
                      ...d,
                      shapes: [...d.shapes, {
                        id: newId(), type: 'text',
                        x: ocrResult.box.x, y: ocrResult.box.y,
                        text: trimmed, fontSize: stylePrefs.current.textFontSize ?? 16,
                        color, strokeWidth
                      }]
                    })
                  }
                  setOcrResult(null)
                }}
              >
                Insert as text
              </button>
              <button className="btn" onClick={() => setOcrResult(null)}>Close</button>
            </div>
          </div>
        </>
      )}

      {ctxMenu && (
        <>
          <div
            className="ctx-backdrop"
            onMouseDown={() => setCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setCtxMenu(null)
            }}
          />
          <div className="ctx-menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
            {(
              [
                ['front', 'Bring to front'],
                ['forward', 'Bring forward'],
                ['backward', 'Send backward'],
                ['back', 'Send to back']
              ] as const
            ).map(([dir, label]) => (
              <button key={dir}
                onClick={() => {
                  reorderShape(ctxMenu.shapeId, dir)
                  setCtxMenu(null)
                }}
              >
                {label}
              </button>
            ))}
            {doc.shapes.some((sh) => sh.id === ctxMenu.shapeId && sh.type === 'arrow' && sh.ctrl) && (
              <button
                onClick={() => {
                  updateShape(ctxMenu.shapeId, { ctrl: undefined })
                  setCtxMenu(null)
                }}
              >
                Straighten
              </button>
            )}
            {ctxMenu.shapeId !== BG_ID && (
              <>
                <div className="ctx-sep" />
                <button
                  className="danger"
                  onClick={() => {
                    const d = docRef.current
                    commit({ ...d, shapes: d.shapes.filter((s) => s.id !== ctxMenu.shapeId) })
                    setSelectedId(null)
                    setCtxMenu(null)
                  }}
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
