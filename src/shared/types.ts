export type CaptureMode = 'fullscreen' | 'region'
export type CaptureAction = 'editor' | 'silent'

export interface HotkeyConfig {
  id: string
  accelerator: string
  mode: CaptureMode
  action: CaptureAction
}

export type OcrProvider = 'anthropic' | 'openai' | 'cli'

export interface OcrSettings {
  provider: OcrProvider
  apiKey: string
  /** Model ID; empty string = use the provider's default model. */
  model: string
  /**
   * For provider 'cli': command template run in a temp folder containing the
   * image; "{image}" is replaced with the image file name. Empty = default
   * (Claude Code: claude -p "…"). Stdout becomes the extracted text.
   */
  cliCommand: string
}

export interface OcrResult {
  ok: boolean
  text?: string
  error?: string
}

export interface AppSettings {
  hotkeys: HotkeyConfig[]
  copySilentToClipboard: boolean
  /** Start the app (hidden in the tray) when the user logs in. */
  launchOnStartup: boolean
  /** AI text recognition (OCR) via Claude or OpenAI. */
  ocr: OcrSettings
}

export interface LibraryItem {
  file: string
  /** Capture time: file creation time, falling back to mtime where unavailable. */
  ctime: number
  size: number
}

export interface RectSel {
  x: number
  y: number
  width: number
  height: number
}

export interface CaptureData {
  kind: 'png' | 'svg'
  /** PNG data URL, or raw SVG source text */
  data: string
}

export interface Api {
  getSettings(): Promise<AppSettings>
  saveSettings(s: AppSettings): Promise<Record<string, boolean>>
  /** Registration outcome of the most recent hotkey registration pass, by hotkey id. */
  hotkeyStatus(): Promise<Record<string, boolean>>
  /** Display version, e.g. "0.1.2 (abc1234)" — <major>.<minor>.<commit count>
   *  plus the short commit hash when available. */
  appVersion(): Promise<string>
  /** True in installed builds, false when running from source (dev mode). */
  appIsPackaged(): Promise<boolean>
  /** Opens the project's GitHub page (REPO_URL) in the default browser. */
  openRepo(): Promise<void>
  captureNow(mode: CaptureMode, action: CaptureAction): Promise<void>
  overlayData(sessionId: string, idx: number): Promise<{ dataURL: string } | null>
  overlayReady(sessionId: string, idx: number): Promise<void>
  overlaySelect(sessionId: string, idx: number, rect: RectSel): Promise<void>
  overlayCancel(sessionId: string): Promise<void>
  captureData(id: string): Promise<CaptureData | null>
  editorSetDirty(dirty: boolean): void
  onEditorRequestSave(cb: () => void): void
  editorSaveDone(ok: boolean): void
  editorSave(dataURL: string): Promise<string>
  editorSaveSvg(captureId: string, svg: string): Promise<string>
  editorSaveAs(payload: { png: string; svg: string }): Promise<string | null>
  copyImage(dataURL: string): Promise<void>
  /** Starts a native OS drag of a library file (call during a dragstart). */
  editorDragFile(file: string): void
  ocrImage(dataURL: string): Promise<OcrResult>
  libraryList(): Promise<LibraryItem[]>
  libraryThumb(file: string): Promise<string | null>
  libraryOpen(file: string): Promise<void>
  libraryDelete(file: string): Promise<void>
  libraryReveal(file: string): Promise<void>
  onLibraryChanged(cb: () => void): void
}
