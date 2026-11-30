import { useEffect, useState } from 'react'
import type React from 'react'
import LibraryView from './LibraryView'
import SettingsView from './SettingsView'
import AboutView from './AboutView'

export default function MainView(): React.JSX.Element {
  const [tab, setTab] = useState<'library' | 'settings' | 'about'>('library')

  useEffect(() => {
    document.title = 'Palimprint'
  }, [])

  return (
    <div className="app-root">
      <header className="app-header">
        <div className="app-brand">
          <span className="app-logo">◉</span> Palimprint
        </div>
        <nav className="app-tabs">
          <button
            className={tab === 'library' ? 'tab active' : 'tab'}
            onClick={() => setTab('library')}
          >
            Library
          </button>
          <button
            className={tab === 'settings' ? 'tab active' : 'tab'}
            onClick={() => setTab('settings')}
          >
            Hotkeys &amp; Settings
          </button>
          <button
            className={tab === 'about' ? 'tab active' : 'tab'}
            onClick={() => setTab('about')}
          >
            About
          </button>
        </nav>
        <div className="app-header-actions">
          <button
            className="btn primary"
            onClick={() => void window.api.captureNow('region', 'editor')}
            title="Capture a screen region and open it in the editor"
          >
            ⬚ Capture region
          </button>
          <button
            className="btn"
            onClick={() => void window.api.captureNow('fullscreen', 'editor')}
            title="Capture the full screen and open it in the editor"
          >
            🖵 Full screen
          </button>
        </div>
      </header>
      <main className="app-main">
        {tab === 'library' ? <LibraryView /> : tab === 'settings' ? <SettingsView /> : <AboutView />}
      </main>
    </div>
  )
}
