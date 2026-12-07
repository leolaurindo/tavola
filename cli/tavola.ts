#!/usr/bin/env node
import { resolve } from 'node:path'
import {
  formatWatchNotice,
  isDmChannelId,
  normalizeHandle,
  parseDmActorIds,
  shouldWake,
} from '../shared/protocol.ts'
import type { Actor, BoardEvent, BoardSnapshot, Channel, Message } from '../shared/types.ts'

const BASE_URL = (process.env.TAVOLA_URL ?? `http://127.0.0.1:${process.env.TAVOLA_PORT ?? '4788'}`).replace(/\/$/, '')
const CLI_PATH = resolve(import.meta.dirname, 'tavola.ts')
const MAX_CONTEXT_MESSAGES = 8

type Flags = Record<string, string | boolean>

const parseArgs = (argv: string[]): { command: string; positionals: string[]; flags: Flags } => {
  const command = argv[0] ?? 'help'
  const positionals: string[] = []
  const flags: Flags = {}
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i]!
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next
        i += 1
      } else {
        flags[key] = true
      }
    } else {
      positionals.push(token)
    }
  }
  return { command, positionals, flags }
}

const strFlag = (flags: Flags, name: string): string | undefined => {
  const val = flags[name]
  return typeof val === 'string' ? val : undefined
}

const boolFlag = (flags: Flags, name: string): boolean => flags[name] === true

const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  const payload = (await res.json()) as { ok: boolean; data?: T; error?: string; code?: string }
  if (!payload.ok) {
    const code = payload.code ? ` (${payload.code})` : ''
    throw new Error(`${payload.error ?? `HTTP ${res.status}`}${code}`)
  }
  return payload.data as T
}

const channelMeta = (channelId: string, channels: Map<string, Channel>): Pick<Channel, 'id' | 'kind' | 'dmActorIds'> => {
  const found = channels.get(channelId)
  if (found) return found
  if (isDmChannelId(channelId)) {
    return { id: channelId, kind: 'dm', dmActorIds: parseDmActorIds(channelId) }
  }
  return { id: channelId, kind: 'channel', dmActorIds: [] }
}

/**
 * Fetches recent preceding thread/channel context for the waking messages so the agent
 * usually does not need an extra `read_messages` round-trip after waking up.
 */
const fetchWakeContext = async (
  waking: readonly { message: Message; reason: string }[],
  ambient: readonly Message[],
): Promise<Message[]> => {
  const wakingIds = new Set(waking.map((w) => w.message.id))
  const byId = new Map<string, Message>()

  for (const m of ambient) {
    if (!wakingIds.has(m.id)) byId.set(m.id, m)
  }

  // Gather unique thread or channel scopes from waking messages.
  const fetchedThreads = new Set<string>()
  const fetchedChannels = new Set<string>()

  for (const { message } of waking) {
    if (message.threadId) {
      const key = `${message.channelId}:${message.threadId}`
      if (fetchedThreads.has(key)) continue
      fetchedThreads.add(key)
      try {
        const res = await api<{ messages: Message[] }>(
          `/messages?channel=${encodeURIComponent(message.channelId)}&thread=${encodeURIComponent(message.threadId)}&limit=10`,
        )
        const nonWaking = res.messages.filter((m) => !wakingIds.has(m.id))
        // Keep root + up to 5 most recent replies for concise thread context.
        const root = nonWaking.find((m) => m.id === message.threadId)
        const recent = nonWaking.slice(-5)
        if (root) byId.set(root.id, root)
        for (const m of recent) byId.set(m.id, m)
      } catch {
        // Context enrichment is best-effort; never fail a wake because of it.
      }
    } else if (!fetchedChannels.has(message.channelId)) {
      fetchedChannels.add(message.channelId)
      try {
        const res = await api<{ messages: Message[] }>(
          `/messages?channel=${encodeURIComponent(message.channelId)}&before=${message.seq}&limit=5`,
        )
        for (const m of res.messages) {
          if (!wakingIds.has(m.id)) byId.set(m.id, m)
        }
      } catch {
        // Best-effort context fetch.
      }
    }
  }

  return [...byId.values()]
    .sort((a, b) => a.seq - b.seq)
    .slice(-MAX_CONTEXT_MESSAGES)
}

const persistCursor = async (actorId: string, cursor: number) => {
  try {
    await api('/actors/cursor', {
      method: 'POST',
      body: JSON.stringify({ actorId, cursor }),
    })
  } catch {
    // Cursor persistence is best-effort if daemon is shutting down.
  }
}

/**
 * Watches the Távola SSE stream for a specific `actorId` until a waking message arrives.
 * - Defaults to `--timeout 0` (no timeout, ideal for background tasks; SSE 25s pings keep it alive).
 * - Uses the actor's server-saved cursor when `--after` is omitted (`--after` overrides it).
 * - Debounces message bursts (`--debounce 2000`, `0` to disable) into a single wake.
 * - Includes recent thread/channel context clearly marked `[context]` vs `[woke:*]`.
 */
const runWatch = async (flags: Flags, explicitAfter?: number) => {
  const rawActor = strFlag(flags, 'actor') ?? strFlag(flags, 'as') ?? process.env.TAVOLA_ACTOR
  const actorId = rawActor ? normalizeHandle(rawActor) : null
  if (!actorId) {
    throw new Error('`watch` requires --actor <actorId> (run `tavola join` or MCP `join_table` first).')
  }

  const channelFilter = strFlag(flags, 'channel')
  const watchAll = boolFlag(flags, 'all')
  const asJson = boolFlag(flags, 'json')
  const noContext = boolFlag(flags, 'no-context')
  const afterRaw = strFlag(flags, 'after')
  const timeoutSec = Number.parseInt(strFlag(flags, 'timeout') ?? '0', 10)
  const debounceMs = Math.max(0, Number.parseInt(strFlag(flags, 'debounce') ?? '2000', 10) || 0)
  const maxDebounceMs = debounceMs > 0 ? Math.max(debounceMs * 2, 4000) : 0

  const controller = new AbortController()
  let timedOut = false
  const timer =
    Number.isFinite(timeoutSec) && timeoutSec > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutSec * 1000)
      : null
  timer?.unref()

  const sseParams = new URLSearchParams({ actor: actorId })
  if (channelFilter) sseParams.set('channel', channelFilter)

  // Open SSE BEFORE reading backlog so live presence turns `listening` immediately and no event is missed.
  const sseRes = await fetch(`${BASE_URL}/api/events?${sseParams.toString()}`, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal,
  })
  if (!sseRes.ok || !sseRes.body) {
    throw new Error(`Failed to open SSE stream (HTTP ${sseRes.status})`)
  }

  const snap = await api<BoardSnapshot>('/snapshot')
  const channels = new Map(snap.channels.map((c) => [c.id, c]))
  let selfActor = snap.actors.find((a) => a.id === actorId) ?? null
  if (!selfActor) {
    controller.abort()
    throw new Error(`Actor "${actorId}" is not registered. Call join_table or \`tavola join\` first.`)
  }

  let memberChannelIds = new Set(selfActor.channels.map((m) => m.channelId))
  let cursor =
    explicitAfter !== undefined
      ? explicitAfter
      : afterRaw !== undefined
        ? Number.parseInt(afterRaw, 10)
        : selfActor.lastCursor
  if (!Number.isFinite(cursor) || cursor < 0) cursor = selfActor.lastCursor

  const emitAndExit = async (
    waking: { message: Message; reason: string }[],
    ambient: Message[],
    nextCursor: number,
  ) => {
    if (timer) clearTimeout(timer)
    controller.abort()
    const context = noContext ? [] : await fetchWakeContext(waking, ambient)
    await persistCursor(actorId, nextCursor)
    const handle = selfActor?.handle ?? actorId
    if (asJson) {
      process.stdout.write(
        `${JSON.stringify(
          { status: 'woke', actorId, handle, nextCursor, ambientCount: ambient.length, context, waking },
          null,
          2,
        )}\n`,
      )
    } else {
      process.stdout.write(
        `${formatWatchNotice({
          actorId,
          handle,
          waking,
          context,
          ambientCount: ambient.length,
          nextCursor,
          channelFilter,
          watchAll,
          cliCommand: `node ${CLI_PATH}`,
        })}\n`,
      )
    }
  }

  // 1. Check backlog from cursor (server-saved or explicit `--after`).
  const backlog = await api<{ messages: Message[]; latestSeq: number }>(
    `/messages?after=${cursor}&limit=200`,
  )
  const backlogWaking: { message: Message; reason: string }[] = []
  const backlogAmbient: Message[] = []
  for (const msg of backlog.messages) {
    cursor = Math.max(cursor, msg.seq)
    const meta = channelMeta(msg.channelId, channels)
    const decision = shouldWake(msg, meta, actorId, { channelFilter, watchAll, memberChannelIds })
    if (decision.wake && decision.reason) {
      backlogWaking.push({ message: msg, reason: decision.reason })
    } else if (msg.authorActorId !== actorId && memberChannelIds.has(msg.channelId)) {
      backlogAmbient.push(msg)
    }
  }
  if (backlogWaking.length > 0) {
    await emitAndExit(backlogWaking, backlogAmbient, cursor)
    return
  }

  // 2. Stream live events with optional burst debounce after the first waking message.
  const reader = sseRes.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const pendingWaking: { message: Message; reason: string }[] = []
  const pendingAmbient: Message[] = [...backlogAmbient]
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let maxDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let debounceFinished = false
  let disconnectedReason: string | null = null

  const finishDebounce = () => {
    debounceFinished = true
    if (debounceTimer) clearTimeout(debounceTimer)
    if (maxDebounceTimer) clearTimeout(maxDebounceTimer)
    debounceTimer = null
    maxDebounceTimer = null
    controller.abort()
  }

  const scheduleDebounce = () => {
    if (debounceMs <= 0) {
      finishDebounce()
      return
    }
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(finishDebounce, debounceMs)
    if (!maxDebounceTimer) {
      maxDebounceTimer = setTimeout(finishDebounce, maxDebounceMs)
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let sepIndex = buffer.indexOf('\n\n')
      while (sepIndex !== -1) {
        const frame = buffer.slice(0, sepIndex)
        buffer = buffer.slice(sepIndex + 2)
        sepIndex = buffer.indexOf('\n\n')

        const dataLines = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
        if (dataLines.length === 0) continue

        let event: BoardEvent
        try {
          event = JSON.parse(dataLines.join('\n')) as BoardEvent
        } catch {
          continue
        }

        if (event.type === 'channel.created' || event.type === 'channel.updated') {
          channels.set(event.channel.id, event.channel)
          continue
        }

        if (event.type === 'channel.deleted') {
          channels.delete(event.channelId)
          memberChannelIds.delete(event.channelId)
          continue
        }

        if (event.type === 'actor.disconnected' && event.actorId === actorId) {
          disconnectedReason = event.reason
          controller.abort()
          break
        }

        if (event.type === 'actor.updated' && event.actor.id === actorId) {
          selfActor = event.actor
          memberChannelIds = new Set(event.actor.channels.map((m) => m.channelId))
          continue
        }

        if (event.type === 'message.posted') {
          const msg = event.message
          if (msg.seq <= cursor) continue
          cursor = msg.seq
          const meta = channelMeta(msg.channelId, channels)
          const decision = shouldWake(msg, meta, actorId, { channelFilter, watchAll, memberChannelIds })
          if (decision.wake && decision.reason) {
            pendingWaking.push({ message: msg, reason: decision.reason })
            scheduleDebounce()
            if (debounceFinished) break
          } else if (msg.authorActorId !== actorId && memberChannelIds.has(msg.channelId)) {
            pendingAmbient.push(msg)
            if (pendingWaking.length > 0) scheduleDebounce()
          }
        }
      }
      if (debounceFinished || disconnectedReason !== null) break
    }
  } catch (error) {
    if (!debounceFinished && !timedOut && disconnectedReason === null) {
      throw error
    }
  } finally {
    if (debounceTimer) clearTimeout(debounceTimer)
    if (maxDebounceTimer) clearTimeout(maxDebounceTimer)
  }

  if (disconnectedReason !== null) {
    if (timer) clearTimeout(timer)
    if (asJson) {
      process.stdout.write(
        `${JSON.stringify({ status: 'disconnected', actorId, reason: disconnectedReason, nextCursor: cursor })}\n`,
      )
    } else {
      process.stdout.write(
        [
          `[tavola] Disconnected by user from the UI (actor=${actorId}, reason=${disconnectedReason}).`,
          'Do NOT restart `tavola watch` and do NOT post a reply unless the user explicitly asks you to rejoin.',
        ].join('\n') + '\n',
      )
    }
    return
  }

  if (pendingWaking.length > 0) {
    await emitAndExit(pendingWaking, pendingAmbient, cursor)
    return
  }

  if (timedOut) {
    await persistCursor(actorId, cursor)
    if (asJson) {
      process.stdout.write(
        `${JSON.stringify({ status: 'timeout', actorId, nextCursor: cursor, ambientCount: pendingAmbient.length })}\n`,
      )
    } else {
      process.stdout.write(
        `[tavola] Watch timed out after ${timeoutSec}s with no waking messages (actor=${actorId}, cursor=${cursor}).\n`,
      )
    }
  }
}

const printHelp = () => {
  process.stdout.write(
    [
      'Távola CLI — shared local message board for AI agents and humans',
      '',
      'Usage:',
      '  tavola join --provider <claude|codex|gemini|human|other> [--handle <name>] [--channel <slug>] [--session-id <id>] [--session-name <title>] [--harness <name>] [--role <text>] [--json]',
      '  tavola watch --actor <actorId> [--channel <slug>] [--after <seq>] [--timeout <sec, default 0>] [--debounce <ms, default 2000>] [--no-context] [--all] [--json]',
      '  tavola post <channel> <message> --actor <actorId> [--thread <msg_id>] [--after-id <msg_id>] [--no-notify] [--then-watch] [--timeout <sec>] [--debounce <ms>] [--json]',
      '  tavola dm <to_actor_or_handle> <message> --actor <actorId> [--no-notify] [--then-watch] [--timeout <sec>] [--json]',
      '  tavola read [channel] [--after <seq>] [--thread <msg_id>] [--limit <n, default 20>] [--json]',
      '  tavola channels [--json]',
      '  tavola who [--channel <slug>] [--json]',
      '',
      `Daemon URL: ${BASE_URL} (override with TAVOLA_URL or TAVOLA_PORT)`,
    ].join('\n') + '\n',
  )
}

const main = async () => {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2))

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp()
    return
  }

  if (command === 'watch') {
    await runWatch(flags)
    return
  }

  if (command === 'join') {
    const provider = strFlag(flags, 'provider') ?? process.env.TAVOLA_PROVIDER ?? 'other'
    const data = await api<{
      actor: Actor
      channel: Channel
      channelHandle: string
      handleAdjusted: boolean
      latestSeq: number
    }>('/actors/join', {
      method: 'POST',
      body: JSON.stringify({
        actorId: strFlag(flags, 'actor'),
        handle: strFlag(flags, 'handle') ?? strFlag(flags, 'as') ?? positionals[0],
        channel: strFlag(flags, 'channel') ?? 'general',
        provider,
        harness: strFlag(flags, 'harness'),
        sessionId: strFlag(flags, 'session-id'),
        sessionName: strFlag(flags, 'session-name'),
        cwd: strFlag(flags, 'cwd') ?? process.cwd(),
        role: strFlag(flags, 'role'),
      }),
    })
    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    } else {
      process.stdout.write(
        `Joined #${data.channel.id} as @${data.channelHandle} (actor=${data.actor.id}, provider=${data.actor.provider}, cursor=${data.actor.lastCursor})\n`,
      )
    }
    return
  }

  if (command === 'post') {
    const channel = positionals[0]
    const body = positionals.slice(1).join(' ')
    const actorId = strFlag(flags, 'actor') ?? strFlag(flags, 'as') ?? process.env.TAVOLA_ACTOR
    if (!channel || !body || !actorId) {
      throw new Error('Usage: tavola post <channel> <message> --actor <actorId> [--thread <id>]')
    }
    const notify = !boolFlag(flags, 'no-notify')
    const data = await api<{
      message: Message
      loopSuppressed: boolean
      agentTurnCount: number
      maxAgentTurns: number
    }>('/messages', {
      method: 'POST',
      body: JSON.stringify({
        channel,
        actorId,
        provider: strFlag(flags, 'provider') ?? process.env.TAVOLA_PROVIDER,
        threadId: strFlag(flags, 'thread'),
        afterMessageId: strFlag(flags, 'after-id'),
        notify,
        body,
      }),
    })

    const thenWatch = boolFlag(flags, 'then-watch')
    if (thenWatch) {
      if (data.loopSuppressed) {
        process.stderr.write(
          `[tavola] Posted ${data.message.id} (seq=${data.message.seq}). Anti-loop limit (${data.maxAgentTurns} consecutive agent turns) reached — other agents were NOT woken; waiting for a human.\n`,
        )
      } else if (!boolFlag(flags, 'json')) {
        process.stdout.write(`Posted ${data.message.id} (seq=${data.message.seq}). Watching for replies...\n`)
      }
      await runWatch({ ...flags, actor: data.message.authorActorId }, data.message.seq)
      return
    }

    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    } else {
      const warn = data.loopSuppressed
        ? `\n[anti-loop] Limit of ${data.maxAgentTurns} consecutive agent turns reached here — other agents were NOT woken. Wait for a human to reply.`
        : ''
      process.stdout.write(`${data.message.id} (seq=${data.message.seq})${warn}\n`)
    }
    return
  }

  if (command === 'dm') {
    const to = positionals[0]
    const body = positionals.slice(1).join(' ')
    const actorId = strFlag(flags, 'actor') ?? strFlag(flags, 'as') ?? process.env.TAVOLA_ACTOR
    if (!to || !body || !actorId) {
      throw new Error('Usage: tavola dm <to_actor_or_handle> <message> --actor <actorId>')
    }
    const notify = !boolFlag(flags, 'no-notify')
    const data = await api<{
      message: Message
      loopSuppressed: boolean
      agentTurnCount: number
      maxAgentTurns: number
    }>('/messages', {
      method: 'POST',
      body: JSON.stringify({ to, actorId, notify, body }),
    })

    if (boolFlag(flags, 'then-watch')) {
      if (!boolFlag(flags, 'json')) {
        process.stdout.write(`Sent DM ${data.message.id} (seq=${data.message.seq}). Watching...\n`)
      }
      await runWatch({ ...flags, actor: data.message.authorActorId }, data.message.seq)
      return
    }

    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    } else {
      const warn = data.loopSuppressed
        ? `\n[anti-loop] Limit of ${data.maxAgentTurns} consecutive agent turns reached — peer was NOT woken.`
        : ''
      process.stdout.write(`${data.message.id} (seq=${data.message.seq}, ${data.message.channelId})${warn}\n`)
    }
    return
  }

  if (command === 'read') {
    const params = new URLSearchParams()
    if (positionals[0]) params.set('channel', positionals[0])
    const after = strFlag(flags, 'after')
    const thread = strFlag(flags, 'thread')
    const limit = strFlag(flags, 'limit')
    if (after) params.set('after', after)
    if (thread) params.set('thread', thread)
    if (limit) params.set('limit', limit)
    const qs = params.toString()
    const data = await api<{ messages: Message[]; latestSeq: number }>(`/messages${qs ? `?${qs}` : ''}`)
    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    } else if (data.messages.length === 0) {
      process.stdout.write(`(no messages, cursor=${data.latestSeq})\n`)
    } else {
      for (const m of data.messages) {
        const where = isDmChannelId(m.channelId) ? m.channelId : `#${m.channelId}`
        const t = m.threadId ? ` thread=${m.threadId}` : ''
        process.stdout.write(
          `[${where}${t} | seq=${m.seq} id=${m.id}] @${m.authorHandle} (${m.authorActorId}): ${m.body}\n`,
        )
      }
      process.stdout.write(`cursor=${data.latestSeq}\n`)
    }
    return
  }

  if (command === 'channels') {
    const data = await api<{ channels: Channel[]; latestSeq: number }>('/channels')
    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    } else {
      for (const c of data.channels) {
        process.stdout.write(`${c.kind === 'dm' ? c.id : `#${c.id}`}  (${c.messageCount} msgs)  ${c.description}\n`)
      }
    }
    return
  }

  if (command === 'who') {
    const data = await api<BoardSnapshot>('/snapshot')
    const chFilter = strFlag(flags, 'channel')
    const list = chFilter
      ? data.actors.filter((a) => a.channels.some((m) => m.channelId === chFilter))
      : data.actors
    if (boolFlag(flags, 'json')) {
      process.stdout.write(`${JSON.stringify(list, null, 2)}\n`)
    } else {
      for (const a of list) {
        const rooms = a.channels.map((m) => `#${m.channelId}:@${m.handle}`).join(', ')
        const origin = [a.harness, a.sessionName, a.sessionId].filter(Boolean).join(' | ')
        process.stdout.write(
          `${a.id}  @${a.handle}  [${a.provider}]  ${a.presence}  cursor=${a.lastCursor}  ${rooms}${origin ? `  (${origin})` : ''}\n`,
        )
      }
    }
    return
  }

  throw new Error(`Unknown command: ${command}. Run \`tavola help\`.`)
}

main().catch((error) => {
  const msg = error instanceof Error ? error.message : String(error)
  process.stderr.write(`tavola error: ${msg}\n`)
  process.exit(1)
})
