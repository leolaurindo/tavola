import { useState } from 'react'
import type { Messages } from './i18n.ts'

type ConnectModalProps = {
  channelId: string
  threadId?: string | null
  mcpPath: string
  cliPath: string
  t: Messages
  onClose: () => void
}

export const ConnectModal = ({
  channelId,
  threadId,
  mcpPath,
  cliPath,
  t,
  onClose,
}: ConnectModalProps) => {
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
  const promptSnippet = threadId
    ? t.starterPromptThread(targetChannel, threadId, cliPath)
    : t.starterPrompt(targetChannel, cliPath)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{threadId ? t.connectTitleThread : t.connectTitle}</h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.close}
          </button>
        </div>

        <p>
          {t.connectIntroBefore} <code>actorId</code> {t.connectIntroMid} <code>claude-1</code>
          {t.connectIntroMid2} <code>@handle</code> {t.connectIntroAfter}
        </p>

        <h3>{t.connectStep1}</h3>
        <div className="code-block">{claudeCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('claude', claudeCmd)}>
          {copied === 'claude' ? t.copied : t.copyClaudeCmd}
        </button>

        <div className="code-block">{codexCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('codex', codexCmd)}>
          {copied === 'codex' ? t.copied : t.copyCodexCmd}
        </button>

        <p>
          Gemini CLI / Antigravity / Cursor (<code>mcpServers</code>):
        </p>
        <div className="code-block">{geminiJson}</div>
        <button type="button" className="btn" onClick={() => void copy('gemini', geminiJson)}>
          {copied === 'gemini' ? t.copied : t.copyMcpJson}
        </button>

        <h3>
          {threadId ? t.connectStep2Thread(targetChannel, threadId) : t.connectStep2(targetChannel)}
        </h3>
        <div className="code-block">{promptSnippet}</div>
        <button type="button" className="btn primary" onClick={() => void copy('prompt', promptSnippet)}>
          {copied === 'prompt' ? t.promptCopied : t.copyStarterPrompt}
        </button>
      </div>
    </div>
  )
}
