import { desktopCapturer, screen } from 'electron'
import type { Display, NativeImage } from 'electron'

/**
 * Captures a single display at its physical pixel resolution.
 * desktopCapturer scales each source thumbnail to fit thumbnailSize, so we
 * request per display with its exact physical size.
 */
export async function captureDisplayImage(display: Display): Promise<NativeImage | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor)
    }
  })
  if (sources.length === 0) return null

  const byId = sources.find((s) => s.display_id === String(display.id))
  if (byId && !byId.thumbnail.isEmpty()) return byId.thumbnail

  // Windows sometimes reports empty display_id; fall back to index order.
  const displays = screen.getAllDisplays()
  const idx = displays.findIndex((d) => d.id === display.id)
  const fallback = sources[idx] ?? sources[0]
  return fallback && !fallback.thumbnail.isEmpty() ? fallback.thumbnail : null
}

export function cursorDisplay(): Display {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}

/**
 * Captures all displays with a single desktopCapturer call (much faster than
 * one call per display). Chromium letterbox-fits every thumbnail into the
 * requested size — upscaling smaller displays too — so each image is resized
 * back to its display's true physical resolution before being returned.
 */
export async function captureAllDisplays(): Promise<
  { display: Display; image: NativeImage }[]
> {
  const displays = screen.getAllDisplays()
  const maxW = Math.max(...displays.map((d) => Math.round(d.size.width * d.scaleFactor)))
  const maxH = Math.max(...displays.map((d) => Math.round(d.size.height * d.scaleFactor)))
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: maxW, height: maxH }
  })
  const result: { display: Display; image: NativeImage }[] = []
  displays.forEach((display, idx) => {
    const src =
      sources.find((s) => s.display_id === String(display.id)) ?? sources[idx] ?? sources[0]
    if (src && !src.thumbnail.isEmpty()) {
      let image = src.thumbnail
      const physW = Math.round(display.size.width * display.scaleFactor)
      const physH = Math.round(display.size.height * display.scaleFactor)
      const actual = image.getSize()
      if (actual.width !== physW || actual.height !== physH) {
        image = image.resize({ width: physW, height: physH, quality: 'best' })
      }
      result.push({ display, image })
    }
  })
  return result
}
