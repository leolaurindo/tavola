import type {
  BoardEvent,
  BoardSettings,
  BoardSnapshot,
  Channel,
  Message,
  ThreadMeta,
  ThreadStatus,
} from '../../shared/types.ts'

export type ServerInfo = {
  mcpPath: string
  cliPath: string
  defaultHandle: string
  maxAgentTurns: number
}

export type TavolaClient = ReturnType<typeof createClient>

export const createClient = (baseUrl = '/api') => {
  const api = baseUrl.replace(/\/$/, '')

  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${api}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    })
    const payload = (await res.json()) as { ok: boolean; data?: T; error?: string }
    if (!payload.ok) {
      throw new Error(payload.error ?? `HTTP ${res.status}`)
    }
    return payload.data as T
  }

  const getInfo = () => request<ServerInfo>('/info')

  const getSettings = () => request<{ settings: BoardSettings }>('/settings')

  const updateSettings = (input: { maxAgentTurns: number | null }) =>
    request<{ settings: BoardSettings }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    })

  const getSnapshot = () => request<BoardSnapshot>('/snapshot')

  const getMessages = (params: { channel?: string; thread?: string; after?: number; limit?: number }) => {
    const qs = new URLSearchParams()
    if (params.channel) qs.set('channel', params.channel)
    if (params.thread) qs.set('thread', params.thread)
    if (params.after !== undefined) qs.set('after', String(params.after))
    if (params.limit) qs.set('limit', String(params.limit))
    const suffix = qs.toString()
    return request<{ messages: Message[]; latestSeq: number }>(`/messages${suffix ? `?${suffix}` : ''}`)
  }

  /** Pages forward through the full history of a channel or thread (server caps pages at 500). */
  const getAllMessages = async (params: { channel?: string; thread?: string }): Promise<Message[]> => {
    const pageSize = 500
    const all: Message[] = []
    let after = 0
    for (;;) {
      const page = await getMessages({ ...params, after, limit: pageSize })
      all.push(...page.messages)
      if (page.messages.length < pageSize) return all
      after = page.messages[page.messages.length - 1]!.seq
    }
  }

  const createChannel = (name: string, description = '') =>
    request<{ channel: Channel; created: boolean }>('/channels', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    })

  const updateChannel = (input: {
    id: string
    name?: string
    description?: string
    archived?: boolean
    maxAgentTurns?: number | null
  }) =>
    request<{ channel: Channel }>('/channels/update', {
      method: 'POST',
      body: JSON.stringify(input),
    })

  const deleteChannel = (id: string) =>
    request<{ channelId: string }>('/channels/delete', {
      method: 'POST',
      body: JSON.stringify({ id }),
    })

  const disconnectActors = (input: {
    actorId?: string
    channel?: string
    threadId?: string
    all?: boolean
    leaveChannel?: boolean
    leaveThread?: boolean
  }) =>
    request<{ disconnectedActorIds: string[] }>('/actors/disconnect', {
      method: 'POST',
      body: JSON.stringify(input),
    })

  const updateThread = (input: {
    threadId: string
    title?: string
    summary?: string
    status?: ThreadStatus
    updatedBy?: string
    disconnect?: boolean
  }) =>
    request<{ thread: ThreadMeta; disconnectedActorIds: string[] }>('/threads/update', {
      method: 'POST',
      body: JSON.stringify(input),
    })

  const postMessage = (input: {
    channel?: string
    to?: string
    threadId?: string | null
    as: string
    body: string
  }) =>
    request<{ message: Message; channel: Channel }>('/messages', {
      method: 'POST',
      body: JSON.stringify({
        ...input,
        kind: 'human',
        provider: 'human',
        harness: 'web',
      }),
    })

  const subscribe = (
    onEvent: (event: BoardEvent) => void,
    onStatus: (connected: boolean) => void,
  ): (() => void) => {
    const source = new EventSource(`${api}/events`)
    source.addEventListener('ready', () => onStatus(true))
    source.onerror = () => onStatus(false)

    const bind = (type: BoardEvent['type']) => {
      source.addEventListener(type, (ev) => {
        try {
          onEvent(JSON.parse((ev as MessageEvent<string>).data) as BoardEvent)
        } catch {
          // Ignore malformed event frames.
        }
      })
    }

    bind('message.posted')
    bind('channel.created')
    bind('channel.updated')
    bind('channel.deleted')
    bind('thread.updated')
    bind('actor.updated')
    bind('actor.disconnected')
    bind('settings.updated')

    return () => source.close()
  }

  return {
    getInfo,
    getSettings,
    updateSettings,
    getSnapshot,
    getMessages,
    getAllMessages,
    createChannel,
    updateChannel,
    deleteChannel,
    disconnectActors,
    updateThread,
    postMessage,
    subscribe,
  }
}
