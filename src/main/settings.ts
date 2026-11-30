import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings } from '../shared/types'

const DEFAULTS: AppSettings = {
  hotkeys: [
    { id: 'hk-fullscreen', accelerator: 'CommandOrControl+Shift+1', mode: 'fullscreen', action: 'editor' },
    { id: 'hk-region', accelerator: 'CommandOrControl+Shift+2', mode: 'region', action: 'editor' },
    { id: 'hk-region-silent', accelerator: 'CommandOrControl+Shift+3', mode: 'region', action: 'silent' }
  ],
  copySilentToClipboard: true,
  launchOnStartup: false,
  ocr: { provider: 'anthropic', apiKey: '', model: '', cliCommand: '' }
}

let cached: AppSettings | null = null

function settingsFile(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

/**
 * The OCR API key never touches disk in plain text when the OS offers
 * encryption (DPAPI on Windows, Keychain on macOS, the secret service /
 * kwallet on Linux): it is stored as `ocr.apiKeyEnc`, the base64 of
 * safeStorage.encryptString(). Only if no encryption is available does it
 * fall back to the plain `ocr.apiKey` field, so OCR keeps working.
 * Must only be called after app 'ready'.
 */
function encryptKey(key: string): { apiKey?: string; apiKeyEnc?: string } {
  if (!key) return {}
  if (safeStorage.isEncryptionAvailable()) {
    return { apiKeyEnc: safeStorage.encryptString(key).toString('base64') }
  }
  console.warn('[settings] OS encryption unavailable - storing OCR API key unencrypted')
  return { apiKey: key }
}

function decryptKey(enc: string): string {
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch (err) {
    // E.g. settings copied from another user/machine: the key must be re-entered.
    console.warn('[settings] could not decrypt OCR API key:', err)
    return ''
  }
}

export function getSettings(): AppSettings {
  if (cached) return cached
  let migrate = false
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'))
    let apiKey = ''
    if (typeof raw.ocr?.apiKeyEnc === 'string' && raw.ocr.apiKeyEnc) {
      apiKey = decryptKey(raw.ocr.apiKeyEnc)
    } else if (typeof raw.ocr?.apiKey === 'string' && raw.ocr.apiKey) {
      apiKey = raw.ocr.apiKey
      // Plain-text key from an older version: re-save it encrypted.
      migrate = safeStorage.isEncryptionAvailable()
    }
    cached = {
      hotkeys: Array.isArray(raw.hotkeys) ? raw.hotkeys : DEFAULTS.hotkeys,
      copySilentToClipboard: raw.copySilentToClipboard !== false,
      launchOnStartup: raw.launchOnStartup === true,
      ocr: {
        provider: ['openai', 'cli'].includes(raw.ocr?.provider) ? raw.ocr.provider : 'anthropic',
        apiKey,
        model: typeof raw.ocr?.model === 'string' ? raw.ocr.model : '',
        cliCommand: typeof raw.ocr?.cliCommand === 'string' ? raw.ocr.cliCommand : ''
      }
    }
  } catch {
    cached = structuredClone(DEFAULTS)
  }
  if (migrate) saveSettings(cached)
  return cached
}

export function saveSettings(next: AppSettings): void {
  cached = next
  const { apiKey, ...ocrRest } = next.ocr
  const onDisk = { ...next, ocr: { ...ocrRest, ...encryptKey(apiKey) } }
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(onDisk, null, 2), 'utf-8')
}

/**
 * Registers/unregisters the app to start (hidden) at login.
 * Windows and macOS use the OS login-item API; Linux uses an XDG autostart
 * .desktop file. No-op in dev, where it would register the bare Electron
 * binary instead of the installed app.
 */
export function applyAutostart(enabled: boolean): void {
  if (!app.isPackaged) return
  if (process.platform === 'linux') {
    const dir = path.join(app.getPath('home'), '.config', 'autostart')
    const file = path.join(dir, 'palimprint.desktop')
    if (enabled) {
      // For AppImage builds the mounted binary path changes on every run;
      // APPIMAGE points at the persistent image file.
      const exec = process.env['APPIMAGE'] ?? process.execPath
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(
        file,
        '[Desktop Entry]\n' +
          'Type=Application\n' +
          'Name=Palimprint\n' +
          `Exec="${exec}" --hidden\n` +
          'X-GNOME-Autostart-enabled=true\n',
        'utf-8'
      )
    } else {
      fs.rmSync(file, { force: true })
    }
  } else {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: true, // macOS
      args: ['--hidden'] // Windows
    })
  }
}
