import { useEffect, useState } from 'react'
import type React from 'react'
import {
  APP_AUTHOR,
  APP_LICENSE,
  APP_LICENSE_TEXT,
  APP_VERSION,
  OSS_LICENSES
} from '../licenses'
import { REPO_URL } from '../../../shared/constants'

function envVersion(pattern: RegExp): string {
  return pattern.exec(navigator.userAgent)?.[1] ?? '?'
}

export default function AboutView(): React.JSX.Element {
  const [expanded, setExpanded] = useState<string | null>(null)
  // Real runtime version: packaged builds carry <major>.<minor>.<commit count>
  // (injected at package time), which the static APP_VERSION cannot know.
  const [version, setVersion] = useState(APP_VERSION)

  useEffect(() => {
    void window.api.appVersion?.().then(setVersion)
  }, [])

  const electronVersion = envVersion(/Electron\/([\d.]+)/)
  const chromeVersion = envVersion(/Chrome\/([\d.]+)/)

  const renderGroup = (runtime: boolean, title: string): React.JSX.Element => (
    <>
      <div className="oss-group">{title}</div>
      {OSS_LICENSES.filter((l) => l.runtime === runtime).map((l) => (
        <div key={l.name} className="oss-entry">
          <button
            className={'oss-row' + (expanded === l.name ? ' open' : '')}
            onClick={() => setExpanded(expanded === l.name ? null : l.name)}
            title="Show license and copyright text"
          >
            <span className="oss-name">{l.name}</span>
            <span className="oss-version">{l.version}</span>
            <span className="oss-license">{l.license}</span>
            <span className="oss-chevron">{expanded === l.name ? '▾' : '▸'}</span>
          </button>
          {expanded === l.name && <pre className="oss-text">{l.text}</pre>}
        </div>
      ))}
    </>
  )

  return (
    <div className="about-page">
      <div className="about-hero">
        <span className="about-logo">◉</span>
        <div>
          <h1>Palimprint</h1>
          <p className="about-tagline">
            Hotkey-driven screenshot capture and annotation with editable SVG documents
          </p>
        </div>
      </div>

      <section>
        <p>
          Version {version} · © 2026 {APP_AUTHOR} ·{' '}
          <button
            className="link-btn"
            onClick={() => setExpanded(expanded === '__app__' ? null : '__app__')}
            title="Show the full license text"
          >
            {APP_LICENSE} license {expanded === '__app__' ? '▾' : '▸'}
          </button>
        </p>
        {expanded === '__app__' && <pre className="oss-text app-license">{APP_LICENSE_TEXT}</pre>}
        <p>
          Source code and releases:{' '}
          <button
            className="link-btn"
            onClick={() => void window.api.openRepo()}
            title="Open in your browser"
          >
            {REPO_URL.replace(/^https:\/\//, '')}
          </button>
        </p>
        <p className="settings-hint">
          Running on Electron {electronVersion} (Chromium {chromeVersion})
        </p>
      </section>

      <section>
        <h2>Open source software</h2>
        <p className="settings-hint">
          Palimprint is built on the following open source projects. Click an entry to view its
          license and copyright text.
        </p>
        <div className="oss-list">
          {renderGroup(true, 'Shipped with the app')}
          {renderGroup(false, 'Build tools')}
        </div>
      </section>
    </div>
  )
}
