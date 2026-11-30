import { app } from 'electron'
import { exec } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import type { OcrResult } from '../shared/types'
import { getSettings } from './settings'

const execAsync = promisify(exec)

/**
 * AI text recognition: sends an image region to the configured LLM provider
 * (Anthropic Claude or OpenAI) and returns the extracted text. Runs in the
 * main process so the renderer never sees the API key and CORS doesn't apply.
 * Deliberately dependency-free (global fetch): the packaged app only ships
 * bundled out/** code.
 */

const DEFAULT_MODELS = { anthropic: 'claude-opus-5', openai: 'gpt-4o-mini' } as const

/** Default CLI template: Claude Code in print mode, using the user's existing login. */
const DEFAULT_CLI_COMMAND =
  'claude -p "Extract all text from the image file {image}. ' +
  'Output only the extracted text, preserving line breaks. No commentary."'

interface AnthropicResponse {
  error?: { message?: string }
  stop_reason?: string
  content?: { type: string; text?: string }[]
}

interface OpenAiResponse {
  error?: { message?: string }
  choices?: { message?: { content?: string } }[]
}

const PROMPT =
  'Extract all text from this image. Return only the extracted text, preserving ' +
  'the reading order and using line breaks where the layout suggests them. ' +
  'Do not add commentary, labels or formatting of your own. ' +
  'If the image contains no text, return nothing.'

/**
 * Runs a user-configured CLI (e.g. Claude Code's `claude -p`, already
 * authenticated via its own login) on the image. The image is written into a
 * private temp folder which becomes the working directory; only the relative
 * file name appears on the command line — this keeps non-ASCII characters in
 * the user profile path (e.g. umlauts) out of the shell command.
 */
async function ocrViaCli(template: string, base64: string): Promise<OcrResult> {
  const dir = path.join(app.getPath('temp'), 'palimprint-ocr')
  fs.mkdirSync(dir, { recursive: true })
  const name = `region-${Date.now()}.png`
  fs.writeFileSync(path.join(dir, name), Buffer.from(base64, 'base64'))
  const tpl = template.trim() || DEFAULT_CLI_COMMAND
  const cmd = tpl.includes('{image}') ? tpl.replaceAll('{image}', name) : `${tpl} ${name}`
  try {
    const { stdout } = await execAsync(cmd, {
      cwd: dir,
      timeout: 180_000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true
    })
    return { ok: true, text: stdout.trim() }
  } catch (err) {
    const e = err as { stderr?: string; killed?: boolean; code?: number }
    if (e.killed) return { ok: false, error: 'CLI timed out after 3 minutes.' }
    const detail = e.stderr?.trim().split('\n').slice(-3).join(' ') || `exit code ${e.code}`
    return { ok: false, error: `CLI failed: ${detail}` }
  } finally {
    fs.rmSync(path.join(dir, name), { force: true })
  }
}

export async function ocrImage(dataURL: string): Promise<OcrResult> {
  const { ocr } = getSettings()
  const match = /^data:(image\/[\w+.-]+);base64,(.+)$/.exec(dataURL)
  if (!match) return { ok: false, error: 'Invalid image data.' }
  const [, mediaType, base64] = match

  if (ocr.provider === 'cli') {
    return ocrViaCli(ocr.cliCommand, base64)
  }

  if (!ocr.apiKey) {
    return { ok: false, error: 'No API key configured — set up AI text recognition in Settings.' }
  }
  const model = ocr.model.trim() || DEFAULT_MODELS[ocr.provider]

  try {
    if (ocr.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': ocr.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
                { type: 'text', text: PROMPT }
              ]
            }
          ]
        })
      })
      const json = (await res.json()) as AnthropicResponse
      if (!res.ok) {
        return { ok: false, error: json.error?.message ?? `Anthropic API error (HTTP ${res.status})` }
      }
      // Safety classifiers can decline a request with HTTP 200 — check before reading content.
      if (json.stop_reason === 'refusal') {
        return { ok: false, error: 'The model declined to process this image.' }
      }
      const text = (json.content ?? [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('\n')
      return { ok: true, text }
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ocr.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataURL } },
              { type: 'text', text: PROMPT }
            ]
          }
        ]
      })
    })
    const json = (await res.json()) as OpenAiResponse
    if (!res.ok) {
      return { ok: false, error: json.error?.message ?? `OpenAI API error (HTTP ${res.status})` }
    }
    return { ok: true, text: json.choices?.[0]?.message?.content ?? '' }
  } catch (err) {
    return { ok: false, error: `Request failed: ${String(err)}` }
  }
}
