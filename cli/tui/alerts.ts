import type { Channel, Message } from '../../shared/types.ts'

/**
 * Text for a message worth interrupting the user for, or null: a mention (also @all / @everyone),
 * a DM to them, or agents paused at the turn limit. Same triggers as the web UI's notifications.
 */
export const alertText = (m: Message, channel: Channel | undefined, me: string): string | null => {
  if (m.authorActorId === me || (m.authorKind === 'human' && m.authorHandle === me)) return null
  const dm = channel?.kind === 'dm'
  const where = dm ? 'a direct message' : `#${channel?.name || m.channelId}`
  if (m.loopSuppressed) return `Agents paused in ${where}, waiting for you`
  if (dm && channel.dmActorIds.includes(me)) return `${m.authorHandle} sent you a direct message`
  const mentioned = m.mentionedActorIds.includes(me) || m.mentions.some((x) => x === me || x === 'all' || x === 'everyone')
  return mentioned ? `${m.authorHandle} mentioned you in ${where}` : null
}
