import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { WEB_DIST_DIR } from './paths.ts'
import { createTavola } from './board.ts'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

const dataDir = process.env.TAVOLA_DATA ?? join(homedir(), '.tavola')
const dbPath = process.env.TAVOLA_DB ?? join(dataDir, 'db.sqlite')
const host = process.env.TAVOLA_HOST ?? '127.0.0.1'
const port = Number.parseInt(process.env.TAVOLA_PORT ?? '4788', 10)
const distDir = WEB_DIST_DIR

const tavola = createTavola({ dbPath })

const serveStatic = (pathname: string): { status: number; type: string; body: Buffer } | null => {
  if (!existsSync(distDir)) return null
  const clean = pathname === '/' ? '/index.html' : pathname
  const candidate = resolve(distDir, `.${clean}`)
  if (!candidate.startsWith(distDir)) return null

  const filePath = existsSync(candidate) && statSync(candidate).isFile()
    ? candidate
    : join(distDir, 'index.html')

  if (!existsSync(filePath)) return null
  const type = MIME[extname(filePath)] ?? 'application/octet-stream'
  return { status: 200, type, body: readFileSync(filePath) }
}

const server = createServer(async (req, res) => {
  try {
    const handled = await tavola.handleRequest(req, res, { prefix: '/api' })
    if (handled) return

    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const asset = serveStatic(url.pathname)
    if (asset) {
      res.writeHead(asset.status, { 'content-type': asset.type })
      res.end(asset.body)
      return
    }

    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Távola daemon is running. Build the web UI with `npm run build` or run `npm run dev`.\n')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error'
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({ ok: false, status: 500, error: message }))
  }
})

// Disable total request timeout so long-poll (`GET /api/watch`) and SSE (`GET /api/events`) stay open indefinitely.
server.requestTimeout = 0
server.headersTimeout = 60_000

server.listen(port, host, () => {
  process.stdout.write(`Távola listening at http://${host}:${port} (db: ${dbPath})\n`)
})

const shutdown = () => {
  server.close(() => {
    tavola.close()
    process.exit(0)
  })
  server.closeAllConnections()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
