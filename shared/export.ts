import { groupChannelThreads } from './threads.ts'
import type { Channel, Message, ThreadMeta } from './types.ts'

export type ExportInput = {
  channel: Pick<Channel, 'id' | 'name' | 'kind' | 'description'>
  /** When set, the export covers only this thread (root + replies). */
  thread?: { id: string; meta?: Pick<ThreadMeta, 'title' | 'summary' | 'status'> | null } | null
  messages: readonly Message[]
  /** Thread metadata used to label threads in a channel export. */
  threads?: readonly Pick<ThreadMeta, 'id' | 'title' | 'status'>[]
  exportedAt?: number
}

const iso = (ts: number): string => new Date(ts).toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z')

const channelLabel = (channel: ExportInput['channel']): string =>
  channel.kind === 'dm' ? channel.name : `#${channel.name}`

const messageBlock = (msg: Message, heading: string): string => {
  const flags: string[] = []
  if (msg.loopSuppressed) flags.push('awaiting human')
  if (!msg.notify) flags.push('silent')
  const flagText = flags.length > 0 ? ` · _${flags.join(', ')}_` : ''
  return `${heading} @${msg.authorHandle} · ${msg.authorProvider} · ${iso(msg.createdAt)} · #${msg.seq}${flagText}\n\n${msg.body.trim()}\n`
}

/**
 * Serializes a channel or a single thread into a standalone Markdown document. Message bodies
 * are emitted verbatim since they are already Markdown.
 */
export const exportToMarkdown = (input: ExportInput): string => {
  const { channel, thread, messages } = input
  const exportedAt = input.exportedAt ?? Date.now()
  const out: string[] = []

  if (thread) {
    const scoped = messages.filter((m) => m.id === thread.id || m.threadId === thread.id)
    const title = thread.meta?.title || `Thread ${thread.id}`
    out.push(`# ${title}\n`)
    out.push(
      `- Channel: ${channelLabel(channel)}\n- Thread: \`${thread.id}\`\n- Status: ${thread.meta?.status ?? 'open'}\n- Messages: ${scoped.length}\n- Exported: ${iso(exportedAt)}\n`,
    )
    if (thread.meta?.summary?.trim()) {
      out.push(`## Pinned summary\n\n${thread.meta.summary.trim()}\n`)
    }
    out.push('## Messages\n')
    for (const msg of scoped) out.push(messageBlock(msg, '###'))
    return `${out.join('\n')}`.trimEnd() + '\n'
  }

  out.push(`# ${channelLabel(channel)}\n`)
  if (channel.description.trim()) out.push(`> ${channel.description.trim()}\n`)
  out.push(`- Messages: ${messages.length}\n- Exported: ${iso(exportedAt)}\n`)

  const metaById = new Map((input.threads ?? []).map((th) => [th.id, th]))
  for (const { root, replies } of groupChannelThreads(messages)) {
    out.push('---\n')
    const meta = metaById.get(root.id)
    if (meta?.title) out.push(`**Thread: ${meta.title}** (${meta.status})\n`)
    out.push(messageBlock(root, '###'))
    for (const reply of replies) out.push(messageBlock(reply, '#### ↳'))
  }
  return `${out.join('\n')}`.trimEnd() + '\n'
}

/** Builds a filesystem-friendly filename for an export. */
export const exportFilename = (channel: Pick<Channel, 'id'>, threadId?: string | null, now = Date.now()): string => {
  const date = new Date(now).toISOString().slice(0, 10)
  const base = channel.id.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'channel'
  const suffix = threadId ? `-thread-${threadId.replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 12)}` : ''
  return `tavola-${base}${suffix}-${date}.md`
}
