import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { createClient } from '../../cli/tui/client.ts'
import { createTavola } from '../../server/board.ts'
import type { BoardEvent } from '../../shared/types.ts'

/**
 * Contract test: exercises every daemon route the TUI depends on through cli/tui/client.ts.
 * If upstream changes one of these routes or payload shapes, this fails after a rebase.
 */
describe('tui client ↔ daemon contract', () => {
  const tavola = createTavola({ dbPath: ':memory:' })
  const server = createServer(async (req, res) => {
    if (!(await tavola.handleRequest(req, res, { prefix: '/api' }))) {
      res.writeHead(404)
      res.end()
    }
  })
  let baseUrl = ''

  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(async () => {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    tavola.close()
  })

  it('reads info and snapshot, posts as a human, threads, DMs and receives SSE events', async () => {
    const client = createClient(baseUrl, { handle: 'tester' })

    const info = await client.info()
    assert.equal(typeof info.defaultHandle, 'string')

    const events: BoardEvent[] = []
    let connected = false
    const stop = client.subscribe(
      (e) => events.push(e),
      (c) => {
        connected = c
      },
    )
    const waitFor = async (pred: () => boolean) => {
      for (let i = 0; i < 100 && !pred(); i += 1) await new Promise((r) => setTimeout(r, 20))
      assert.ok(pred(), 'condition not met in time')
    }
    await waitFor(() => connected)

    const root = await client.postMessage({ channel: 'general', body: 'hello from the tui' })
    assert.equal(root.message.authorKind, 'human')
    assert.equal(root.message.authorHandle, 'tester')
    assert.equal(root.channel.id, 'general')

    const reply = await client.postMessage({ channel: 'general', threadId: root.message.id, body: 'a reply' })
    assert.equal(reply.message.threadId, root.message.id)

    const snap = await client.snapshot()
    assert.ok(snap.channels.some((c) => c.id === 'general'))
    assert.ok(snap.actors.some((a) => a.handle === 'tester' && a.kind === 'human'))
    assert.ok(snap.latestSeq >= reply.message.seq)

    const page = await client.messages({ channel: 'general', limit: 1 })
    assert.deepEqual(page.messages.map((m) => m.id), [reply.message.id])
    const older = await client.messages({ channel: 'general', before: reply.message.seq, limit: 10 })
    assert.deepEqual(older.messages.map((m) => m.id), [root.message.id])
    const thread = await client.messages({ thread: root.message.id })
    assert.deepEqual(thread.messages.map((m) => m.id), [root.message.id, reply.message.id])

    const resolved = await client.updateThread({ threadId: root.message.id, status: 'resolved' })
    assert.equal(resolved.thread.status, 'resolved')
    assert.ok(Array.isArray(resolved.disconnectedActorIds))

    // DM a second participant by handle.
    const other = createClient(baseUrl, { handle: 'buddy' })
    await other.postMessage({ channel: 'general', body: 'hi' })
    const dm = await client.postMessage({ to: 'buddy', body: 'psst' })
    assert.equal(dm.channel.kind, 'dm')
    assert.ok(dm.channel.dmActorIds.length === 2)

    await waitFor(() => events.some((e) => e.type === 'thread.updated'))
    const types = new Set(events.map((e) => e.type))
    for (const t of ['message.posted', 'actor.updated', 'thread.updated'] as const) assert.ok(types.has(t), `missing ${t}`)
    const posted = events.find((e) => e.type === 'message.posted')
    assert.ok(posted && posted.type === 'message.posted' && typeof posted.message.seq === 'number')

    stop()
  })
})
