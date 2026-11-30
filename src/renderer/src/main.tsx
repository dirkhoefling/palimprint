import React from 'react'
import ReactDOM from 'react-dom/client'
import MainView from './views/MainView'
import OverlayView from './views/OverlayView'
import EditorView from './views/EditorView'
import './styles.css'

type Route =
  | { name: 'main' }
  | { name: 'overlay'; sessionId: string; idx: number }
  | { name: 'editor'; captureId: string }

function parseHash(): Route {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'overlay' && parts[1]) {
    return { name: 'overlay', sessionId: parts[1], idx: Number(parts[2] ?? 0) }
  }
  if (parts[0] === 'editor' && parts[1]) {
    return { name: 'editor', captureId: parts[1] }
  }
  return { name: 'main' }
}

function Root(): React.JSX.Element {
  const route = parseHash()
  if (route.name === 'overlay') {
    return <OverlayView sessionId={route.sessionId} idx={route.idx} />
  }
  if (route.name === 'editor') {
    return <EditorView captureId={route.captureId} />
  }
  return <MainView />
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)
