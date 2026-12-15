import { S } from './style.ts'
import type { Line, Seg } from './text.ts'

/**
 * Minimal Markdown → styled lines for chat bodies: fenced code, headings, bullets, quotes,
 * inline code, bold, links and `@mentions`. Unwrapped — the view wraps to the pane width.
 */

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\([^)\s]+\))|((?:^|(?<=[^a-zA-Z0-9_/.]))@[a-zA-Z][a-zA-Z0-9_-]{0,31})/g

export const inline = (text: string, base = ''): Seg[] => {
  const out: Seg[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: text.slice(last, at), style: base })
    const [token] = m
    if (m[1]) out.push({ text: token.slice(1, -1), style: S.code })
    else if (m[2]) out.push({ text: token.slice(2, -2), style: S.bold + base })
    else if (m[3]) {
      const close = token.indexOf('](')
      out.push({ text: token.slice(1, close), style: S.link })
      out.push({ text: ` (${token.slice(close + 2, -1)})`, style: S.dim })
    } else out.push({ text: token, style: S.mention })
    last = at + token.length
  }
  if (last < text.length) out.push({ text: text.slice(last), style: base })
  return out
}

export const renderMarkdown = (body: string): Line[] => {
  const lines: Line[] = []
  let inFence = false
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      lines.push([{ text: '▏ ', style: S.gutter }, { text: raw, style: S.codeBlock }])
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw)
    if (heading) {
      lines.push(inline(heading[2]!, S.bold))
      continue
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(raw)
    if (bullet) {
      lines.push([{ text: `${bullet[1]}• `, style: S.dim }, ...inline(bullet[2]!)])
      continue
    }
    const quote = /^>\s?(.*)$/.exec(raw)
    if (quote) {
      lines.push([{ text: '│ ', style: S.gutter }, ...inline(quote[1]!, S.italic)])
      continue
    }
    lines.push(inline(raw))
  }
  while (lines.length > 1 && lines[lines.length - 1]!.every((s) => s.text.trim() === '')) lines.pop()
  return lines
}
