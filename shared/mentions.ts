export type ActiveMentionQuery = {
  start: number
  end: number
  query: string
}

/**
 * Finds an active `@query` mention immediately preceding `caret` in a draft string.
 * Returns null if the cursor is not inside a mention token.
 */
export const findActiveMention = (value: string, caret: number): ActiveMentionQuery | null => {
  const before = value.slice(0, caret)
  const match = /(?:^|[\s(])@([a-zA-Z0-9_-]*)$/.exec(before)
  if (!match) return null
  const query = (match[1] ?? '').toLowerCase()
  const atIndex = before.lastIndexOf('@')
  if (atIndex === -1) return null
  return { start: atIndex, end: caret, query }
}

export const applyMentionCompletion = (
  value: string,
  active: ActiveMentionQuery,
  insertHandle: string,
): { nextValue: string; nextCaret: number } => {
  const prefix = value.slice(0, active.start)
  const suffix = value.slice(active.end)
  const needsSpace = suffix.length === 0 || !/^\s/.test(suffix)
  const inserted = `@${insertHandle}${needsSpace ? ' ' : ''}`
  return {
    nextValue: `${prefix}${inserted}${suffix}`,
    nextCaret: prefix.length + inserted.length,
  }
}

export type HighlightSegment = {
  text: string
  isMention: boolean
}

/**
 * Splits a composer draft into plain and highlighted-mention segments for known handles.
 */
export const splitComposerHighlights = (
  value: string,
  knownHandles: ReadonlySet<string>,
): HighlightSegment[] => {
  const segments: HighlightSegment[] = []
  const pattern = /(^|[^a-zA-Z0-9_/.])(@[a-zA-Z][a-zA-Z0-9_-]{0,31})(?![a-zA-Z0-9_/-])/g
  let lastIndex = 0

  for (const match of value.matchAll(pattern)) {
    const matchIndex = match.index ?? 0
    const lead = match[1] ?? ''
    const token = match[2] ?? ''
    const handle = token.slice(1).toLowerCase()
    if (!knownHandles.has(handle)) continue

    const tokenStart = matchIndex + lead.length
    if (tokenStart > lastIndex) {
      segments.push({ text: value.slice(lastIndex, tokenStart), isMention: false })
    }
    segments.push({ text: token, isMention: true })
    lastIndex = tokenStart + token.length
  }

  if (lastIndex < value.length) {
    segments.push({ text: value.slice(lastIndex), isMention: false })
  }
  return segments
}
