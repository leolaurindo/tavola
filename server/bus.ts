import type { Actor, BoardEvent, PresenceState } from '../shared/types.ts'
import type { StoredActor } from './db.ts'

export type EventSubscriber = (event: BoardEvent) => void

const ACTIVE_WINDOW_MS = 2 * 60 * 1000

export type Bus = ReturnType<typeof createBus>

export const createBus = () => {
  const subscribers = new Set<EventSubscriber>()
  // Maps actorId -> Map<listenerId, channelScope ('*' or channelId)>
  const listeners = new Map<string, Map<number, string>>()
  let nextListenerId = 0

  const publish = (event: BoardEvent) => {
    for (const fn of subscribers) {
      fn(event)
    }
  }

  const subscribe = (fn: EventSubscriber): (() => void) => {
    subscribers.add(fn)
    return () => {
      subscribers.delete(fn)
    }
  }

  const registerListener = (actorId: string, channelScope: string): (() => void) => {
    const id = (nextListenerId += 1)
    let byActor = listeners.get(actorId)
    if (!byActor) {
      byActor = new Map()
      listeners.set(actorId, byActor)
    }
    byActor.set(id, channelScope)

    return () => {
      const current = listeners.get(actorId)
      if (!current) return
      current.delete(id)
      if (current.size === 0) listeners.delete(actorId)
    }
  }

  const listeningOn = (actorId: string): string[] => {
    const byActor = listeners.get(actorId)
    if (!byActor || byActor.size === 0) return []
    return [...new Set(byActor.values())]
  }

  const withPresence = (actor: StoredActor, now: number): Actor => {
    const scopes = listeningOn(actor.id)
    const presence: PresenceState =
      scopes.length > 0
        ? 'listening'
        : now - actor.lastSeenAt <= ACTIVE_WINDOW_MS
          ? 'active'
          : 'idle'
    return {
      ...actor,
      presence,
      listeningOn: scopes,
    }
  }

  return {
    publish,
    subscribe,
    registerListener,
    listeningOn,
    withPresence,
  }
}
