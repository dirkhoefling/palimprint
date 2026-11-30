import { useEffect, useState } from 'react'
import type React from 'react'

interface Props {
  sessionId: string
  idx: number
}

interface Pt {
  x: number
  y: number
}

function normalize(a: Pt, b: Pt): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y)
  }
}

export default function OverlayView({ sessionId, idx }: Props): React.JSX.Element {
  const [img, setImg] = useState<string>('')
  const [start, setStart] = useState<Pt | null>(null)
  const [cur, setCur] = useState<Pt | null>(null)

  useEffect(() => {
    void window.api.overlayData(sessionId, idx).then((d) => {
      if (!d) return
      // Decode before painting, then tell the main process to show this
      // window — the overlay appears with the frozen screen already visible.
      const el = new Image()
      el.onload = (): void => {
        setImg(d.dataURL)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => void window.api.overlayReady(sessionId, idx))
        )
      }
      el.src = d.dataURL
    })
  }, [sessionId, idx])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void window.api.overlayCancel(sessionId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sessionId])

  const rect = start && cur ? normalize(start, cur) : null

  const onMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) {
      void window.api.overlayCancel(sessionId)
      return
    }
    setStart({ x: e.clientX, y: e.clientY })
    setCur({ x: e.clientX, y: e.clientY })
  }

  const onMouseMove = (e: React.MouseEvent): void => {
    if (start) setCur({ x: e.clientX, y: e.clientY })
  }

  const onMouseUp = (): void => {
    if (rect && rect.width >= 4 && rect.height >= 4) {
      void window.api.overlaySelect(sessionId, idx, rect)
    } else {
      setStart(null)
      setCur(null)
    }
  }

  return (
    <div
      className="overlay-root"
      style={{ backgroundImage: img ? `url(${img})` : undefined }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
    >
      {!rect && <div className="overlay-dim" />}
      {!rect && (
        <div className="overlay-hint">Drag to select an area &nbsp;•&nbsp; Esc to cancel</div>
      )}
      {rect && (
        <div
          className="overlay-selection"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        >
          <div className="overlay-size-label">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </div>
        </div>
      )}
    </div>
  )
}
