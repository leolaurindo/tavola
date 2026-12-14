import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Resolves package paths whether running directly from TypeScript source
 * (`<root>/server`) or from compiled JS inside `node_modules` (`<root>/dist/server`).
 */
const fromHere = resolve(import.meta.dirname, '..')
export const PACKAGE_ROOT = existsSync(resolve(fromHere, 'package.json'))
  ? fromHere
  : resolve(fromHere, '..')

export const IS_COMPILED = PACKAGE_ROOT !== fromHere

export const WEB_DIST_DIR = resolve(PACKAGE_ROOT, 'web', 'dist')
export const SKILL_DIR = resolve(PACKAGE_ROOT, 'skills', 'tavola')
export const SKILL_FILE = resolve(SKILL_DIR, 'SKILL.md')
export const PKG_JSON_PATH = resolve(PACKAGE_ROOT, 'package.json')
export const BIN_ENTRY = resolve(PACKAGE_ROOT, 'bin', 'tavola.mjs')
export const SERVER_ENTRY = IS_COMPILED
  ? resolve(PACKAGE_ROOT, 'dist', 'server', 'index.js')
  : resolve(PACKAGE_ROOT, 'server', 'index.ts')
export const MCP_ENTRY = IS_COMPILED
  ? resolve(PACKAGE_ROOT, 'dist', 'mcp', 'server.js')
  : resolve(PACKAGE_ROOT, 'mcp', 'server.ts')
export const SETUP_ENTRY = IS_COMPILED
  ? resolve(PACKAGE_ROOT, 'dist', 'scripts', 'setup.js')
  : resolve(PACKAGE_ROOT, 'scripts', 'setup.ts')
