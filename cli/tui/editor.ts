import { applyMentionCompletion, findActiveMention } from '../../shared/mentions.ts'
import { graphemes } from './text.ts'

/**
 * Single-line composer state with grapheme-aware caret movement and readline-style kills.
 * `caret` is a UTF-16 index that always sits on a grapheme boundary.
 */
export const createEditor = () => {
  let text = ''
  let caret = 0
  let completion: { candidates: string[]; index: number; base: string; baseCaret: number } | null = null

  const boundaries = (): number[] => {
    const out = [0]
    let i = 0
    for (const g of graphemes(text)) {
      i += g.length
      out.push(i)
    }
    return out
  }
  const prevBoundary = () => boundaries().findLast((b) => b < caret) ?? 0
  const nextBoundary = () => boundaries().find((b) => b > caret) ?? text.length

  const set = (nextText: string, nextCaret: number) => {
    text = nextText
    caret = Math.max(0, Math.min(nextCaret, text.length))
    completion = null
  }

  const wordLeft = (): number => {
    let i = caret
    while (i > 0 && /\s/.test(text[i - 1]!)) i -= 1
    while (i > 0 && !/\s/.test(text[i - 1]!)) i -= 1
    return i
  }
  const wordRight = (): number => {
    let i = caret
    while (i < text.length && /\s/.test(text[i]!)) i += 1
    while (i < text.length && !/\s/.test(text[i]!)) i += 1
    return i
  }

  return {
    get text() {
      return text
    },
    get caret() {
      return caret
    },
    insert: (s: string) => set(text.slice(0, caret) + s + text.slice(caret), caret + s.length),
    backspace: () => {
      const p = prevBoundary()
      set(text.slice(0, p) + text.slice(caret), p)
    },
    del: () => set(text.slice(0, caret) + text.slice(nextBoundary()), caret),
    left: () => set(text, prevBoundary()),
    right: () => set(text, nextBoundary()),
    home: () => set(text, 0),
    end: () => set(text, text.length),
    wordLeft: () => set(text, wordLeft()),
    wordRight: () => set(text, wordRight()),
    killWordBack: () => {
      const p = wordLeft()
      set(text.slice(0, p) + text.slice(caret), p)
    },
    killToStart: () => set(text.slice(caret), 0),
    killToEnd: () => set(text.slice(0, caret), caret),
    clear: () => set('', 0),
    /** Returns the draft and empties the editor. */
    take: (): string => {
      const out = text
      set('', 0)
      return out
    },
    /**
     * Completes the `@handle` before the caret; repeated calls cycle through candidates.
     * Returns false when the caret is not inside a mention or nothing matches.
     */
    complete: (handles: readonly string[]): boolean => {
      if (completion) {
        completion.index = (completion.index + 1) % completion.candidates.length
      } else {
        const active = findActiveMention(text, caret)
        if (!active) return false
        const candidates = [...new Set(handles)].filter((h) => h.startsWith(active.query)).sort()
        if (candidates.length === 0) return false
        completion = { candidates, index: 0, base: text, baseCaret: caret }
      }
      const { base, baseCaret, candidates, index } = completion
      const active = findActiveMention(base, baseCaret)!
      const next = applyMentionCompletion(base, active, candidates[index]!)
      const keep = completion
      set(next.nextValue, next.nextCaret)
      completion = keep
      return true
    },
  }
}

export type Editor = ReturnType<typeof createEditor>
