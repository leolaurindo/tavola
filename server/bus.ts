import type { Actor, BoardEvent, PresenceState } from '../shared/types.ts'
import type { StoredActor } from './db.ts'

export type EventSubscriber = (event: BoardEvent) => void

type ListenerHandle = {
  channelScope: string
  disconnect: (reason: string) => void
}

const ACTIVE_WINDOW_MS = 2 * 60 * 1000

export type Bus = ReturnType<typeof createBus>

export const createBus = () => {
  const subscribers = new Set<EventSubscriber>()
  // Maps actorId -> Map<listenerId, ListenerHandle>
  const listeners = new Map<string, Map<number, ListenerHandle>>()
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

  const registerListener = (
    actorId: string,
    channelScope: string,
    disconnect: (reason: string) => void = () => {},
  ): (() => void) => {
    const id = (nextListenerId += 1)
    let byActor = listeners.get(actorId)
    if (!byActor) {
      byActor = new Map()
      listeners.set(actorId, byActor)
    }
    byActor.set(id, { channelScope, disconnect })

    return () => {
      const current = listeners.get(actorId)
      if (!current) return
      current.delete(id)
      if (current.size === 0) listeners.delete(actorId)
    }
  }

  const disconnectActor = (actorId: string, reason: string): boolean => {
    const byActor = listeners.get(actorId)
    if (!byActor || byActor.size === 0) return false
    const handles = [...byActor.values()]
    listeners.delete(actorId)
    for (const h of handles) {
      h.disconnect(reason)
    }
    return true
  }

  const disconnectActors = (actorIds: Iterable<string>, reason: string): string[] => {
    const disconnected: string[] = []
    for (const actorId of actorIds) {
      if (disconnectActor(actorId, reason)) disconnected.push(actorId)
    }
    return disconnected
  }

  const disconnectAll = (reason: string): string[] => {
    return disconnectActors([...listeners.keys()], reason)
  }

  const listeningOn = (actorId: string): string[] => {
    const byActor = listeners.get(actorId)
    if (!byActor || byActor.size === 0) return []
    return [...new Set([...byActor.values()].map((h) => h.channelScope))]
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
    disconnectActor,
    disconnectActors,
    disconnectAll,
    listeningOn,
    withPresence,
  }
}
