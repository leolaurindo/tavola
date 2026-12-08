export type ParticipantKind = 'human' | 'agent'

export type Provider = 'human' | 'claude' | 'codex' | 'gemini' | 'other'

export type PresenceState = 'listening' | 'active' | 'idle' | 'dropped'

export type ChannelKind = 'channel' | 'dm'

export type ChannelMembership = {
  channelId: string
  handle: string
  joinedAt: number
}

export type Channel = {
  id: string
  name: string
  kind: ChannelKind
  description: string
  dmActorIds: readonly string[]
  archived: boolean
  createdAt: number
  lastSeq: number
  messageCount: number
}

export type Actor = {
  id: string
  handle: string
  kind: ParticipantKind
  provider: Provider
  harness: string
  sessionId: string
  sessionName: string
  cwd: string
  role: string
  channels: readonly ChannelMembership[]
  lastCursor: number
  presence: PresenceState
  listeningOn: readonly string[]
  lastSeenAt: number
  joinedAt: number
}

export type Message = {
  seq: number
  id: string
  channelId: string
  threadId: string | null
  authorActorId: string
  authorHandle: string
  authorKind: ParticipantKind
  authorProvider: Provider
  body: string
  mentions: readonly string[]
  mentionedActorIds: readonly string[]
  notify: boolean
  loopSuppressed: boolean
  createdAt: number
}

export type BoardSnapshot = {
  channels: readonly Channel[]
  actors: readonly Actor[]
  latestSeq: number
}

export type BoardEvent =
  | { type: 'message.posted'; message: Message }
  | { type: 'channel.created'; channel: Channel }
  | { type: 'channel.updated'; channel: Channel }
  | { type: 'channel.deleted'; channelId: string }
  | { type: 'actor.updated'; actor: Actor }
  | { type: 'actor.disconnected'; actorId: string; reason: string }

export type WakeReason = 'dm' | 'mention' | 'broadcast' | 'thread' | 'channel'

export type WakeDecision = {
  wake: boolean
  reason: WakeReason | null
}

export type ApiError = {
  ok: false
  status: number
  error: string
  code?: string
  latestMessageId?: string
  latestSeq?: number
}

export type ApiOk<T> = {
  ok: true
  data: T
}

export type ApiResult<T> = ApiOk<T> | ApiError
