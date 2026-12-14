#!/usr/bin/env node
import { existsSync } from 'node:fs'

const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10)
if (major < 24) {
  process.stderr.write(
    `Távola requires Node.js 24+ (detected v${process.versions.node}).\n` +
      'Upgrade Node.js (https://nodejs.org) and try again.\n',
  )
  process.exit(1)
}

const inNodeModules = import.meta.url.includes('/node_modules/')
const source = new URL('../cli/tavola.ts', import.meta.url)
const compiled = new URL('../dist/cli/tavola.js', import.meta.url)

if (!inNodeModules && existsSync(source)) {
  await import(source.href)
} else if (existsSync(compiled)) {
  await import(compiled.href)
} else {
  process.stderr.write('Távola build output not found. Run `npm run build` first.\n')
  process.exit(1)
}
