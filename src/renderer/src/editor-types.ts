export type Tool =
  | 'select'
  | 'crop'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'pen'
  | 'text'
  | 'number'
  | 'emoji'
  | 'redact'
  | 'blur'
  | 'bubble'
  | 'ocr'

/** Gaussian blur strength (CSS blur / SVG feGaussianBlur stdDeviation, in px). */
export const BLUR_RADIUS = 8

/** Padding between a speech bubble's outline and its text. */
export const BUBBLE_PAD = 12

/** Default tail tip (below the bubble, pointing down-left) for bubbles that
 *  have no explicit tailX/tailY yet. */
export function bubbleTailDefault(w: number, h: number): { x: number; y: number } {
  return { x: Math.min(24, w * 0.25) - 10, y: h + Math.min(26, h * 0.6) }
}

/**
 * Outline path for a speech bubble of size w×h: rounded rectangle with a
 * tail pointing at (tailX, tailY) in the bubble's local coordinates. The tail
 * attaches to whichever side faces the tip; a tip inside the rectangle hides
 * the tail. Shared by the Konva renderer and the SVG exporter so both draw
 * the identical shape.
 */
export function bubblePath(w: number, h: number, tailX?: number, tailY?: number): string {
  const r = Math.min(10, w / 4, h / 4)
  const def = bubbleTailDefault(w, h)
  const tx = tailX ?? def.x
  const ty = tailY ?? def.y

  let edge: 'top' | 'right' | 'bottom' | 'left' | 'none'
  if (tx >= 0 && tx <= w && ty >= 0 && ty <= h) {
    edge = 'none'
  } else {
    const dx = (tx - w / 2) / Math.max(1, w)
    const dy = (ty - h / 2) / Math.max(1, h)
    edge = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom')
  }

  // Half width of the tail base, clamped so it fits between the corner arcs.
  const bw = Math.max(3, Math.min(12, w / 2 - r - 1, h / 2 - r - 1))
  const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
  const bcx = clamp(tx, r + bw, w - r - bw)
  const bcy = clamp(ty, r + bw, h - r - bw)

  const parts: string[] = [`M ${r},0`]
  if (edge === 'top') parts.push(`H ${bcx - bw} L ${tx},${ty} L ${bcx + bw},0`)
  parts.push(`H ${w - r} Q ${w},0 ${w},${r}`)
  if (edge === 'right') parts.push(`V ${bcy - bw} L ${tx},${ty} L ${w},${bcy + bw}`)
  parts.push(`V ${h - r} Q ${w},${h} ${w - r},${h}`)
  if (edge === 'bottom') parts.push(`H ${bcx + bw} L ${tx},${ty} L ${bcx - bw},${h}`)
  parts.push(`H ${r} Q 0,${h} 0,${h - r}`)
  if (edge === 'left') parts.push(`V ${bcy + bw} L ${tx},${ty} L 0,${bcy - bw}`)
  parts.push(`V ${r} Q 0,0 ${r},0 Z`)
  return parts.join(' ')
}

/** One formatted piece of bubble text. Newlines inside `text` are paragraph
 *  breaks. Bubbles without any formatting store plain `text` only. */
export interface TextRun {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
}

/** A run fragment placed on one laid-out line (x relative to the text box). */
export interface TextSegment {
  text: string
  x: number
  width: number
  bold: boolean
  italic: boolean
  underline: boolean
}

export interface BubbleLayout {
  fontSize: number
  /** Lines of segments; an empty array is a blank line. */
  lines: TextSegment[][]
  /** Height of the text block (lines × fontSize, line height 1em). */
  textHeight: number
}

/** Font family used by the Konva renderer, the SVG exporter and the text
 *  measurer alike, so wrapping is identical everywhere. */
export const BUBBLE_FONT = 'Segoe UI, system-ui, sans-serif'

/** CSS font string for a run at a font size (Konva builds the same string). */
export function runFont(fs: number, run: { bold?: boolean; italic?: boolean }): string {
  return `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${fs}px ${BUBBLE_FONT}`
}

/** Text runs of a bubble: explicit rich runs, else its plain text. */
export function bubbleRuns(s: { text?: string; runs?: TextRun[] }): TextRun[] {
  if (s.runs && s.runs.length) return s.runs
  return [{ text: s.text ?? '' }]
}

export function runsToText(runs: TextRun[]): string {
  return runs.map((r) => r.text).join('')
}

/** True when any run carries formatting (otherwise plain text suffices). */
export function runsHaveStyle(runs: TextRun[]): boolean {
  return runs.some((r) => r.bold || r.italic || r.underline)
}

/** Measuring context for bubble text layout (lazily created). */
let measureCtx: CanvasRenderingContext2D | null = null

function measure(text: string, font: string): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
  if (!measureCtx) return text.length * 8
  if (measureCtx.font !== font) measureCtx.font = font
  return measureCtx.measureText(text).width
}

interface Token {
  text: string
  space: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  /** Paragraph break (explicit newline) — always starts a new line. */
  br?: boolean
}

function tokenize(runs: TextRun[]): Token[] {
  const out: Token[] = []
  for (const r of runs) {
    const st = { bold: !!r.bold, italic: !!r.italic, underline: !!r.underline }
    const paras = r.text.split('\n')
    paras.forEach((p, i) => {
      if (i > 0) out.push({ text: '', space: false, br: true, ...st })
      for (const m of p.match(/\s+|\S+/g) ?? []) {
        out.push({ text: m, space: /^\s+$/.test(m), ...st })
      }
    })
  }
  return out
}

/** Greedy word wrap of the runs at one font size into a box of width maxW. */
function wrapRuns(runs: TextRun[], fs: number, maxW: number): TextSegment[][] {
  const lines: TextSegment[][] = []
  let line: TextSegment[] = []
  let lineW = 0

  const push = (text: string, t: Token): void => {
    const last = line[line.length - 1]
    const w = measure(text, runFont(fs, t))
    if (last && last.bold === t.bold && last.italic === t.italic && last.underline === t.underline) {
      last.text += text
      last.width = measure(last.text, runFont(fs, t))
      lineW = last.x + last.width
    } else {
      line.push({ text, x: lineW, width: w, bold: t.bold, italic: t.italic, underline: t.underline })
      lineW += w
    }
  }
  const flush = (): void => {
    // Trailing whitespace never counts toward the line.
    while (line.length) {
      const last = line[line.length - 1]
      const trimmed = last.text.replace(/\s+$/, '')
      if (trimmed) {
        last.text = trimmed
        last.width = measure(trimmed, runFont(fs, last))
        break
      }
      line.pop()
    }
    lines.push(line)
    line = []
    lineW = 0
  }

  for (const t of tokenize(runs)) {
    if (t.br) { flush(); continue }
    if (t.space) {
      if (line.length) push(t.text, t)
      continue
    }
    const w = measure(t.text, runFont(fs, t))
    if (line.length && lineW + w > maxW) flush()
    if (w <= maxW) { push(t.text, t); continue }
    // A single word wider than the box: break it by characters.
    let chunk = ''
    for (const ch of Array.from(t.text)) {
      const cw = measure(chunk + ch, runFont(fs, t))
      if (chunk && lineW + cw > maxW) {
        push(chunk, t)
        flush()
        chunk = ''
      }
      chunk += ch
    }
    if (chunk) push(chunk, t)
  }
  flush()
  return lines
}

/** Smallest / largest font size the auto mode picks for a bubble. */
export const BUBBLE_FONT_MIN = 8
export const BUBBLE_FONT_MAX = 72

/**
 * Lays out bubble text inside the padded w×h box: words wrap at the box
 * width; with fontSize 'auto' the largest size (8–72) whose wrapped block
 * fits the box height is used. The block may still be taller than the box
 * (fixed size, or auto at its minimum) — callers grow the bubble then.
 * Line height is 1em everywhere (Konva, SVG, measurer).
 */
export function layoutBubbleText(
  runs: TextRun[],
  w: number,
  h: number,
  fontSize: number | 'auto'
): BubbleLayout {
  const innerW = Math.max(4, w - 2 * BUBBLE_PAD)
  const innerH = Math.max(4, h - 2 * BUBBLE_PAD)
  const build = (fs: number): BubbleLayout => {
    const lines = wrapRuns(runs, fs, innerW)
    return { fontSize: fs, lines, textHeight: lines.length * fs }
  }
  if (fontSize !== 'auto') return build(Math.max(1, fontSize))
  // Binary search the largest size whose block fits (fit is monotone enough:
  // a larger font never needs fewer lines).
  let lo = BUBBLE_FONT_MIN
  let hi = Math.min(BUBBLE_FONT_MAX, Math.max(BUBBLE_FONT_MIN, Math.floor(innerH)))
  let best = build(lo)
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const l = build(mid)
    if (l.textHeight <= innerH) { best = l; lo = mid + 1 } else { hi = mid - 1 }
  }
  return best
}

/** Height the bubble needs so its laid-out text fits (never below h). */
export function bubbleFitHeight(layout: BubbleLayout, h: number): number {
  return Math.max(h, Math.ceil(layout.textHeight + 2 * BUBBLE_PAD))
}

/** Text runs of a free text box. Legacy boxes (plain text only) are bold
 *  throughout, which is what they always rendered as. */
export function textRuns(s: { text?: string; runs?: TextRun[] }): TextRun[] {
  if (s.runs && s.runs.length) return s.runs
  return [{ text: s.text ?? '', bold: true }]
}

/** Lays out free text: lines break only at explicit newlines. */
export function layoutTextRuns(runs: TextRun[], fs: number): BubbleLayout {
  const lines = wrapRuns(runs, fs, Infinity)
  return { fontSize: fs, lines, textHeight: lines.length * fs }
}

/** Bubble text layout for a shape's current size and font settings. */
export function bubbleLayout(s: {
  text?: string; runs?: TextRun[]; width?: number; height?: number
  fontSize?: number; fontAuto?: boolean
}): BubbleLayout {
  return layoutBubbleText(
    bubbleRuns(s), s.width ?? 0, s.height ?? 0, s.fontAuto ? 'auto' : (s.fontSize ?? 16)
  )
}

export type NumStyle = 'circle' | 'square' | 'pin'

/** Numbering sequence of number tags: 1,2,3 · A,B,C · a,b,c · A1,A2/B1,B2. */
export type NumFormat = 'digit' | 'upper' | 'lower' | 'alnum'

/** 1 → a, 2 → b … 26 → z, 27 → aa (spreadsheet-column style). */
export function alphaLabel(n: number): string {
  let v = Math.max(1, Math.floor(n))
  let out = ''
  while (v > 0) {
    v--
    out = String.fromCharCode(97 + (v % 26)) + out
    v = Math.floor(v / 26)
  }
  return out
}

/** Display label of a number tag in its format. */
export function numberLabel(s: { value?: number; numFormat?: NumFormat; numGroup?: string }): string {
  const v = s.value ?? 0
  switch (s.numFormat ?? 'digit') {
    case 'upper':
      return alphaLabel(v).toUpperCase()
    case 'lower':
      return alphaLabel(v)
    case 'alnum':
      return `${s.numGroup ?? 'A'}${v}`
    default:
      return String(v)
  }
}

/** Parses user input in a tag's format back into value (and group for alnum).
 *  Plain digits are accepted in every format. */
export function parseNumberValue(
  raw: string,
  fmt: NumFormat
): { value: number; group?: string } | null {
  const t = raw.trim()
  if ((fmt === 'upper' || fmt === 'lower') && /^[A-Za-z]+$/.test(t)) {
    let v = 0
    for (const ch of t.toLowerCase()) v = v * 26 + (ch.charCodeAt(0) - 96)
    return { value: v }
  }
  if (fmt === 'alnum') {
    const m = /^([A-Za-z]+)\s*(\d+)$/.exec(t)
    if (m) return { value: parseInt(m[2], 10), group: m[1].toUpperCase() }
  }
  const n = parseInt(t, 10)
  return Number.isNaN(n) ? null : { value: n }
}

export type ArrowStyle = 'solid' | 'dashed' | 'double' | 'double-dashed'

export interface Shape {
  id: string
  /** 'image' is paste-only — it has no drawing tool of its own. */
  type: Exclude<Tool, 'select' | 'crop' | 'ocr'> | 'image'
  x?: number
  y?: number
  width?: number
  height?: number
  points?: number[]
  text?: string
  fontSize?: number
  /** Bubbles: auto-fit the font size to the bubble box (fontSize is ignored). */
  fontAuto?: boolean
  /** Bubbles and text boxes: rich-text runs (bold/italic/underline). `text`
   *  always holds the same plain text. Absent on bubbles whose text carries
   *  no formatting and on legacy text boxes (rendered bold throughout). */
  runs?: TextRun[]
  value?: number
  numStyle?: NumStyle
  /** Numbering format of a number tag (default 'digit'). */
  numFormat?: NumFormat
  /** Group letter prefix for the 'alnum' format (default 'A'). */
  numGroup?: string
  /** Arrow look: dashed shaft and/or a head at both ends (default 'solid'). */
  arrowStyle?: ArrowStyle
  /** Arrow bend: cubic Bézier control points [c1x,c1y,c2x,c2y] relative to
   *  x/y (like points). Absent = straight arrow. */
  ctrl?: number[]
  /** Corner rounding for 'rect' shapes (default 2). */
  cornerRadius?: number
  /** Rotation in degrees — used by 'text' and the 'pin' number style. */
  rotation?: number
  /** Gaussian blur strength for 'blur' shapes (falls back to BLUR_RADIUS). */
  blurRadius?: number
  /** Speech-bubble tail tip, relative to the bubble's x/y (default: down-left). */
  tailX?: number
  tailY?: number
  /** Bitmap data URL for pasted 'image' shapes. */
  src?: string
  color: string
  strokeWidth: number
}

export interface Doc {
  /** Background bitmap — a layer on the transparent canvas, not the canvas
   *  itself. The canvas is the union of this bitmap and all shapes. */
  bg: string
  /** Position of the background bitmap on the canvas (default 0,0). */
  bgX?: number
  bgY?: number
  /** Display size of the background bitmap (default: its natural size). */
  bgW?: number
  bgH?: number
  /** Z-position of the background bitmap: number of shapes rendered below it
   *  (default 0 = bottom layer). */
  bgZ?: number
  shapes: Shape[]
  /** Next value of the 'digit' number sequence (legacy field). */
  counter: number
  /** Next value per numbering format — each format counts on its own. */
  counters?: Partial<Record<NumFormat, number>>
  /** Next value per group letter of the grouped 'alnum' format. */
  groupCounters?: Record<string, number>
}
