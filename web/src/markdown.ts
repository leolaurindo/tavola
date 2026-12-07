import { marked } from 'marked'

const escapeHtml = (raw: string): string =>
  raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

/**
 * Renders untrusted Markdown safely by escaping raw HTML before parsing, then highlights
 * `@handle` mentions outside `<code>` and `<pre>` tags.
 */
export const renderMarkdown = (raw: string): string => {
  const html = marked.parse(escapeHtml(raw), { async: false, breaks: true, gfm: true }) as string
  const parts = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/g)
  return parts
    .map((part) => {
      if (part.startsWith('<')) return part
      return part.replace(
        /(^|[^a-zA-Z0-9_/.])@([a-zA-Z][a-zA-Z0-9_-]{0,31})(?![a-zA-Z0-9_/-])/g,
        '$1<span class="mention">@$2</span>',
      )
    })
    .join('')
}
