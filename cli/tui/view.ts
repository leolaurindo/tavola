import { groupChannelThreads } from '../../shared/threads.ts'
import type { Actor, Message } from '../../shared/types.ts'
import type { Editor } from './editor.ts'
import { renderMarkdown } from './markdown.ts'
import type { Store } from './store.ts'
import { providerStyle, S } from './style.ts'
import { fit, graphemes, graphemeWidth, type Line, lineWidth, strWidth, truncate, wrap } from './text.ts'

export type Ui = {
  channelId: string | null
  threadId: string | null
  /** Rows scrolled up from the bottom of the message pane. */
  scroll: number
  /** Message id highlighted in selection mode, or null when typing. */
  selected: string | null
  connected: boolean
  help: boolean
  notice: { text: string; style: string } | null
  me: string
}

type Row = { line: Line; msgId?: string }

export type Frame = {
  lines: Line[]
  cursor: { row: number; col: number } | null
  /** Selectable message ids in display order (for ↑/↓ in selection mode). */
  selectable: string[]
  /** True when the pane shows the oldest loaded row (time to fetch older history). */
  atTop: boolean
}

const REPLIES_PREVIEW = 2
const SIDEBAR_MIN_COLS = 70

const HELP: readonly string[] = [
  '**Keys**',
  '- `Enter` send · `Tab` complete @handle · `Ctrl+W` / `Ctrl+U` / `Ctrl+K` delete word / to start / to end',
  '- `Ctrl+N` / `Ctrl+P` next / previous channel · `PgUp` / `PgDn` scroll',
  '- `↑` on an empty composer selects messages; then `↑` / `↓` move, `Enter` opens the thread, `Esc` cancels',
  '- `Esc` leaves a thread · `Ctrl+L` redraw · `Ctrl+C` quit',
  '',
  '**Commands**',
  '- `/c <channel>` switch channel · `/dm <handle> <message>` direct message',
  '- `/resolve` · `/reopen` the open thread · `/help` toggle this help · `/quit`',
]

// Hand-formatted on purpose: toLocaleDateString() pulls ~8 MB of ICU locale data into RSS.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtTime = (ts: number): string => {
  const d = new Date(ts)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return d.toDateString() === new Date().toDateString() ? hm : `${MONTHS[d.getMonth()]} ${d.getDate()} ${hm}`
}

/** Wrapped body lines per (message, width), so keystrokes don't re-wrap the whole history. */
const bodyCache = new Map<string, { key: string; lines: Line[] }>()
const bodyLines = (m: Message, width: number): Line[] => {
  const key = `${width}|${m.body.length}`
  const hit = bodyCache.get(m.id)
  if (hit && hit.key === key) return hit.lines
  const lines = renderMarkdown(m.body).flatMap((l) => wrap(l, width))
  if (bodyCache.size > 5000) bodyCache.clear()
  bodyCache.set(m.id, { key, lines })
  return lines
}

const messageRows = (m: Message, width: number, indent: number, extra: Line = []): Row[] => {
  const pad = { text: ' '.repeat(indent), style: '' }
  const header: Line = [
    pad,
    { text: `@${m.authorHandle}`, style: providerStyle(m.authorProvider) },
    { text: `  ${m.authorProvider === 'human' ? 'human' : m.authorProvider} · ${fmtTime(m.createdAt)}`, style: S.dim },
    ...extra,
  ]
  if (m.loopSuppressed) header.push({ text: '  ⏸ agents paused (anti-loop)', style: S.warn })
  const rows: Row[] = [{ line: header, msgId: m.id }]
  for (const l of bodyLines(m, Math.max(10, width - indent))) rows.push({ line: [pad, ...l], msgId: m.id })
  return rows
}

const buildRows = (store: Store, ui: Ui, width: number): Row[] => {
  if (ui.help) return HELP.flatMap((l) => renderMarkdown(l).flatMap((x) => wrap(x, width))).map((line) => ({ line }))
  if (!ui.channelId) return [{ line: [{ text: 'No channels yet — waiting for the board…', style: S.dim }] }]
  const all = store.messages.get(ui.channelId) ?? []
  const rows: Row[] = []
  const blank = (): Row => ({ line: [] })

  if (store.hasOlder.get(ui.channelId)) rows.push({ line: [{ text: '  ↑ older messages (scroll up to load)', style: S.dim }] })

  if (ui.threadId) {
    const meta = store.threads.get(ui.threadId)
    if (meta?.summary) {
      rows.push({ line: [{ text: 'Summary', style: S.section }] })
      for (const l of renderMarkdown(meta.summary)) for (const w of wrap(l, width)) rows.push({ line: w })
      rows.push(blank())
    }
    for (const m of all.filter((x) => x.id === ui.threadId || x.threadId === ui.threadId)) {
      rows.push(...messageRows(m, width, m.id === ui.threadId ? 0 : 2), blank())
    }
    if (!all.some((x) => x.id === ui.threadId)) rows.push({ line: [{ text: 'Loading thread…', style: S.dim }] })
    return rows
  }

  for (const group of groupChannelThreads(all)) {
    const meta = store.threads.get(group.root.id)
    const extra: Line = []
    if (group.replies.length > 0 || meta) {
      extra.push({ text: `  ◆ ${meta?.title || 'thread'}`, style: S.bold })
      if (meta?.status === 'resolved') extra.push({ text: ' ✓ resolved', style: S.ok })
    }
    rows.push(...messageRows(group.root, width, 0, extra))
    const hidden = group.replies.length - REPLIES_PREVIEW
    if (hidden > 0) {
      rows.push({
        line: [{ text: `  ↳ ${hidden} earlier repl${hidden === 1 ? 'y' : 'ies'} — select & Enter to open`, style: S.dim }],
        msgId: group.root.id,
      })
    }
    for (const r of group.replies.slice(-REPLIES_PREVIEW)) rows.push(...messageRows(r, width, 2))
    rows.push(blank())
  }
  if (all.length === 0) rows.push({ line: [{ text: 'No messages yet. Say hi!', style: S.dim }] })
  return rows
}

const presence = (a: Actor): Line => {
  const mark =
    a.presence === 'dropped'
      ? { text: '⚠ ', style: S.error }
      : a.presence === 'listening'
        ? { text: '● ', style: S.ok }
        : a.presence === 'active'
          ? { text: '● ', style: S.warn }
          : { text: '○ ', style: S.dim }
  return [mark, { text: a.handle, style: providerStyle(a.provider) }]
}

const buildSidebar = (store: Store, ui: Ui, width: number, height: number): Line[] => {
  const out: Line[] = [[{ text: 'CHANNELS', style: S.section }]]
  let dmHeader = false
  for (const item of store.sidebar()) {
    if (item.kind === 'dm' && !dmHeader) {
      out.push([], [{ text: 'DIRECT', style: S.section }])
      dmHeader = true
    }
    const n = store.unread.get(item.id) ?? 0
    const badge = n > 0 ? ` ${n > 99 ? '99+' : n}` : ''
    const label = fit([{ text: item.label, style: '' }], width - strWidth(badge))
    const active = item.id === ui.channelId
    out.push(
      active
        ? fit([...label, { text: badge, style: '' }], width).map((s) => ({ ...s, style: S.activeItem }))
        : [...label, { text: badge, style: S.unread }],
    )
  }
  if (ui.channelId) {
    const members = store.members(ui.channelId, ui.threadId)
    if (members.length > 0) {
      out.push([], [{ text: ui.threadId ? 'IN THREAD' : 'MEMBERS', style: S.section }])
      for (const a of members) out.push(presence(a))
    }
  }
  return out.slice(0, height)
}

const composerLine = (editor: Editor, prompt: Line, width: number): { line: Line; col: number } => {
  const avail = Math.max(1, width - lineWidth(prompt))
  const shown = editor.text.replace(/\n/g, '↵')
  // Scroll horizontally so the caret stays visible.
  const before = graphemes(shown.slice(0, editor.caret))
  let start = before.length
  let used = 0
  while (start > 0 && used + graphemeWidth(before[start - 1]!) < avail) {
    start -= 1
    used += graphemeWidth(before[start]!)
  }
  const visible = before.slice(start).join('') + shown.slice(editor.caret)
  const body = truncate([{ text: visible, style: '' }], avail)
  return { line: [...prompt, ...body], col: lineWidth(prompt) + used }
}

const scopeLabel = (store: Store, ui: Ui): string => {
  if (!ui.channelId) return '—'
  const item = store.sidebar().find((i) => i.id === ui.channelId)
  const base = item?.label.replace(/^# /, '#') ?? ui.channelId
  if (!ui.threadId) return base
  const meta = store.threads.get(ui.threadId)
  return `${base} › ${meta?.title || 'thread'}${meta?.status === 'resolved' ? ' ✓' : ''}`
}

const hints = (ui: Ui): string =>
  ui.selected
    ? '↑/↓ move · Enter open thread · Esc cancel'
    : ui.threadId
      ? 'Esc back · /resolve · /reopen · PgUp/PgDn scroll · /help'
      : 'Ctrl+N/P channels · ↑ select · Tab @complete · /help · Ctrl+C quit'

export const render = (store: Store, ui: Ui, editor: Editor, cols: number, rows: number): Frame => {
  const showSidebar = cols >= SIDEBAR_MIN_COLS
  const sideW = showSidebar ? Math.min(28, Math.floor(cols / 4)) : 0
  // Row layout: [' ' sidebar ' │'] + selection gutter (1) + pane + right margin (1).
  const paneX = showSidebar ? sideW + 3 : 0
  const paneW = Math.max(10, cols - paneX - 2)
  const bodyH = Math.max(1, rows - 3)

  // Header
  const left: Line = [{ text: ' Távola ', style: S.header }, { text: ` ${scopeLabel(store, ui)} `, style: S.header }]
  const right: Line = [
    { text: ui.connected ? ' ● live ' : ' ○ reconnecting… ', style: S.header },
    { text: ` @${ui.me} `, style: S.header },
  ]
  const leftFit = truncate(left, Math.max(0, cols - lineWidth(right)))
  const gap = { text: ' '.repeat(Math.max(0, cols - lineWidth(leftFit) - lineWidth(right))), style: S.header }
  const header = fit([...leftFit, gap, ...right], cols, S.header)

  // Message pane (bottom-anchored)
  const all = buildRows(store, ui, paneW)
  const maxScroll = Math.max(0, all.length - bodyH)
  if (ui.selected) {
    const first = all.findIndex((r) => r.msgId === ui.selected)
    const last = all.findLastIndex((r) => r.msgId === ui.selected)
    if (first !== -1) {
      const top = all.length - bodyH - ui.scroll
      if (first < top) ui.scroll = all.length - bodyH - first
      else if (last >= top + bodyH) ui.scroll = Math.max(0, all.length - 1 - last)
    }
  }
  ui.scroll = Math.max(0, Math.min(ui.scroll, maxScroll))
  const end = all.length - ui.scroll
  const visible = all.slice(Math.max(0, end - bodyH), end)
  const padTop = bodyH - visible.length
  const sidebar = showSidebar ? buildSidebar(store, ui, sideW, bodyH) : []

  const lines: Line[] = [header]
  for (let i = 0; i < bodyH; i += 1) {
    const row = i >= padTop ? visible[i - padTop] : undefined
    const sel = row?.msgId !== undefined && row.msgId === ui.selected
    const gutter = { text: sel ? '▌' : ' ', style: S.mention }
    const pane = fit(row?.line ?? [], paneW)
    const side: Line = showSidebar
      ? [{ text: ' ', style: '' }, ...fit(sidebar[i] ?? [], sideW), { text: ' │', style: S.gutter }]
      : []
    lines.push([...side, gutter, ...(sel ? pane.map((s) => ({ ...s, style: S.selected + s.style })) : pane), { text: ' ', style: '' }])
  }

  // Status + composer
  const notice = ui.notice ?? { text: ui.scroll > 0 ? `↓ ${ui.scroll} rows below · ${hints(ui)}` : hints(ui), style: S.dim }
  lines.push(fit([{ text: ` ${notice.text}`, style: notice.style }], cols))
  const prompt: Line = [{ text: ` ${scopeLabel(store, ui)} `, style: S.dim }, { text: '› ', style: S.bold }]
  const comp = composerLine(editor, prompt, cols - 1)
  lines.push(fit(comp.line, cols))

  return {
    lines: lines.map((l) => fit(l, cols)),
    cursor: ui.selected ? null : { row: rows - 1, col: comp.col },
    selectable: [...new Set(all.filter((r) => r.msgId).map((r) => r.msgId!))],
    atTop: end - bodyH <= 0,
  }
}
