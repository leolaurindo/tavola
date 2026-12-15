import { normalizeHandle } from '../../shared/protocol.ts'
import { ApiError, createClient } from './client.ts'
import { createEditor } from './editor.ts'
import { createStore } from './store.ts'
import { S } from './style.ts'
import { createTerminal, type Key } from './term.ts'
import { type Frame, render, type Ui } from './view.ts'

const PAGE = 200

const USAGE = `Usage: tavola tui [--handle <name>] [--channel <slug>] [--url <http://127.0.0.1:4788>]

Full-screen terminal client for the local Távola board. Posts as a human.
Inside: /help for keys and commands, Ctrl+C to quit.
`

const parseFlags = (argv: readonly string[]): Record<string, string | true> => {
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!
    if (!token.startsWith('--')) continue
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[token.slice(2)] = next
      i += 1
    } else flags[token.slice(2)] = true
  }
  return flags
}

const str = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined)

/** Entry point for `tavola tui [flags]`. Resolves when the user quits. */
export const run = async (argv: readonly string[]): Promise<void> => {
  const flags = parseFlags(argv)
  if (flags.help || flags.h) {
    process.stdout.write(USAGE)
    return
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('`tavola tui` needs an interactive terminal.')

  const baseUrl =
    str(flags.url) ?? process.env.TAVOLA_URL ?? `http://127.0.0.1:${process.env.TAVOLA_PORT ?? '4788'}`
  const identity = { handle: 'human' }
  const client = createClient(baseUrl, identity)

  const info = await client.info().catch(() => {
    throw new Error(`Cannot reach Távola at ${baseUrl}. Start it with \`tavola start\` (or set TAVOLA_URL).`)
  })
  const rawHandle = str(flags.handle) ?? process.env.TAVOLA_HANDLE
  identity.handle = (rawHandle ? normalizeHandle(rawHandle) : null) ?? info.defaultHandle

  const store = createStore(identity.handle)
  store.loadSnapshot(await client.snapshot())

  const ui: Ui = {
    channelId: null,
    threadId: null,
    scroll: 0,
    selected: null,
    connected: false,
    help: false,
    notice: null,
    me: identity.handle,
  }
  const editor = createEditor()
  const term = createTerminal()
  let frame: Frame | null = null
  let pasting = false
  let loadingOlder = false
  let drawQueued = false

  const draw = () => {
    frame = render(store, ui, editor, term.cols, term.rows)
    term.draw(frame.lines, frame.cursor)
  }
  /** Coalesces bursts of events/keys into one redraw per tick. */
  const schedule = () => {
    if (drawQueued) return
    drawQueued = true
    setImmediate(() => {
      drawQueued = false
      draw()
    })
  }
  const notify = (text: string, style: string = S.error) => {
    ui.notice = { text, style }
    schedule()
  }
  const fail = (err: unknown) => notify(err instanceof Error ? err.message : String(err))

  const loadChannel = async (channelId: string) => {
    const page = await client.messages({ channel: channelId, limit: PAGE })
    store.loadPage(channelId, page.messages, PAGE)
    schedule()
  }

  const openChannel = (channelId: string) => {
    ui.channelId = channelId
    ui.threadId = null
    ui.selected = null
    ui.scroll = 0
    store.markRead(channelId)
    if (!store.messages.has(channelId)) loadChannel(channelId).catch(fail)
    schedule()
  }

  const openThread = (threadId: string) => {
    if (!ui.channelId) return
    const channelId = ui.channelId
    ui.threadId = threadId
    ui.selected = null
    ui.scroll = 0
    client
      .messages({ thread: threadId, limit: 500 })
      .then((page) => {
        store.addMessages(channelId, page.messages)
        schedule()
      })
      .catch(fail)
    schedule()
  }

  const cycleChannel = (delta: number) => {
    const items = store.sidebar()
    if (items.length === 0) return
    const i = items.findIndex((x) => x.id === ui.channelId)
    openChannel(items[(i + delta + items.length) % items.length]!.id)
  }

  const loadOlder = () => {
    const channelId = ui.channelId
    if (!channelId || ui.threadId || loadingOlder || !store.hasOlder.get(channelId)) return
    const first = store.messages.get(channelId)?.[0]
    if (!first) return
    loadingOlder = true
    client
      .messages({ channel: channelId, before: first.seq, limit: PAGE })
      .then((page) => {
        store.loadPage(channelId, page.messages, PAGE)
        schedule()
      })
      .catch(fail)
      .finally(() => {
        loadingOlder = false
      })
  }

  const quit = (stop: () => void) => {
    stop()
    term.restore()
    process.exit(0)
  }

  const runCommand = async (line: string, stop: () => void) => {
    const [cmd = '', ...rest] = line.slice(1).split(/\s+/)
    const arg = rest.join(' ')
    switch (cmd.toLowerCase()) {
      case 'q':
      case 'quit':
      case 'exit':
        return quit(stop)
      case 'help':
      case '?':
        ui.help = !ui.help
        return
      case 'c':
      case 'channel':
      case 'join': {
        const want = arg.replace(/^#/, '').toLowerCase()
        const hit = store.sidebar().find((x) => x.id === want || x.label.toLowerCase().includes(want))
        if (!want || !hit) return notify(`No channel matches "${arg}".`)
        return openChannel(hit.id)
      }
      case 'dm': {
        const [to, ...words] = rest
        if (!to || words.length === 0) return notify('Usage: /dm <handle> <message>')
        const res = await client.postMessage({ to: to.replace(/^@/, ''), body: words.join(' ') })
        store.apply({ type: 'channel.created', channel: res.channel }, ui.channelId)
        return openChannel(res.channel.id)
      }
      case 'resolve':
      case 'reopen': {
        if (!ui.threadId) return notify(`/${cmd} only works inside a thread.`)
        const res = await client.updateThread({ threadId: ui.threadId, status: cmd === 'resolve' ? 'resolved' : 'open' })
        store.apply({ type: 'thread.updated', thread: res.thread }, ui.channelId)
        const n = res.disconnectedActorIds.length
        return notify(cmd === 'resolve' ? `Thread resolved${n ? ` · ${n} agent(s) released` : ''}.` : 'Thread reopened.', S.ok)
      }
      default:
        return notify(`Unknown command /${cmd} — try /help.`)
    }
  }

  const submit = async (stop: () => void) => {
    const text = editor.text.trim()
    if (!text) return
    editor.clear()
    ui.scroll = 0
    try {
      if (text.startsWith('/') && !text.startsWith('//')) {
        await runCommand(text, stop)
      } else {
        if (!ui.channelId) return notify('No channel selected.')
        const body = text.startsWith('//') ? text.slice(1) : text
        await client.postMessage({ channel: ui.channelId, threadId: ui.threadId, body })
      }
    } catch (err) {
      if (!editor.text) editor.insert(text)
      fail(err instanceof ApiError && err.code ? `${err.message} (${err.code})` : err)
    }
    schedule()
  }

  const onKey = (stop: () => void) => (str: string | undefined, key: Key) => {
    const name = key.name
    if (key.ctrl && name === 'c') return quit(stop)
    if (name === 'paste-start' || name === 'paste-end') {
      pasting = name === 'paste-start'
      return
    }
    if (pasting) {
      editor.insert(name === 'return' || name === 'enter' ? '\n' : (str ?? ''))
      return schedule()
    }
    ui.notice = null

    if (ui.selected) {
      const ids = frame?.selectable ?? []
      const i = ids.indexOf(ui.selected)
      if (name === 'up') ui.selected = ids[Math.max(0, i - 1)] ?? ui.selected
      else if (name === 'down') ui.selected = i + 1 < ids.length ? ids[i + 1]! : null
      else if (name === 'escape') ui.selected = null
      else if (name === 'return') {
        const msg = store.messages.get(ui.channelId ?? '')?.find((m) => m.id === ui.selected)
        if (msg && !ui.threadId) openThread(msg.threadId ?? msg.id)
        else ui.selected = null
      } else if (name === 'pageup' || name === 'pagedown') ui.selected = null
      else {
        ui.selected = null
        if (str && !key.ctrl && !key.meta && str >= ' ') editor.insert(str)
      }
      if (ui.selected && frame?.atTop) loadOlder()
      return schedule()
    }

    const page = Math.max(1, term.rows - 5)
    switch (true) {
      case name === 'return' && key.meta:
        editor.insert('\n')
        break
      case name === 'return':
        void submit(stop)
        break
      case name === 'escape':
        if (ui.help) ui.help = false
        else if (ui.threadId) {
          ui.threadId = null
          ui.scroll = 0
        }
        break
      case name === 'up' && editor.text === '': {
        const ids = frame?.selectable ?? []
        ui.selected = ids[ids.length - 1] ?? null
        break
      }
      case name === 'pageup':
        ui.scroll += page
        if (frame?.atTop) loadOlder()
        break
      case name === 'pagedown':
        ui.scroll = Math.max(0, ui.scroll - page)
        break
      case key.ctrl && name === 'n':
        cycleChannel(1)
        break
      case key.ctrl && name === 'p':
        cycleChannel(-1)
        break
      case key.ctrl && name === 'l':
        term.invalidate()
        break
      case name === 'tab':
        if (ui.channelId) editor.complete(store.handles(ui.channelId, ui.threadId))
        break
      case name === 'backspace' && key.meta:
      case key.ctrl && name === 'w':
        editor.killWordBack()
        break
      case name === 'backspace':
        editor.backspace()
        break
      case name === 'delete' || (key.ctrl && name === 'd'):
        editor.del()
        break
      case (name === 'left' && (key.ctrl || key.meta)) || (key.meta && name === 'b'):
        editor.wordLeft()
        break
      case (name === 'right' && (key.ctrl || key.meta)) || (key.meta && name === 'f'):
        editor.wordRight()
        break
      case name === 'left' || (key.ctrl && name === 'b'):
        editor.left()
        break
      case name === 'right' || (key.ctrl && name === 'f'):
        editor.right()
        break
      case name === 'home' || (key.ctrl && name === 'a'):
        editor.home()
        break
      case name === 'end' || (key.ctrl && name === 'e'):
        editor.end()
        break
      case key.ctrl && name === 'u':
        editor.killToStart()
        break
      case key.ctrl && name === 'k':
        editor.killToEnd()
        break
      default:
        if (str && !key.ctrl && !key.meta && str >= ' ') editor.insert(str)
    }
    schedule()
  }

  // Initial channel: --channel, then #general, then the first sidebar entry.
  const items = store.sidebar()
  const wanted = str(flags.channel)?.replace(/^#/, '')
  const initial = items.find((x) => x.id === wanted) ?? items.find((x) => x.id === 'general') ?? items[0]

  let wasConnected = true
  const stop = client.subscribe(
    (event) => {
      store.apply(event, ui.channelId)
      if (event.type === 'channel.deleted' && event.channelId === ui.channelId) cycleChannel(0)
      if (!ui.channelId && event.type === 'channel.created') openChannel(event.channel.id)
      schedule()
    },
    (connected) => {
      ui.connected = connected
      // After a reconnect, resync whatever was missed while the stream was down.
      if (connected && !wasConnected) {
        void client
          .snapshot()
          .then((snap) => {
            store.loadSnapshot(snap)
            if (ui.channelId) return loadChannel(ui.channelId)
          })
          .catch(fail)
      }
      wasConnected = connected
      schedule()
    },
  )

  term.start(onKey(stop), draw)
  if (initial) openChannel(initial.id)
  draw()

  await new Promise<never>(() => {
    // Runs until quit() exits the process.
  })
}
