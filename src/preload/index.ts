import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AppSettings, CaptureAction, CaptureMode, RectSel } from '../shared/types'

const api: Api = {
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s: AppSettings) => ipcRenderer.invoke('save-settings', s),
  hotkeyStatus: () => ipcRenderer.invoke('hotkey-status'),
  appVersion: () => ipcRenderer.invoke('app-version'),
  appIsPackaged: () => ipcRenderer.invoke('app-is-packaged'),
  openRepo: () => ipcRenderer.invoke('open-repo'),
  captureNow: (mode: CaptureMode, action: CaptureAction) =>
    ipcRenderer.invoke('capture-now', mode, action),
  overlayData: (sessionId: string, idx: number) =>
    ipcRenderer.invoke('overlay-data', sessionId, idx),
  overlayReady: (sessionId: string, idx: number) =>
    ipcRenderer.invoke('overlay-ready', sessionId, idx),
  overlaySelect: (sessionId: string, idx: number, rect: RectSel) =>
    ipcRenderer.invoke('overlay-select', sessionId, idx, rect),
  overlayCancel: (sessionId: string) => ipcRenderer.invoke('overlay-cancel', sessionId),
  captureData: (id: string) => ipcRenderer.invoke('capture-data', id),
  editorSetDirty: (dirty: boolean) => ipcRenderer.send('editor-dirty', dirty),
  onEditorRequestSave: (cb: () => void) => {
    ipcRenderer.on('editor-request-save', () => cb())
  },
  editorSaveDone: (ok: boolean) => ipcRenderer.send('editor-save-done', ok),
  editorSave: (dataURL: string) => ipcRenderer.invoke('editor-save', dataURL),
  editorSaveSvg: (captureId: string, svg: string) =>
    ipcRenderer.invoke('editor-save-svg', captureId, svg),
  editorSaveAs: (payload: { png: string; svg: string }) =>
    ipcRenderer.invoke('editor-save-as', payload),
  copyImage: (dataURL: string) => ipcRenderer.invoke('copy-image', dataURL),
  editorDragFile: (file: string) => ipcRenderer.send('editor-drag-file', file),
  ocrImage: (dataURL: string) => ipcRenderer.invoke('ocr-image', dataURL),
  libraryList: () => ipcRenderer.invoke('library-list'),
  libraryThumb: (file: string) => ipcRenderer.invoke('library-thumb', file),
  libraryOpen: (file: string) => ipcRenderer.invoke('library-open', file),
  libraryDelete: (file: string) => ipcRenderer.invoke('library-delete', file),
  libraryReveal: (file: string) => ipcRenderer.invoke('library-reveal', file),
  onLibraryChanged: (cb: () => void) => {
    ipcRenderer.on('library-changed', () => cb())
  }
}

contextBridge.exposeInMainWorld('api', api)
