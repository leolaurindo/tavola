import type { IncomingMessage, ServerResponse } from 'node:http'
import { userInfo } from 'node:os'
import { resolve } from 'node:path'
import { normalizeHandle, parseProvider } from '../shared/protocol.ts'
import type { BoardEvent, ParticipantKind, Provider } from '../shared/types.ts'
import { createBus } from './bus.ts'
import { openStore } from './db.ts'

const MAX_BODY_BYTES = 256 * 1024
const MCP_PATH = resolve(import.meta.dirname, '..', 'mcp', 'server.ts')
const CLI_PATH = resolve(import.meta.dirname, '..', 'cli', 'tavola.ts')

const detectDefaultHandle = (): string => {
  try {
    return normalizeHandle(userInfo().username) ?? 'human'
  } catch {
    return 'human'
  }
}

const readJsonBody = async (
  req: IncomingMessage,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> => {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Request body too large.' }
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return { ok: true, data: {} }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'JSON body must be an object.' }
    }
    return { ok: true, data: parsed as Record<string, unknown> }
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body.' }
  }
}

const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

const optionalString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const optionalInt = (raw: string | null): number | undefined => {
  if (raw === null || raw === '') return undefined
  const num = Number.parseInt(raw, 10)
  return Number.isFinite(num) && num >= 0 ? num : undefined
}

export type TavolaOptions = {
  dbPath: string
  now?: () => number
  maxAgentTurns?: number
}

export type Tavola = ReturnType<typeof createTavola>

/**
 * Self-contained Távola board instance (SQLite store + SSE event bus + embeddable HTTP handler).
 * Mount inside another Node HTTP server with `handleRequest(req, res, { prefix: '/api/tavola' })`.
 */
export const createTavola = (options: TavolaOptions) => {
  const now = options.now ?? Date.now
  const store = openStore(options.dbPath, { now, maxAgentTurns: options.maxAgentTurns })
  const bus = createBus()

  const snapshot = () => ({
    channels: store.listChannels(),
    actors: store.listActors().map((a) => bus.withPresence(a, now())),
    latestSeq: store.latestSeq(),
  })

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    opts: { prefix?: string } = {},
  ): Promise<boolean> => {
    const prefix = (opts.prefix ?? '/api').replace(/\/$/, '')
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
      return false
    }

    const path = url.pathname.slice(prefix.length) || '/'
    const method = (req.method ?? 'GET').toUpperCase()

    if (method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, latestSeq: store.latestSeq(), maxAgentTurns: store.maxAgentTurns })
      return true
    }

    if (method === 'GET' && path === '/info') {
      sendJson(res, 200, {
        ok: true,
        data: {
          mcpPath: MCP_PATH,
          cliPath: CLI_PATH,
          defaultHandle: detectDefaultHandle(),
          maxAgentTurns: store.maxAgentTurns,
        },
      })
      return true
    }

    if (method === 'GET' && path === '/snapshot') {
      sendJson(res, 200, { ok: true, data: snapshot() })
      return true
    }

    if (method === 'GET' && path === '/channels') {
      sendJson(res, 200, { ok: true, data: { channels: store.listChannels(), latestSeq: store.latestSeq() } })
      return true
    }

    if (method === 'POST' && path === '/channels') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const name = optionalString(parsed.data.name)
      if (!name) {
        sendJson(res, 400, { ok: false, status: 400, error: 'Missing channel name.' })
        return true
      }
      const result = store.createChannel({
        name,
        description: optionalString(parsed.data.description),
      })
      if (!result.ok) {
        sendJson(res, result.status, result)
        return true
      }
      if (result.data.created) {
        bus.publish({ type: 'channel.created', channel: result.data.channel })
      }
      sendJson(res, result.data.created ? 201 : 200, result)
      return true
    }

    if (method === 'POST' && path === '/channels/update') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const id = optionalString(parsed.data.id)
      if (!id) {
        sendJson(res, 400, { ok: false, status: 400, error: 'Missing channel id.' })
        return true
      }
      const result = store.updateChannel({
        id,
        name: optionalString(parsed.data.name),
        description: optionalString(parsed.data.description),
        archived: typeof parsed.data.archived === 'boolean' ? parsed.data.archived : undefined,
      })
      if (!result.ok) {
        sendJson(res, result.status, result)
        return true
      }
      bus.publish({ type: 'channel.updated', channel: result.data.channel })
      sendJson(res, 200, result)
      return true
    }

    if (method === 'POST' && path === '/channels/delete') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const id = optionalString(parsed.data.id)
      if (!id) {
        sendJson(res, 400, { ok: false, status: 400, error: 'Missing channel id.' })
        return true
      }
      const result = store.deleteChannel(id)
      if (!result.ok) {
        sendJson(res, result.status, result)
        return true
      }
      for (const actorId of result.data.affectedActorIds) {
        const actor = store.getActor(actorId)
        if (actor) bus.publish({ type: 'actor.updated', actor: bus.withPresence(actor, now()) })
      }
      bus.publish({ type: 'channel.deleted', channelId: id })
      sendJson(res, 200, { ok: true, data: { channelId: id } })
      return true
    }

    if (method === 'GET' && path === '/actors') {
      const ts = now()
      const actors = store.listActors().map((a) => bus.withPresence(a, ts))
      sendJson(res, 200, { ok: true, data: { actors, latestSeq: store.latestSeq() } })
      return true
    }

    if (method === 'POST' && path === '/actors/join') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const rawKind = optionalString(parsed.data.kind)
      const kind: ParticipantKind | undefined = rawKind === 'human' || rawKind === 'agent' ? rawKind : undefined
      const rawProvider = optionalString(parsed.data.provider)
      const provider: Provider | undefined = rawProvider ? parseProvider(rawProvider) : undefined

      const result = store.joinActor({
        actorId: optionalString(parsed.data.actorId),
        handle: optionalString(parsed.data.handle),
        channel: optionalString(parsed.data.channel),
        kind,
        provider,
        harness: optionalString(parsed.data.harness),
        sessionId: optionalString(parsed.data.sessionId),
        sessionName: optionalString(parsed.data.sessionName),
        cwd: optionalString(parsed.data.cwd),
        role: optionalString(parsed.data.role),
      })
      if (!result.ok) {
        sendJson(res, result.status, result)
        return true
      }
      const { actor: storedActor, channel, channelCreated, channelHandle, handleAdjusted } = result.data
      const actor = bus.withPresence(storedActor, now())
      if (channelCreated) {
        bus.publish({ type: 'channel.created', channel })
      }
      bus.publish({ type: 'actor.updated', actor })
      sendJson(res, 200, {
        ok: true,
        data: {
          actor,
          channel,
          channelHandle,
          handleAdjusted,
          channels: store.listChannels(),
          actors: store.listActors().map((a) => bus.withPresence(a, now())),
          latestSeq: store.latestSeq(),
        },
      })
      return true
    }

    if (method === 'POST' && path === '/actors/leave') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const actorId = optionalString(parsed.data.actorId)
      const channel = optionalString(parsed.data.channel)
      if (!actorId || !channel) {
        sendJson(res, 400, { ok: false, status: 400, error: 'Both `actorId` and `channel` are required.' })
        return true
      }
      const updated = store.leaveChannel(actorId, channel)
      if (!updated) {
        sendJson(res, 404, { ok: false, status: 404, error: `Actor ${actorId} not found.` })
        return true
      }
      const actor = bus.withPresence(updated, now())
      bus.publish({ type: 'actor.updated', actor })
      sendJson(res, 200, { ok: true, data: { actor } })
      return true
    }

    if (method === 'POST' && path === '/actors/disconnect') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const actorId = optionalString(parsed.data.actorId)
      const channelId = optionalString(parsed.data.channel)
      const all = parsed.data.all === true
      const leaveChannel = parsed.data.leaveChannel === true
      const reason = optionalString(parsed.data.reason) ?? 'disconnected_by_user'

      if (!actorId && !channelId && !all) {
        sendJson(res, 400, {
          ok: false,
          status: 400,
          error: 'Provide `actorId`, `channel`, or `all: true`.',
        })
        return true
      }

      let disconnectedActorIds: string[] = []
      if (all) {
        disconnectedActorIds = bus.disconnectAll(reason)
      } else if (channelId && !actorId) {
        const memberIds = store.membersOfChannel(channelId).map((m) => m.actorId)
        disconnectedActorIds = bus.disconnectActors(memberIds, reason)
        if (leaveChannel) {
          for (const id of memberIds) {
            const a = store.getActor(id)
            if (a?.kind === 'agent') store.leaveChannel(id, channelId)
          }
        }
      } else if (actorId) {
        if (!store.getActor(actorId)) {
          sendJson(res, 404, { ok: false, status: 404, error: `Actor ${actorId} not found.` })
          return true
        }
        disconnectedActorIds = bus.disconnectActors([actorId], reason)
        if (leaveChannel && channelId) {
          store.leaveChannel(actorId, channelId)
        }
      }

      const toBroadcast = new Set<string>(disconnectedActorIds)
      if (actorId) toBroadcast.add(actorId)
      if (leaveChannel && channelId) {
        for (const a of store.listActors()) toBroadcast.add(a.id)
      }
      for (const id of toBroadcast) {
        const updated = store.getActor(id)
        if (updated) {
          bus.publish({ type: 'actor.updated', actor: bus.withPresence(updated, now()) })
        }
      }

      sendJson(res, 200, { ok: true, data: { disconnectedActorIds } })
      return true
    }

    if (method === 'POST' && path === '/actors/cursor') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const actorId = optionalString(parsed.data.actorId)
      const cursor = typeof parsed.data.cursor === 'number' && Number.isFinite(parsed.data.cursor)
        ? parsed.data.cursor
        : undefined
      if (!actorId || cursor === undefined || cursor < 0) {
        sendJson(res, 400, { ok: false, status: 400, error: 'Both `actorId` and non-negative numeric `cursor` are required.' })
        return true
      }
      const updated = store.advanceCursor(actorId, cursor)
      if (!updated) {
        sendJson(res, 404, { ok: false, status: 404, error: `Actor ${actorId} not found.` })
        return true
      }
      const actor = bus.withPresence(updated, now())
      bus.publish({ type: 'actor.updated', actor })
      sendJson(res, 200, { ok: true, data: { actor } })
      return true
    }

    if (method === 'GET' && path === '/messages') {
      const channelId = url.searchParams.get('channel') ?? undefined
      const threadId = url.searchParams.get('thread') ?? undefined
      const afterSeq = optionalInt(url.searchParams.get('after'))
      const beforeSeq = optionalInt(url.searchParams.get('before'))
      const limit = optionalInt(url.searchParams.get('limit'))
      const data = store.readMessages({ channelId, threadId, afterSeq, beforeSeq, limit })
      sendJson(res, 200, { ok: true, data })
      return true
    }

    if (method === 'POST' && path === '/messages') {
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        sendJson(res, parsed.status, parsed)
        return true
      }
      const actorId = optionalString(parsed.data.actorId)
      const as = optionalString(parsed.data.as)
      const body = optionalString(parsed.data.body)
      if ((!actorId && !as) || !body) {
        sendJson(res, 400, { ok: false, status: 400, error: '`body` and (`actorId` or `as`) are required.' })
        return true
      }
      const rawKind = optionalString(parsed.data.kind)
      const kind: ParticipantKind | undefined = rawKind === 'human' || rawKind === 'agent' ? rawKind : undefined
      const rawProvider = optionalString(parsed.data.provider)
      const provider: Provider | undefined = rawProvider ? parseProvider(rawProvider) : undefined
      const notify = typeof parsed.data.notify === 'boolean' ? parsed.data.notify : undefined

      const result = store.postMessage({
        channel: optionalString(parsed.data.channel),
        to: optionalString(parsed.data.to),
        threadId: optionalString(parsed.data.threadId) ?? null,
        actorId,
        as,
        kind,
        provider,
        harness: optionalString(parsed.data.harness),
        body,
        afterMessageId: optionalString(parsed.data.afterMessageId),
        notify,
      })
      if (!result.ok) {
        sendJson(res, result.status, result)
        return true
      }

      const {
        message,
        channel,
        channelCreated,
        actor: storedAuthor,
        loopSuppressed,
        agentTurnCount,
        maxAgentTurns,
      } = result.data
      if (channelCreated) {
        bus.publish({ type: 'channel.created', channel })
      }
      bus.publish({ type: 'actor.updated', actor: bus.withPresence(storedAuthor, now()) })
      bus.publish({ type: 'message.posted', message })
      sendJson(res, 201, {
        ok: true,
        data: { message, channel, loopSuppressed, agentTurnCount, maxAgentTurns },
      })
      return true
    }

    if (method === 'GET' && path === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      })
      res.write(`event: ready\ndata: ${JSON.stringify({ latestSeq: store.latestSeq() })}\n\n`)

      const writeEvent = (event: BoardEvent) => {
        if (res.writableEnded) return
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      }

      const unsubscribe = bus.subscribe(writeEvent)

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n')
      }, 25_000)
      heartbeat.unref()

      let unregisterListener: (() => void) | null = null
      const rawActor = url.searchParams.get('actor')
      const watchActorId = rawActor ? normalizeHandle(rawActor) : null
      if (watchActorId) {
        const channelScope = url.searchParams.get('channel') || '*'
        if (store.getActor(watchActorId)) {
          store.touchActor(watchActorId)
          unregisterListener = bus.registerListener(watchActorId, channelScope, (reason) => {
            clearInterval(heartbeat)
            unsubscribe()
            unregisterListener = null
            if (!res.writableEnded) {
              const ev: BoardEvent = { type: 'actor.disconnected', actorId: watchActorId, reason }
              res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
              res.end()
            }
          })
          const updated = store.getActor(watchActorId)
          if (updated) {
            bus.publish({ type: 'actor.updated', actor: bus.withPresence(updated, now()) })
          }
        }
      }

      const cleanup = () => {
        clearInterval(heartbeat)
        unsubscribe()
        if (unregisterListener) {
          unregisterListener()
          unregisterListener = null
          if (watchActorId) {
            const updated = store.getActor(watchActorId)
            if (updated) {
              bus.publish({ type: 'actor.updated', actor: bus.withPresence(updated, now()) })
            }
          }
        }
      }

      req.on('close', cleanup)
      res.on('close', cleanup)
      return true
    }

    sendJson(res, 404, { ok: false, status: 404, error: `Unknown route: ${method} ${path}` })
    return true
  }

  return {
    store,
    bus,
    snapshot,
    handleRequest,
    close: () => store.close(),
  }
}
