import { emitKeypressEvents, type Interface } from 'node:readline'
import { RESET } from './style.ts'
import type { Line } from './text.ts'

export type Key = {
  name?: string
  sequence?: string
  ctrl?: boolean
  meta?: boolean
  shift?: boolean
}

export const toAnsi = (line: Line): string => line.map((s) => `${RESET}${s.style}${s.text}`).join('') + RESET

/**
 * Full-screen terminal session: alternate screen, raw keypress input, bracketed paste and a
 * line-diffing renderer that only rewrites rows that changed since the previous frame.
 */
export const createTerminal = (input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout) => {
  let prev: string[] = []
  let active = false

  const restore = () => {
    if (!active) return
    active = false
    // Disable bracketed paste, re-enable autowrap, show cursor, leave alternate screen.
    output.write('\x1b[?2004l\x1b[?7h\x1b[?25h\x1b[?1049l')
    if (input.isTTY) input.setRawMode(false)
    input.pause()
  }

  return {
    get cols() {
      return output.columns || 80
    },
    get rows() {
      return output.rows || 24
    },

    start: (onKey: (str: string | undefined, key: Key) => void, onResize: () => void) => {
      active = true
      // Short ESC timeout so a lone Escape reacts fast (readline's default is 500 ms).
      emitKeypressEvents(input, { escapeCodeTimeout: 50 } as unknown as Interface)
      if (input.isTTY) input.setRawMode(true)
      input.on('keypress', onKey)
      input.resume()
      output.on('resize', () => {
        prev = []
        output.write('\x1b[2J')
        onResize()
      })
      // Enter alternate screen, enable bracketed paste, disable autowrap (no scroll on last cell).
      output.write('\x1b[?1049h\x1b[?2004h\x1b[?7l\x1b[H\x1b[2J')
      process.on('exit', restore)
      // Never leave the user's terminal raw / on the alternate screen.
      for (const sig of ['SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(0))
      const crash = (err: unknown) => {
        restore()
        process.stderr.write(`tavola tui crashed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
        process.exit(1)
      }
      process.on('uncaughtException', crash)
      process.on('unhandledRejection', crash)
    },

    draw: (lines: readonly Line[], cursor: { row: number; col: number } | null) => {
      let buf = '\x1b[?25l'
      const next = lines.map(toAnsi)
      for (let i = 0; i < Math.max(next.length, prev.length); i += 1) {
        if (next[i] === prev[i]) continue
        buf += `\x1b[${i + 1};1H${next[i] ?? '\x1b[2K'}`
      }
      prev = next
      if (cursor) buf += `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`
      output.write(buf)
    },

    /** Forces the next draw to repaint every row (Ctrl+L). */
    invalidate: () => {
      prev = []
      output.write('\x1b[2J')
    },

    restore,
  }
}

export type Terminal = ReturnType<typeof createTerminal>
