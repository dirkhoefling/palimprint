import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  clipboard,
  nativeImage,
  shell,
  dialog,
  Notification
} from 'electron'
import type { NativeImage, Rectangle } from 'electron'
import { execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { captureAllDisplays, captureDisplayImage, cursorDisplay } from './capture'
import { applyAutostart, getSettings, saveSettings } from './settings'
import { ocrImage } from './ocr'
import {
  saveToLibrary,
  saveSvgToLibrary,
  backgroundSvg,
  listLibrary,
  libraryThumb,
  libraryPath,
  libraryDir
} from './library'
import type { AppSettings, CaptureAction, CaptureData, CaptureMode, RectSel } from '../shared/types'
import { REPO_URL } from '../shared/constants'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let mainHiddenForCapture = false

type CaptureEntry =
  | { kind: 'png'; image: NativeImage }
  | { kind: 'svg'; text: string; file?: string }

const captures = new Map<string, CaptureEntry>()
const editorDirty = new Map<number, boolean>()

interface RegionSession {
  id: string
  displays: { bounds: Rectangle; image: NativeImage | null }[]
  windows: BrowserWindow[]
  action: CaptureAction
  capturePromise: Promise<void>
  focusIdx: number
}
const regionSessions = new Map<string, RegionSession>()

const preloadPath = path.join(__dirname, '../preload/index.js')

function resourcesDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'resources')
    : path.join(app.getAppPath(), 'resources')
}

function wireDiagnostics(win: BrowserWindow, label: string): void {
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) console.log(`[renderer:${label}] ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[renderer:${label}] process gone: ${details.reason}`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[renderer:${label}] failed to load ${url}: ${code} ${desc}`)
  })
}

function loadRoute(win: BrowserWindow, route: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(`${devUrl}#${route}`)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: route })
  }
}

// Passed by the autostart entry (login item / .desktop file): start in the
// tray without showing the main window.
const startHidden = process.argv.includes('--hidden')

function createMainWindow(showWhenReady = true): void {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 880,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    title: 'Palimprint',
    backgroundColor: '#111318',
    webPreferences: { preload: preloadPath, sandbox: false }
  })
  wireDiagnostics(mainWindow, 'main')
  loadRoute(mainWindow, '/')
  mainWindow.webContents.on('did-finish-load', () => console.log('[main] renderer loaded'))
  mainWindow.once('ready-to-show', () => {
    console.log('[main] ready-to-show')
    if (showWhenReady) mainWindow?.show()
  })
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
  } else {
    mainWindow.show()
    mainWindow.focus()
  }
}

function notifyLibraryChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('library-changed')
  }
}

// ---------------------------------------------------------------- capture --

async function triggerCapture(mode: CaptureMode, action: CaptureAction): Promise<void> {
  console.log(`[main] triggerCapture mode=${mode} action=${action}`)
  if (mode === 'fullscreen') {
    const img = await captureDisplayImage(cursorDisplay())
    if (img) await handleCaptured(img, action)
  } else {
    await startRegionCapture(action)
  }
}

async function startRegionCapture(action: CaptureAction): Promise<void> {
  // Only one region session at a time
  for (const s of regionSessions.values()) closeRegionSession(s)

  const t0 = Date.now()
  const displays = screen.getAllDisplays()
  const cursor = cursorDisplay()
  const session: RegionSession = {
    id: randomUUID(),
    displays: displays.map((d) => ({ bounds: d.bounds, image: null })),
    windows: [],
    action,
    capturePromise: Promise.resolve(),
    focusIdx: Math.max(0, displays.findIndex((d) => d.id === cursor.id))
  }
  // Capture runs concurrently with overlay window creation; overlays stay
  // hidden until their image is painted, so they never appear in the shot.
  session.capturePromise = captureAllDisplays().then((results) => {
    for (const r of results) {
      const idx = displays.findIndex((d) => d.id === r.display.id)
      if (idx >= 0) session.displays[idx].image = r.image
    }
    console.log(`[perf] region capture done in ${Date.now() - t0}ms`)
  })
  regionSessions.set(session.id, session)

  displays.forEach((d, idx) => {
    const win = new BrowserWindow({
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      show: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      backgroundColor: '#000000',
      webPreferences: { preload: preloadPath, sandbox: false }
    })
    // Windows converts the constructor's DIP size with the wrong monitor's
    // DPI when the target display's scale factor differs from the primary's.
    // Re-applying the bounds after creation (the window now lives on the
    // target display, so its scale factor is used) yields the exact bounds;
    // repeat once more because the first call can itself trigger a DPI
    // change that re-scales the window.
    for (let i = 0; i < 2; i++) {
      const b = win.getBounds()
      if (
        b.x !== d.bounds.x ||
        b.y !== d.bounds.y ||
        b.width !== d.bounds.width ||
        b.height !== d.bounds.height
      ) {
        win.setBounds(d.bounds)
      }
    }
    win.setAlwaysOnTop(true, 'screen-saver')
    wireDiagnostics(win, `overlay-${idx}`)
    loadRoute(win, `/overlay/${session.id}/${idx}`)
    win.on('closed', () => {
      const s = regionSessions.get(session.id)
      if (s) {
        s.windows = s.windows.filter((w) => w !== win)
        if (s.windows.length === 0) regionSessions.delete(session.id)
      }
    })
    session.windows.push(win)
  })
}

function closeRegionSession(session: RegionSession): void {
  regionSessions.delete(session.id)
  for (const w of session.windows) {
    if (!w.isDestroyed()) w.destroy()
  }
}

async function handleCaptured(img: NativeImage, action: CaptureAction): Promise<void> {
  if (action === 'editor') {
    // Persist the capture as an editable SVG immediately, so it is never lost
    // if the editor is closed without changes. Later edits overwrite this file.
    const size = img.getSize()
    const svg = backgroundSvg(img.toDataURL(), size.width, size.height)
    const file = saveSvgToLibrary(svg)
    notifyLibraryChanged()
    openEditor({ kind: 'svg', text: svg, file })
  } else {
    const file = saveToLibrary(img)
    if (getSettings().copySilentToClipboard) clipboard.writeImage(img)
    if (Notification.isSupported()) {
      const n = new Notification({
        title: 'Palimprint capture saved',
        body: `Saved as ${file}`,
        icon: path.join(resourcesDir(), 'icon.png')
      })
      n.on('click', () => showMainWindow())
      n.show()
    }
    notifyLibraryChanged()
    if (mainHiddenForCapture) {
      mainHiddenForCapture = false
      showMainWindow()
    }
  }
}

function openEditor(entry: CaptureEntry): void {
  const id = randomUUID()
  captures.set(id, entry)
  const wa = cursorDisplay().workArea
  let size = { width: 1200, height: 800 }
  if (entry.kind === 'png') {
    size = entry.image.getSize()
  } else {
    const m = entry.text.match(/<svg[^>]*\bwidth="(\d+(?:\.\d+)?)"[^>]*\bheight="(\d+(?:\.\d+)?)"/)
    if (m) size = { width: Math.ceil(Number(m[1])), height: Math.ceil(Number(m[2])) }
  }
  const win = new BrowserWindow({
    // Restore size if the user un-maximizes; the window opens maximized.
    width: Math.min(size.width + 80, wa.width),
    height: Math.min(size.height + 200, wa.height),
    minWidth: 720,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    title: 'Palimprint Editor',
    backgroundColor: '#111318',
    webPreferences: { preload: preloadPath, sandbox: false }
  })
  win.maximize()
  win.show()
  wireDiagnostics(win, 'editor')
  loadRoute(win, `/editor/${id}`)
  const wcId = win.webContents.id
  win.on('close', (e) => {
    if (!editorDirty.get(wcId)) return
    e.preventDefault()
    void dialog
      .showMessageBox(win, {
        type: 'question',
        buttons: ['Save', "Don't save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        title: 'Unsaved changes',
        message: 'Save changes to this capture?',
        detail: "Your annotations will be lost if you don't save them."
      })
      .then(({ response }) => {
        if (response === 0) {
          win.webContents.send('editor-request-save')
        } else if (response === 1) {
          editorDirty.delete(wcId)
          win.destroy()
        }
      })
  })
  win.on('closed', () => {
    captures.delete(id)
    editorDirty.delete(wcId)
  })
  mainHiddenForCapture = false
}

// -------------------------------------------------------------------- ipc --

function setupIpc(): void {
  ipcMain.on('editor-dirty', (e, dirty: boolean) => {
    editorDirty.set(e.sender.id, dirty)
  })

  ipcMain.on('editor-save-done', (e, ok: boolean) => {
    if (!ok) return
    editorDirty.delete(e.sender.id)
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win && !win.isDestroyed()) win.destroy()
  })

  ipcMain.handle('get-settings', () => getSettings())

  ipcMain.handle('hotkey-status', () => lastHotkeyResults)

  ipcMain.handle('app-version', () => {
    // Packaged builds carry the commit hash in their package.json (injected by
    // scripts/dist.js via extraMetadata); in dev mode ask git directly.
    let commit = ''
    try {
      commit = app.isPackaged
        ? (JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf-8'))
            .commit ?? '')
        : execSync('git rev-parse --short HEAD', {
            cwd: app.getAppPath(),
            encoding: 'utf-8'
          }).trim()
    } catch {
      // No commit info available — show the bare version.
    }
    return commit ? `${app.getVersion()} (${commit})` : app.getVersion()
  })

  ipcMain.handle('app-is-packaged', () => app.isPackaged)

  ipcMain.handle('open-repo', () => shell.openExternal(REPO_URL))

  ipcMain.handle('ocr-image', (_e, dataURL: string) => ocrImage(dataURL))

  ipcMain.handle('save-settings', (_e, s: AppSettings) => {
    saveSettings(s)
    applyAutostart(s.launchOnStartup)
    return registerHotkeys(s)
  })

  ipcMain.handle('capture-now', async (_e, mode: CaptureMode, action: CaptureAction) => {
    if (mainWindow && mainWindow.isVisible()) {
      mainWindow.hide()
      mainHiddenForCapture = true
      await new Promise((r) => setTimeout(r, 250))
    }
    await triggerCapture(mode, action)
  })

  ipcMain.handle('overlay-data', async (_e, sessionId: string, idx: number) => {
    const s = regionSessions.get(sessionId)
    if (!s) return null
    await s.capturePromise
    const img = s.displays[idx]?.image
    if (!img) return null
    // JPEG for the frozen-screen preview: ~10x faster than PNG at 4K.
    // The final crop is taken from the lossless original, not this preview.
    return { dataURL: `data:image/jpeg;base64,${img.toJPEG(85).toString('base64')}` }
  })

  ipcMain.handle('overlay-ready', (_e, sessionId: string, idx: number) => {
    const s = regionSessions.get(sessionId)
    const win = s?.windows[idx]
    if (s && win && !win.isDestroyed() && !win.isVisible()) {
      const exp = s.displays[idx].bounds
      let b = win.getBounds()
      if (b.x !== exp.x || b.y !== exp.y || b.width !== exp.width || b.height !== exp.height) {
        win.setBounds(exp)
      }
      win.show()
      if (idx === s.focusIdx) win.focus()
      b = win.getBounds()
      console.log(
        `[perf] overlay ${idx} visible bounds=${b.x},${b.y} ${b.width}x${b.height}` +
          ` expected=${exp.x},${exp.y} ${exp.width}x${exp.height}`
      )
    }
  })

  ipcMain.handle('overlay-select', async (_e, sessionId: string, idx: number, rect: RectSel) => {
    const s = regionSessions.get(sessionId)
    if (!s) return
    await s.capturePromise
    const d = s.displays[idx]
    const action = s.action
    closeRegionSession(s)
    if (!d?.image) return
    // Thumbnails can be aspect-fitted, so derive the scale from actual sizes.
    const size = d.image.getSize()
    const sx = size.width / d.bounds.width
    const sy = size.height / d.bounds.height
    const x = Math.max(0, Math.round(rect.x * sx))
    const y = Math.max(0, Math.round(rect.y * sy))
    const w = Math.min(size.width - x, Math.round(rect.width * sx))
    const h = Math.min(size.height - y, Math.round(rect.height * sy))
    if (w < 2 || h < 2) return
    await handleCaptured(d.image.crop({ x, y, width: w, height: h }), action)
  })

  ipcMain.handle('overlay-cancel', (_e, sessionId: string) => {
    const s = regionSessions.get(sessionId)
    if (s) closeRegionSession(s)
    if (mainHiddenForCapture) {
      mainHiddenForCapture = false
      showMainWindow()
    }
  })

  ipcMain.handle('capture-data', (_e, id: string): CaptureData | null => {
    const entry = captures.get(id)
    if (!entry) return null
    return entry.kind === 'png'
      ? { kind: 'png', data: entry.image.toDataURL() }
      : { kind: 'svg', data: entry.text }
  })

  ipcMain.handle('editor-save', (_e, dataURL: string) => {
    const img = nativeImage.createFromDataURL(dataURL)
    const file = saveToLibrary(img)
    notifyLibraryChanged()
    return file
  })

  ipcMain.handle('editor-save-svg', (_e, captureId: string, svg: string) => {
    const entry = captures.get(captureId)
    let file: string
    if (entry?.kind === 'svg' && entry.file) {
      // Re-editing an existing document: overwrite it in place.
      file = entry.file
      fs.writeFileSync(libraryPath(file), svg, 'utf-8')
    } else {
      file = saveSvgToLibrary(svg)
    }
    captures.set(captureId, { kind: 'svg', text: svg, file })
    notifyLibraryChanged()
    return file
  })

  ipcMain.handle('editor-save-as', async (e, payload: { png: string; svg: string }) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const result = await dialog.showSaveDialog(win as BrowserWindow, {
      title: 'Save image as',
      defaultPath: path.join(app.getPath('pictures'), 'Palimprint.svg'),
      filters: [
        { name: 'Editable SVG document', extensions: ['svg'] },
        { name: 'PNG image', extensions: ['png'] }
      ]
    })
    if (result.canceled || !result.filePath) return null
    if (result.filePath.toLowerCase().endsWith('.png')) {
      fs.writeFileSync(result.filePath, nativeImage.createFromDataURL(payload.png).toPNG())
    } else {
      fs.writeFileSync(result.filePath, payload.svg, 'utf-8')
    }
    return result.filePath
  })

  ipcMain.handle('copy-image', (_e, dataURL: string) => {
    clipboard.writeImage(nativeImage.createFromDataURL(dataURL))
  })

  // Native drag-out of a just-saved library file (renderer starts this while
  // the mouse button is still down, so the OS drag session can begin).
  ipcMain.on('editor-drag-file', (e, file: string) => {
    let icon = nativeImage.createFromPath(path.join(resourcesDir(), 'icon.png'))
    if (icon.isEmpty()) {
      // startDrag requires a non-empty icon.
      icon = nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAG0lEQVR4nGNgGAWjYBSMglEwCkbBKBgFwxgAAAWgAAH7FDBpAAAAAElFTkSuQmCC'
      )
    } else {
      icon = icon.resize({ width: 32, height: 32 })
    }
    e.sender.startDrag({ file: libraryPath(file), icon })
  })

  ipcMain.handle('library-list', () => listLibrary())

  ipcMain.handle('library-thumb', (_e, file: string) => libraryThumb(file))

  ipcMain.handle('library-open', (_e, file: string) => {
    if (file.toLowerCase().endsWith('.svg')) {
      const text = fs.readFileSync(libraryPath(file), 'utf-8')
      openEditor({ kind: 'svg', text, file })
      return
    }
    const img = nativeImage.createFromPath(libraryPath(file))
    if (!img.isEmpty()) openEditor({ kind: 'png', image: img })
  })

  ipcMain.handle('library-delete', (_e, file: string) => {
    fs.rmSync(libraryPath(file), { force: true })
    notifyLibraryChanged()
  })

  ipcMain.handle('library-reveal', (_e, file: string) => {
    shell.showItemInFolder(libraryPath(file))
  })
}

// ---------------------------------------------------------------- hotkeys --

let lastHotkeyResults: Record<string, boolean> = {}

function registerHotkeys(settings: AppSettings): Record<string, boolean> {
  globalShortcut.unregisterAll()
  const results: Record<string, boolean> = {}
  for (const hk of settings.hotkeys) {
    if (!hk.accelerator) {
      results[hk.id] = false
      continue
    }
    try {
      results[hk.id] = globalShortcut.register(hk.accelerator, () => {
        void triggerCapture(hk.mode, hk.action)
      })
    } catch {
      results[hk.id] = false
    }
  }
  lastHotkeyResults = results
  return results
}

// ------------------------------------------------------------------- tray --

function createTray(): void {
  const iconPath = path.join(resourcesDir(), 'icon.png')
  let icon = nativeImage.createFromPath(iconPath)
  if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 })
  tray = new Tray(icon)
  tray.setToolTip('Palimprint')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Palimprint', click: () => showMainWindow() },
      { type: 'separator' },
      { label: 'Capture region', click: () => void triggerCapture('region', 'editor') },
      { label: 'Capture full screen', click: () => void triggerCapture('fullscreen', 'editor') },
      { type: 'separator' },
      { label: `Open screenshots folder`, click: () => void shell.openPath(libraryDir()) },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('double-click', () => showMainWindow())
}

// -------------------------------------------------------------- lifecycle --

if (process.env['SCREENPRINT_BARE'] === '1') {
  // Diagnostic mode: window + renderer only, no other main-process features.
  if (process.env['SCREENPRINT_TEST_LOCK'] === '1') {
    console.log('[bare] acquiring single-instance lock…')
    const got = app.requestSingleInstanceLock()
    console.log(`[bare] lock acquired: ${got}`)
  }
  app.whenReady().then(async () => {
    console.log('[bare] ready')
    if (process.env['SCREENPRINT_TEST_CAPTURE'] === '1') {
      console.log('[bare] capturing primary display…')
      const img = await captureDisplayImage(cursorDisplay())
      console.log(`[bare] capture done: ${img ? JSON.stringify(img.getSize()) : 'null'}`)
    }
    if (process.env['SCREENPRINT_TEST_HOTKEYS'] === '1') {
      console.log('[bare] registering hotkeys…')
      const res = registerHotkeys(getSettings())
      console.log(`[bare] hotkeys: ${JSON.stringify(res)}`)
    }
    const win = new BrowserWindow({
      width: 1100,
      height: 720,
      backgroundColor: '#111318',
      webPreferences: { preload: preloadPath, sandbox: false }
    })
    wireDiagnostics(win, 'bare')
    loadRoute(win, '/')
    win.webContents.on('did-finish-load', () => console.log('[bare] loaded'))
  })
} else {
  mainStartup()
}

function mainStartup(): void {
const skip = (name: string): boolean => {
  const v = process.env[`SCREENPRINT_NO_${name}`] === '1'
  if (v) console.log(`[main] ${name} SKIPPED`)
  return v
}
const gotLock = skip('LOCK') ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => showMainWindow())

  app.whenReady().then(() => {
    console.log('[main] app ready')
    if (!skip('APPID')) app.setAppUserModelId('de.dirkhoefling.palimprint')
    if (!skip('MENU') && process.platform !== 'darwin') Menu.setApplicationMenu(null)
    if (!skip('IPC')) setupIpc()
    console.log('[main] ipc ready')
    createMainWindow(!startHidden)
    console.log('[main] main window created')
    if (!skip('TRAY')) createTray()
    console.log('[main] tray done')
    if (!skip('HOTKEYS')) registerHotkeys(getSettings())
    console.log('[main] hotkeys done')
    // Keep the OS login-item registration in sync with the stored setting.
    applyAutostart(getSettings().launchOnStartup)
    if (process.env['SCREENPRINT_AUTOTEST_FULL'] === '1') {
      setTimeout(() => void triggerCapture('fullscreen', 'editor'), 4000)
    }
    if (process.env['SCREENPRINT_AUTOTEST_REGION'] === '1') {
      setTimeout(() => {
        console.log('[autotest] starting region capture')
        void triggerCapture('region', 'editor').then(() => console.log('[autotest] region capture started'))
      }, 4000)
      setTimeout(() => {
        console.log(`[autotest] cancelling ${regionSessions.size} session(s)`)
        for (const s of regionSessions.values()) closeRegionSession(s)
        console.log('[autotest] cancelled')
      }, 12000)
    }
  })

  app.on('activate', () => showMainWindow())

  app.on('before-quit', () => {
    isQuitting = true
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
  })

  app.on('window-all-closed', () => {
    // Keep running in the tray so global hotkeys stay active.
  })
}
}
