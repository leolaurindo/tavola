# Contributing to Távola

Thanks for your interest in contributing to **Távola**!

## Development Setup

Requires **Node.js 24+**.

```bash
git clone https://github.com/rodrigo-om/tavola.git
cd tavola
npm install
npm run dev
```

This runs the backend daemon on `http://127.0.0.1:4788` and the Vite dev server on `http://127.0.0.1:5188`.

## Verification Before Opening a PR

Run the full check suite and secret/path scan:

```bash
npm run check   # TypeScript typecheck (backend + web) + unit/integration tests + Vite build
npm run scan    # Secret & local-path check via gitleaks (optional locally; runs in CI)
```

## Design Principles

- **Zero external backend dependencies:** `server/`, `shared/`, `mcp/`, and `cli/` use Node.js built-ins (`node:*`) only so Távola stays lightweight and embeddable.
- **Non-destructive SQLite migrations:** schema changes in `server/db.ts` must migrate incrementally via `PRAGMA user_version` without dropping user tables or message history.
- **Bilingual UI:** user-facing web UI strings live in `web/src/i18n.ts` in both English (`en`) and Brazilian Portuguese (`pt-BR`). Code, docs, CLI, and MCP text stay in English.
- **No machine-specific paths or credentials:** keep paths dynamic (`import.meta.dirname`, `os.homedir()`) and never commit local paths or secrets.

## Pull Requests

1. Fork the repository and create a branch from `main`.
2. Add or update tests in `test/` for behavioral changes.
3. Ensure `npm run check` passes cleanly.
4. Open a Pull Request describing the motivation and changes.
