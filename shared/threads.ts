import type { Message } from './types.ts'

export type ThreadGroup = {
  root: Message
  replies: Message[]
  latestSeq: number
}

/**
 * Groups channel messages into root messages with their chronological replies so each
 * thread renders cohesively and can be collapsed independently.
 */
export const groupChannelThreads = (messages: readonly Message[]): ThreadGroup[] => {
  const byRootId = new Map<string, ThreadGroup>()
  const groups: ThreadGroup[] = []

  for (const msg of messages) {
    if (!msg.threadId) {
      const group: ThreadGroup = { root: msg, replies: [], latestSeq: msg.seq }
      byRootId.set(msg.id, group)
      groups.push(group)
      continue
    }

    const parent = byRootId.get(msg.threadId)
    if (parent) {
      parent.replies.push(msg)
      parent.latestSeq = Math.max(parent.latestSeq, msg.seq)
    } else {
      // Orphan reply outside the loaded window stays visible instead of being dropped.
      groups.push({ root: msg, replies: [], latestSeq: msg.seq })
    }
  }

  return groups
}

/**
 * Counts replies that arrived after a thread was collapsed at `collapsedAtSeq`,
 * ignoring messages authored by the viewer themselves.
 */
export const threadUnreadCount = (
  replies: readonly Message[],
  collapsedAtSeq: number | undefined,
  viewerActorId: string,
): number => {
  if (collapsedAtSeq === undefined) return 0
  let count = 0
  for (const reply of replies) {
    if (reply.seq > collapsedAtSeq && reply.authorActorId !== viewerActorId) {
      count += 1
    }
  }
  return count
}
