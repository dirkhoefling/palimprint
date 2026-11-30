import type { Doc, Shape } from './editor-types'
import {
  BLUR_RADIUS, BUBBLE_FONT, BUBBLE_PAD, bubbleLayout, bubblePath, layoutTextRuns, numberLabel, textRuns
} from './editor-types'

/**
 * SVG round-trip for Palimprint documents.
 *
 * The exported file is a fully standard SVG (background bitmap as embedded
 * <image>, annotations as native SVG shapes/text) so any viewer can render it.
 * Additionally the raw editor model (shapes + number counter) is embedded in a
 * <metadata id="palimprint-doc"> block, so re-opening the file in Palimprint
 * restores every layer losslessly.
 */

const n = (v: number | undefined): string => String(Math.round(((v ?? 0) + Number.EPSILON) * 100) / 100)

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const FONT = 'Segoe UI, system-ui, sans-serif'

function textToSvg(s: Shape): string {
  const x = n(s.x)
  const y = n(s.y)
  const fs = s.fontSize ?? 20
  const rot = s.rotation ?? 0
  const layout = layoutTextRuns(textRuns(s), fs)
  const spans = layout.lines
    .flatMap((line, i) =>
      line.map(
        (seg) =>
          `<tspan x="${n((s.x ?? 0) + seg.x)}" y="${n((s.y ?? 0) + i * fs)}"` +
          (seg.bold ? ' font-weight="bold"' : '') +
          (seg.italic ? ' font-style="italic"' : '') +
          (seg.underline ? ' text-decoration="underline"' : '') +
          `>${esc(seg.text)}</tspan>`
      )
    )
    .join('')
  // Rotate around the text origin (top-left), matching the Konva group.
  const transform = rot ? `transform="rotate(${n(rot)} ${x} ${y})" ` : ''
  return (
    `<text ${transform}font-family="${FONT}" font-size="${n(fs)}" ` +
    `fill="${s.color}" stroke="rgba(0,0,0,0.35)" stroke-width="0.6" paint-order="stroke" ` +
    `dominant-baseline="text-before-edge" xml:space="preserve">${spans}</text>`
  )
}

function shapeToSvg(s: Shape): string {
  const tx = `translate(${n(s.x)},${n(s.y)})`
  switch (s.type) {
    case 'rect': {
      const r = Math.max(0, Math.min((s.width ?? 0) / 2, (s.height ?? 0) / 2, s.cornerRadius ?? 2))
      return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.width)}" height="${n(s.height)}" rx="${n(r)}" fill="none" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}"/>`
    }
    case 'redact':
      return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.width)}" height="${n(s.height)}" fill="${s.color}"/>`
    case 'blur':
      // Handled by blurToSvg (needs the shapes below it in the layer order).
      return ''
    case 'bubble': {
      const layout = bubbleLayout(s)
      const fs = layout.fontSize
      const spans = layout.lines
        .flatMap((line, i) =>
          line.map(
            (seg) =>
              `<tspan x="${n(BUBBLE_PAD + seg.x)}" y="${n(BUBBLE_PAD + i * fs)}"` +
              (seg.bold ? ' font-weight="bold"' : '') +
              (seg.italic ? ' font-style="italic"' : '') +
              (seg.underline ? ' text-decoration="underline"' : '') +
              `>${esc(seg.text)}</tspan>`
          )
        )
        .join('')
      return (
        `<g transform="${tx}">` +
        `<path d="${bubblePath(s.width ?? 0, s.height ?? 0, s.tailX, s.tailY)}" fill="#ffffff" fill-opacity="0.92" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}" stroke-linejoin="round"/>` +
        `<text font-family="${BUBBLE_FONT}" font-size="${n(fs)}" fill="#111827" dominant-baseline="text-before-edge" xml:space="preserve">${spans}</text></g>`
      )
    }
    case 'ellipse': {
      const w = s.width ?? 0
      const h = s.height ?? 0
      return `<ellipse cx="${n((s.x ?? 0) + w / 2)}" cy="${n((s.y ?? 0) + h / 2)}" rx="${n(Math.max(2, w / 2))}" ry="${n(Math.max(2, h / 2))}" fill="none" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}"/>`
    }
    case 'line': {
      const [x1, y1, x2, y2] = s.points ?? [0, 0, 0, 0]
      return `<g transform="${tx}"><line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}" stroke-linecap="round"/></g>`
    }
    case 'arrow': {
      const [x1, y1, x2, y2] = s.points ?? [0, 0, 0, 0]
      const L = 6 + s.strokeWidth * 2.5
      const ang = Math.atan2(y2 - y1, x2 - x1)
      const style = s.arrowStyle ?? 'solid'
      const both = style === 'double' || style === 'double-dashed'
      const dashAttr =
        style === 'dashed' || style === 'double-dashed'
          ? ` stroke-dasharray="${n(s.strokeWidth * 3)} ${n(s.strokeWidth * 2.5)}"`
          : ''
      // Head at (hx,hy) pointing along angle a; returns its base point and polygon.
      const head = (hx: number, hy: number, a: number): { bx: number; by: number; poly: string } => {
        const bx = hx - L * Math.cos(a)
        const by = hy - L * Math.sin(a)
        const px = Math.sin(a)
        const py = -Math.cos(a)
        const w = L / 2
        return {
          bx, by,
          poly: `${n(hx)},${n(hy)} ${n(bx + px * w)},${n(by + py * w)} ${n(bx - px * w)},${n(by - py * w)}`
        }
      }
      const c = s.ctrl
      if (c && c.length === 4) {
        // Bent arrow: cubic Bézier shaft, heads angled along the curve's ends
        // (drawn over the shaft tips, so the shaft can run to the endpoints).
        const angEnd = Math.atan2(y2 - c[3], x2 - c[2])
        const angStart = Math.atan2(y1 - c[1], x1 - c[0])
        const end = head(x2, y2, angEnd)
        const start = both ? head(x1, y1, angStart) : null
        return (
          `<g transform="${tx}">` +
          `<path d="M ${n(x1)} ${n(y1)} C ${n(c[0])} ${n(c[1])}, ${n(c[2])} ${n(c[3])}, ${n(x2)} ${n(y2)}" fill="none" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}" stroke-linecap="round"${dashAttr}/>` +
          `<polygon points="${end.poly}" fill="${s.color}"/>` +
          (start ? `<polygon points="${start.poly}" fill="${s.color}"/>` : '') +
          `</g>`
        )
      }
      const end = head(x2, y2, ang)
      const start = both ? head(x1, y1, ang + Math.PI) : null
      return (
        `<g transform="${tx}">` +
        `<line x1="${n(start ? start.bx : x1)}" y1="${n(start ? start.by : y1)}" x2="${n(end.bx)}" y2="${n(end.by)}" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}" stroke-linecap="round"${dashAttr}/>` +
        `<polygon points="${end.poly}" fill="${s.color}"/>` +
        (start ? `<polygon points="${start.poly}" fill="${s.color}"/>` : '') +
        `</g>`
      )
    }
    case 'pen': {
      const pts = s.points ?? []
      const pairs: string[] = []
      for (let i = 0; i < pts.length; i += 2) pairs.push(`${n(pts[i])},${n(pts[i + 1])}`)
      return `<g transform="${tx}"><polyline points="${pairs.join(' ')}" fill="none" stroke="${s.color}" stroke-width="${n(s.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"/></g>`
    }
    case 'image':
      return `<image href="${s.src ?? ''}" x="${n(s.x)}" y="${n(s.y)}" width="${n(s.width)}" height="${n(s.height)}" preserveAspectRatio="none"/>`
    case 'text':
      return textToSvg(s)
    case 'emoji':
      return `<text x="${n(s.x)}" y="${n(s.y)}" font-size="${n(s.fontSize ?? 40)}" dominant-baseline="text-before-edge">${esc(s.text ?? '')}</text>`
    case 'number': {
      const r = Math.max(10, (s.fontSize ?? 16) * 0.95)
      const style = s.numStyle ?? 'circle'
      const rot = style === 'pin' ? (s.rotation ?? 0) : 0
      const pointer =
        style === 'pin'
          ? `<polygon points="${n(-r * 0.6)},${n(r * 0.35)} ${n(r * 0.6)},${n(r * 0.35)} 0,${n(r * 1.95)}" fill="${s.color}" stroke="#ffffff" stroke-width="2"/>`
          : ''
      const shell =
        style === 'square'
          ? `<rect x="${n(-r)}" y="${n(-r)}" width="${n(r * 2)}" height="${n(r * 2)}" rx="${n(r * 0.35)}" fill="${s.color}" stroke="#ffffff" stroke-width="2"/>`
          : `<circle r="${n(r)}" fill="${s.color}" stroke="#ffffff" stroke-width="2"/>`
      // Badge + pointer rotate together; the digit sits outside the rotation so it stays upright.
      return (
        `<g transform="${tx}">` +
        `<g transform="rotate(${n(rot)})">${pointer}${shell}</g>` +
        `<text text-anchor="middle" dominant-baseline="central" font-family="${FONT}" font-size="${n(r * Math.min(1.05, 2.1 / numberLabel(s).length))}" font-weight="bold" fill="#ffffff">${esc(numberLabel(s))}</text></g>`
      )
    }
    default:
      return ''
  }
}

/**
 * A blur region blurs everything below it in the layer order: the shapes
 * below and — if it sits below this region — the background bitmap
 * (referenced via <use>, so the bitmap is not embedded twice), wrapped in a
 * Gaussian filter and clipped to the rectangle.
 */
function blurToSvg(s: Shape, below: Shape[], includeBg: boolean, bgZ: number): string {
  const r = s.blurRadius ?? BLUR_RADIUS
  const cut = Math.min(bgZ, below.length)
  const part = (arr: Shape[]): string =>
    arr.filter((d) => d.type !== 'blur').map(shapeToSvg).join('')
  return (
    `<g clip-path="url(#pp-clip-${s.id})"><g filter="url(#pp-blur-${r})">` +
    part(below.slice(0, cut)) +
    (includeBg ? `<use href="#palimprint-bg" xlink:href="#palimprint-bg"/>` : '') +
    part(below.slice(cut)) +
    `</g></g>`
  )
}

export function svgFromDoc(doc: Doc, width: number, height: number, bgW = width, bgH = height): string {
  const meta = JSON.stringify({
    shapes: doc.shapes, counter: doc.counter, counters: doc.counters,
    groupCounters: doc.groupCounters,
    bgX: doc.bgX ?? 0, bgY: doc.bgY ?? 0, bgW: doc.bgW, bgH: doc.bgH, bgZ: doc.bgZ ?? 0
  })
  const blurs = doc.shapes.filter((s) => s.type === 'blur')
  const radii = [...new Set(blurs.map((s) => s.blurRadius ?? BLUR_RADIUS))]
  const defs = blurs.length
    ? '<defs>' +
      radii
        .map(
          (r) =>
            `<filter id="pp-blur-${r}" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${r}"/></filter>`
        )
        .join('') +
      blurs
        .map(
          (s) =>
            `<clipPath id="pp-clip-${s.id}"><rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.width)}" height="${n(s.height)}"/></clipPath>`
        )
        .join('') +
      `</defs>\n`
    : ''
  const bgZ = Math.min(doc.bgZ ?? 0, doc.shapes.length)
  const rendered = doc.shapes.map((s, i) =>
    s.type === 'blur'
      ? blurToSvg(s, doc.shapes.slice(0, i), Boolean(doc.bg) && bgZ <= i, bgZ)
      : shapeToSvg(s)
  )
  // The bg bitmap (if any) is emitted at its z-slot within the shape order.
  const bgEl = doc.bg
    ? [`<image id="palimprint-bg" href="${doc.bg}" x="${n(doc.bgX)}" y="${n(doc.bgY)}" width="${bgW}" height="${bgH}"/>`]
    : []
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
    `<metadata id="palimprint-doc">${esc(meta)}</metadata>\n` +
    defs +
    [...rendered.slice(0, bgZ), ...bgEl, ...rendered.slice(bgZ)].join('\n') +
    `\n</svg>\n`
  )
}

/** Parses a Palimprint SVG back into an editable document. Foreign SVGs
 *  (without our metadata) fall back to background-image-only if possible. */
export function parseSvg(svgText: string): Doc | null {
  try {
    const dom = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    if (dom.querySelector('parsererror')) return null
    // Prefer the tagged bg element — shape images are <image> elements too,
    // and layered documents may have no bg bitmap at all.
    const image = dom.querySelector('#palimprint-bg') ?? dom.querySelector('image')
    const bg = image?.getAttribute('href') ?? image?.getAttribute('xlink:href') ?? ''
    let metaEl: Element | null = null
    for (const m of Array.from(dom.querySelectorAll('metadata'))) {
      if (m.getAttribute('id') === 'palimprint-doc' || m.getAttribute('id') === 'screenprint-doc') {
        metaEl = m
        break
      }
    }
    if (metaEl?.textContent) {
      const meta = JSON.parse(metaEl.textContent)
      if (Array.isArray(meta.shapes)) {
        // bg may be empty: layered documents carry their bitmaps as shapes.
        return {
          bg, bgX: Number(meta.bgX) || 0, bgY: Number(meta.bgY) || 0,
          bgW: Number(meta.bgW) || undefined, bgH: Number(meta.bgH) || undefined,
          bgZ: Number(meta.bgZ) || 0,
          shapes: meta.shapes, counter: Number(meta.counter) || 1,
          counters:
            meta.counters && typeof meta.counters === 'object' ? meta.counters : undefined,
          groupCounters:
            meta.groupCounters && typeof meta.groupCounters === 'object'
              ? meta.groupCounters
              : undefined
        }
      }
    }
    if (bg) return { bg, shapes: [], counter: 1 }
    return null
  } catch {
    return null
  }
}
