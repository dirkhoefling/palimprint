import { useEffect, useState } from 'react'
import type React from 'react'
import type { AppSettings, HotkeyConfig, OcrProvider } from '../../../shared/types'

/** Builds an Electron accelerator string from a keyboard event, or null for pure-modifier presses. */
function acceleratorFromEvent(e: React.KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null

  const mods: string[] = []
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')

  let key: string | null = null
  const code = e.code
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code
  else if (code === 'Space') key = 'Space'
  else if (code === 'PrintScreen') key = 'PrintScreen'
  else if (code === 'Insert') key = 'Insert'
  else if (code === 'Delete') key = 'Delete'
  else if (code === 'Home') key = 'Home'
  else if (code === 'End') key = 'End'
  else if (code === 'PageUp') key = 'PageUp'
  else if (code === 'PageDown') key = 'PageDown'
  else if (/^Arrow(Up|Down|Left|Right)$/.test(code)) key = code.slice(5)
  else if (e.key.length === 1 && /^[\x21-\x7e]$/.test(e.key)) key = e.key.toUpperCase()

  if (!key) return null
  // Bare letters/digits without a modifier would hijack normal typing system-wide.
  const needsModifier = !/^F\d+$/.test(key) && key !== 'PrintScreen'
  if (needsModifier && mods.length === 0) return null
  return [...mods, key].join('+')
}

let idCounter = 0

export default function SettingsView(): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [regResult, setRegResult] = useState<Record<string, boolean>>({})
  const [savedMsg, setSavedMsg] = useState('')
  // Assume packaged until told otherwise, so the dev-only caveat never
  // flashes up in the installed app.
  const [isPackaged, setIsPackaged] = useState(true)

  useEffect(() => {
    void window.api.getSettings().then(setSettings)
    // Optional calls: tolerate a stale preload during dev hot-reload.
    void window.api.hotkeyStatus?.().then(setRegResult)
    void window.api.appIsPackaged?.().then(setIsPackaged)
  }, [])

  if (!settings) return <div className="settings-page">Loading…</div>

  const update = (patch: Partial<AppSettings>): void => {
    setSettings({ ...settings, ...patch })
    setSavedMsg('')
  }

  const updateHotkey = (id: string, patch: Partial<HotkeyConfig>): void => {
    update({
      hotkeys: settings.hotkeys.map((h) => (h.id === id ? { ...h, ...patch } : h))
    })
  }

  const addHotkey = (): void => {
    update({
      hotkeys: [
        ...settings.hotkeys,
        { id: `hk-${Date.now()}-${idCounter++}`, accelerator: '', mode: 'region', action: 'editor' }
      ]
    })
  }

  const removeHotkey = (id: string): void => {
    update({ hotkeys: settings.hotkeys.filter((h) => h.id !== id) })
  }

  /** Warning text for a hotkey that cannot work, or null if it is fine. */
  const hotkeyWarning = (hk: HotkeyConfig): string | null => {
    if (!hk.accelerator) return null
    if (/PrintScreen/i.test(hk.accelerator)) {
      return 'The Print key cannot be used — Windows intercepts it before it reaches the app.'
    }
    if (regResult[hk.id] === false) {
      return 'This hotkey could not be registered (already in use by another app?).'
    }
    return null
  }

  const save = async (): Promise<void> => {
    const result = await window.api.saveSettings(settings)
    setRegResult(result)
    const failed = settings.hotkeys.filter((h) => h.accelerator && !result[h.id])
    setSavedMsg(
      failed.length === 0
        ? 'Settings saved — all hotkeys registered.'
        : `Settings saved, but ${failed.length} hotkey(s) could not be registered (already in use by another app?).`
    )
  }

  return (
    <div className="settings-page">
      <section>
        <h2>Capture hotkeys</h2>
        <p className="settings-hint">
          Click a hotkey field, then press the key combination. Each hotkey defines what is
          captured (region or full screen) and what happens next (open the editor, or save
          silently to the library &amp; clipboard). Note: the Print key (PrintScreen) cannot be
          used — Windows reserves it for its own screenshot handling and never delivers it to
          other apps.
        </p>
        <div className="hotkey-table">
          <div className="hotkey-row hotkey-head">
            <div>Shortcut</div>
            <div>Capture</div>
            <div>Then</div>
            <div />
          </div>
          {settings.hotkeys.map((hk) => (
            <div className="hotkey-row" key={hk.id}>
              <div className="hotkey-cell">
                <input
                  className={
                    'hotkey-input' +
                    (hk.accelerator && regResult[hk.id] === false ? ' hotkey-failed' : '')
                  }
                  readOnly
                  value={hk.accelerator}
                  placeholder="Click, then press keys…"
                  onKeyDown={(e) => {
                    e.preventDefault()
                    const acc = acceleratorFromEvent(e)
                    if (acc) updateHotkey(hk.id, { accelerator: acc })
                  }}
                  onKeyUp={(e) => {
                    // PrintScreen never fires keydown on Windows, only keyup.
                    if (e.code !== 'PrintScreen') return
                    e.preventDefault()
                    const acc = acceleratorFromEvent(e)
                    if (acc) updateHotkey(hk.id, { accelerator: acc })
                  }}
                />
                {hotkeyWarning(hk) && (
                  <span className="hotkey-warn" title={hotkeyWarning(hk) ?? undefined}>
                    ⚠
                  </span>
                )}
              </div>
              <div>
                <select
                  value={hk.mode}
                  onChange={(e) =>
                    updateHotkey(hk.id, { mode: e.target.value as HotkeyConfig['mode'] })
                  }
                >
                  <option value="region">Region</option>
                  <option value="fullscreen">Full screen</option>
                </select>
              </div>
              <div>
                <select
                  value={hk.action}
                  onChange={(e) =>
                    updateHotkey(hk.id, { action: e.target.value as HotkeyConfig['action'] })
                  }
                >
                  <option value="editor">Open editor</option>
                  <option value="silent">Save silently</option>
                </select>
              </div>
              <div>
                <button className="btn small danger" onClick={() => removeHotkey(hk.id)}>
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
        <button className="btn" onClick={addHotkey}>
          + Add hotkey
        </button>
      </section>

      <section>
        <h2>Behaviour</h2>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.copySilentToClipboard}
            onChange={(e) => update({ copySilentToClipboard: e.target.checked })}
          />
          Copy silent captures to the clipboard as well
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.launchOnStartup}
            onChange={(e) => update({ launchOnStartup: e.target.checked })}
          />
          Start Palimprint automatically when you log in (starts hidden in the tray
          {isPackaged ? '' : '; takes effect in the installed app, not in dev mode'})
        </label>
      </section>

      <section>
        <h2>AI text recognition (OCR)</h2>
        <p className="settings-hint">
          Used by the editor&apos;s &quot;Extract text&quot; tool: the selected part of the image is
          sent to the configured AI, which returns the recognized text. Only the region you select
          is transmitted. &quot;Local CLI&quot; runs an installed, already-signed-in tool (e.g.
          Claude Code) instead — no API key needed.
        </p>
        <div className="ocr-grid">
          <label>
            Provider
            <select
              value={settings.ocr.provider}
              onChange={(e) =>
                update({ ocr: { ...settings.ocr, provider: e.target.value as OcrProvider } })
              }
            >
              <option value="anthropic">Claude (Anthropic API)</option>
              <option value="openai">OpenAI (API)</option>
              <option value="cli">Local CLI (e.g. Claude Code)</option>
            </select>
          </label>
          {settings.ocr.provider !== 'cli' && (
            <>
              <label>
                API key
                <input
                  type="password"
                  value={settings.ocr.apiKey}
                  placeholder={settings.ocr.provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
                  onChange={(e) => update({ ocr: { ...settings.ocr, apiKey: e.target.value } })}
                />
              </label>
              <label>
                Model (optional)
                <input
                  type="text"
                  value={settings.ocr.model}
                  placeholder={
                    settings.ocr.provider === 'anthropic' ? 'claude-opus-5' : 'gpt-4o-mini'
                  }
                  onChange={(e) => update({ ocr: { ...settings.ocr, model: e.target.value } })}
                />
              </label>
            </>
          )}
          {settings.ocr.provider === 'cli' && (
            <label className="ocr-cli">
              Command (optional — {'{image}'} is replaced with the image file name)
              <input
                type="text"
                value={settings.ocr.cliCommand}
                placeholder='claude -p "Extract all text from the image file {image}. Output only the extracted text, preserving line breaks. No commentary."'
                onChange={(e) => update({ ocr: { ...settings.ocr, cliCommand: e.target.value } })}
              />
            </label>
          )}
        </div>
      </section>

      <div className="settings-footer">
        <button className="btn primary" onClick={() => void save()}>
          Save settings
        </button>
        {savedMsg && <span className="settings-saved">{savedMsg}</span>}
      </div>
    </div>
  )
}
