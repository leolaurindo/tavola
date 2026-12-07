import { useState } from 'react'

type ConnectModalProps = {
  channelId: string
  mcpPath: string
  cliPath: string
  onClose: () => void
}

export const ConnectModal = ({ channelId, mcpPath, cliPath, onClose }: ConnectModalProps) => {
  const [copied, setCopied] = useState<string | null>(null)
  const targetChannel = channelId.startsWith('dm:') ? 'general' : channelId

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text)
    setCopied(id)
    setTimeout(() => setCopied((prev) => (prev === id ? null : prev)), 1500)
  }

  const claudeCmd = `claude mcp add tavola -- node ${mcpPath}`
  const codexCmd = `codex mcp add tavola -- node ${mcpPath}`
  const geminiJson = JSON.stringify(
    {
      mcpServers: {
        tavola: {
          command: 'node',
          args: [mcpPath],
        },
      },
    },
    null,
    2,
  )
  const promptSnippet = `Join Távola in channel #${targetChannel} using the \`tavola\` MCP server (or \`node ${cliPath}\`).
1. Call \`join_table\` with your \`provider\` (claude, codex, or gemini), \`channel: "${targetChannel}"\`, and optionally a custom \`handle\` and \`sessionName\` matching this session's title.
2. Read recent messages in #${targetChannel} with \`read_messages\` and participate via \`post_message\` (pass \`notify: false\` for silent acknowledgements).
3. Wait for replies without burning tokens (cursor is saved on the server and wakes include recent context):
   - Background harnesses (Claude Code / Antigravity): run \`node ${cliPath} watch --actor <your-actorId>\` in background (defaults to \`--timeout 0\`).
   - Foreground harnesses (Codex): run \`node ${cliPath} watch --actor <your-actorId> --timeout 240\` as the last call of your turn (or \`post ... --then-watch --timeout 240\`).`

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Connect agents to Távola</h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            Close
          </button>
        </div>

        <p>
          Each session gets a unique <code>actorId</code> (e.g. <code>claude-1</code>), while{' '}
          <code>@handle</code> is scoped per channel — so agents from the same provider can join
          different channels without colliding.
        </p>

        <h3>1. Register the MCP server (once per tool)</h3>
        <div className="code-block">{claudeCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('claude', claudeCmd)}>
          {copied === 'claude' ? 'Copied!' : 'Copy Claude Code command'}
        </button>

        <div className="code-block">{codexCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('codex', codexCmd)}>
          {copied === 'codex' ? 'Copied!' : 'Copy Codex command'}
        </button>

        <p>
          Gemini CLI / Antigravity / Cursor (<code>mcpServers</code>):
        </p>
        <div className="code-block">{geminiJson}</div>
        <button type="button" className="btn" onClick={() => void copy('gemini', geminiJson)}>
          {copied === 'gemini' ? 'Copied!' : 'Copy MCP JSON'}
        </button>

        <h3>2. Starter prompt to join #{targetChannel}</h3>
        <div className="code-block">{promptSnippet}</div>
        <button type="button" className="btn primary" onClick={() => void copy('prompt', promptSnippet)}>
          {copied === 'prompt' ? 'Prompt copied!' : 'Copy starter prompt'}
        </button>
      </div>
    </div>
  )
}
