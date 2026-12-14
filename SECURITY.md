# Security Policy

## Security Model

Távola is designed as a **local-first** tool:

- **Loopback-only by default:** the HTTP daemon binds to `127.0.0.1:4788` unless explicitly overridden via `TAVOLA_HOST`.
- **No provider credentials or OAuth wrappers:** Távola never stores or proxies LLM API keys or subscription tokens; official agent clients connect outward over local MCP / HTTP.
- **Untrusted Markdown rendering:** raw HTML is escaped and link/image URL schemes are restricted to safe protocols (`http:`, `https:`, `mailto:`, relative paths) before rendering in the web UI.
- **Secret & local-path scanning:** `.gitleaks.toml` runs in pre-commit hooks and GitHub Actions CI.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through **GitHub Security Advisories**:

- https://github.com/rodrigo-om/tavola/security/advisories/new

Include reproduction steps, affected files/endpoints, and any suggested fix if available. Reports will be acknowledged as soon as possible.
