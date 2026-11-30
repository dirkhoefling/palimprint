import { app, nativeImage } from 'electron'
import type { NativeImage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { LibraryItem } from '../shared/types'

export function libraryDir(): string {
  const dir = path.join(app.getPath('pictures'), 'Palimprint')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function stamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function freeName(ext: string): string {
  const dir = libraryDir()
  let file = `Palimprint_${stamp()}.${ext}`
  let i = 1
  while (fs.existsSync(path.join(dir, file))) {
    file = `Palimprint_${stamp()}_${i++}.${ext}`
  }
  return file
}

export function saveToLibrary(img: NativeImage): string {
  const file = freeName('png')
  fs.writeFileSync(path.join(libraryDir(), file), img.toPNG())
  return file
}

export function saveSvgToLibrary(svg: string): string {
  const file = freeName('svg')
  fs.writeFileSync(path.join(libraryDir(), file), svg, 'utf-8')
  return file
}

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Builds a background-only Palimprint SVG (no annotations yet), matching the
 *  format the renderer reads/writes so it re-opens as an editable document. */
export function backgroundSvg(dataURL: string, width: number, height: number): string {
  const meta = escXml(JSON.stringify({ shapes: [], counter: 1 }))
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
    `<metadata id="palimprint-doc">${meta}</metadata>\n` +
    `<image href="${dataURL}" x="0" y="0" width="${width}" height="${height}"/>\n` +
    `</svg>\n`
  )
}

export function listLibrary(): LibraryItem[] {
  const dir = libraryDir()
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(png|svg)$/i.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f))
      return { file: f, ctime: st.birthtimeMs || st.mtimeMs, size: st.size }
    })
    .sort((a, b) => b.ctime - a.ctime)
}

/** Guards against path traversal — only bare filenames inside the library dir. */
export function libraryPath(file: string): string {
  if (file.includes('/') || file.includes('\\') || file.includes('..')) {
    throw new Error('Invalid library file name')
  }
  return path.join(libraryDir(), file)
}

export function libraryThumb(file: string): string | null {
  try {
    if (file.toLowerCase().endsWith('.svg')) {
      const text = fs.readFileSync(libraryPath(file), 'utf-8')
      return `data:image/svg+xml;base64,${Buffer.from(text, 'utf-8').toString('base64')}`
    }
    const img = nativeImage.createFromPath(libraryPath(file))
    if (img.isEmpty()) return null
    const size = img.getSize()
    const w = Math.min(360, size.width)
    return img.resize({ width: w }).toDataURL()
  } catch {
    return null
  }
}
