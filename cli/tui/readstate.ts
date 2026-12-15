import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Last-read message seq per channel, kept between runs in `~/.tavola/tui.json` (or
 * `$TAVOLA_DATA/tui.json`). Profiles are separate per daemon URL + handle. Local to the TUI:
 * the web UI keeps its own copy in the browser.
 */
export type ReadSeqs = Record<string, number>
type StateFile = { version: 1; profiles: Record<string, ReadSeqs> }

export const readStatePath = (): string => join(process.env.TAVOLA_DATA ?? join(homedir(), '.tavola'), 'tui.json')

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const readFile = (path: string): StateFile => {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (isRecord(raw) && isRecord(raw.profiles)) return { version: 1, profiles: raw.profiles as Record<string, ReadSeqs> }
  } catch {
    // Missing or corrupt: start fresh.
  }
  return { version: 1, profiles: {} }
}

/** Keeps valid entries only. Seqs beyond `latestSeq` come from a board that was since reset. */
const clean = (seqs: unknown, latestSeq: number): ReadSeqs =>
  isRecord(seqs)
    ? Object.fromEntries(
        Object.entries(seqs).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) <= latestSeq),
      )
    : {}

/** Null when this profile has never been saved (first run). */
export const loadReadSeqs = (path: string, profile: string, latestSeq: number): ReadSeqs | null => {
  const { profiles } = readFile(path)
  return Object.hasOwn(profiles, profile) ? clean(profiles[profile], latestSeq) : null
}

/**
 * Merges with what is on disk (highest seq wins), so two TUIs open at once don't undo each
 * other. Best effort: an unwritable folder must never break the chat.
 */
export const saveReadSeqs = (path: string, profile: string, seqs: ReadonlyMap<string, number>, latestSeq: number): boolean => {
  try {
    const file = readFile(path)
    const stored = clean(file.profiles[profile], latestSeq)
    file.profiles[profile] = Object.fromEntries([...seqs].map(([id, seq]) => [id, Math.max(seq, stored[id] ?? 0)]))
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, path)
    return true
  } catch {
    return false
  }
}
