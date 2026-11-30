import type { TextRun } from './editor-types'

interface RunStyle {
  bold: boolean
  italic: boolean
  underline: boolean
}

const esc = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Runs → HTML for the contenteditable bubble editor (<b>/<i>/<u>, <br>). */
export function runsToHtml(runs: TextRun[]): string {
  return runs
    .map((r) => {
      let h = esc(r.text).replace(/\n/g, '<br>')
      if (r.underline) h = `<u>${h}</u>`
      if (r.italic) h = `<i>${h}</i>`
      if (r.bold) h = `<b>${h}</b>`
      return h
    })
    .join('')
}

/**
 * Contenteditable DOM → runs. Reads tag and inline-style formatting (what
 * execCommand and pasted HTML produce); <br> and block elements become
 * newlines. Adjacent same-style pieces are merged.
 */
export function htmlToRuns(root: HTMLElement): TextRun[] {
  const runs: TextRun[] = []
  const push = (text: string, st: RunStyle): void => {
    if (!text) return
    const last = runs[runs.length - 1]
    if (last && !!last.bold === st.bold && !!last.italic === st.italic && !!last.underline === st.underline) {
      last.text += text
      return
    }
    runs.push({
      text,
      ...(st.bold ? { bold: true } : {}),
      ...(st.italic ? { italic: true } : {}),
      ...(st.underline ? { underline: true } : {})
    })
  }
  const endsWithBreak = (): boolean => !runs.length || runs[runs.length - 1].text.endsWith('\n')
  const walk = (node: Node, st: RunStyle): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.nodeValue ?? '').replace(/ /g, ' ').replace(/\r/g, ''), st)
      return
    }
    if (!(node instanceof HTMLElement)) return
    const tag = node.tagName
    if (tag === 'BR') {
      push('\n', st)
      return
    }
    const cs = node.style
    const next: RunStyle = {
      bold: st.bold || tag === 'B' || tag === 'STRONG' || /^(bold|bolder|[6-9]00)$/.test(cs.fontWeight),
      italic: st.italic || tag === 'I' || tag === 'EM' || cs.fontStyle === 'italic',
      underline:
        st.underline || tag === 'U' ||
        cs.textDecoration.includes('underline') || cs.textDecorationLine.includes('underline')
    }
    const block = tag === 'DIV' || tag === 'P' || tag === 'LI'
    if (block && node !== root && !endsWithBreak()) push('\n', st)
    node.childNodes.forEach((c) => walk(c, next))
  }
  walk(root, { bold: false, italic: false, underline: false })
  return runs
}

/** Drops trailing whitespace/blank lines (and then-empty runs) at the end. */
export function trimRunsEnd(runs: TextRun[]): TextRun[] {
  const out = runs.map((r) => ({ ...r }))
  while (out.length) {
    const last = out[out.length - 1]
    last.text = last.text.replace(/\s+$/, '')
    if (last.text) break
    out.pop()
  }
  return out
}
