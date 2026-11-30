import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import type { LibraryItem } from '../../../shared/types'

export default function LibraryView(): React.JSX.Element {
  const [items, setItems] = useState<LibraryItem[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const loadedRef = useRef(false)

  const load = useCallback(async (): Promise<void> => {
    const list = await window.api.libraryList()
    setItems(list)
    for (const item of list) {
      const t = await window.api.libraryThumb(item.file)
      if (t) setThumbs((prev) => (prev[item.file] === t ? prev : { ...prev, [item.file]: t }))
    }
  }, [])

  useEffect(() => {
    if (!loadedRef.current) {
      loadedRef.current = true
      void load()
      window.api.onLibraryChanged(() => void load())
    }
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  if (items.length === 0) {
    return (
      <div className="library-empty">
        <div className="library-empty-icon">⬚</div>
        <h2>No captures yet</h2>
        <p>
          Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>2</kbd> to capture a region, or use the
          buttons above. Captures land here automatically.
        </p>
      </div>
    )
  }

  return (
    <div className="library-grid">
      {items.map((item) => (
        <div className="card" key={item.file}>
          <button
            className="card-thumb"
            title="Open in editor"
            onClick={() => void window.api.libraryOpen(item.file)}
          >
            {thumbs[item.file] ? (
              <img src={thumbs[item.file]} alt={item.file} draggable={false} />
            ) : (
              <div className="card-thumb-placeholder" />
            )}
          </button>
          <div className="card-meta">
            <div className="card-name" title={item.file}>
              {item.file}
            </div>
            <div className="card-date">{new Date(item.ctime).toLocaleString()}</div>
          </div>
          <div className="card-actions">
            <button className="btn small" onClick={() => void window.api.libraryOpen(item.file)}>
              Edit
            </button>
            <button className="btn small" onClick={() => void window.api.libraryReveal(item.file)}>
              Folder
            </button>
            <button
              className="btn small danger"
              onClick={() => void window.api.libraryDelete(item.file)}
            >
              Delete
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
