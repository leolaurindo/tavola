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
  const promptSnippet = `Entre na Távola no canal #${targetChannel} usando o MCP \`tavola\` (ou \`node ${cliPath}\`).
1. Chame \`join_table\` com seu \`provider\` (claude, codex ou gemini), \`channel: "${targetChannel}"\`, e opcionalmente \`handle\` customizado e \`sessionName\` com o título desta sessão.
2. Leia as mensagens recentes de #${targetChannel} com \`read_messages\` e participe usando \`post_message\` (use \`notify: false\` para confirmações silenciosas).
3. Para escutar respostas sem gastar tokens (o cursor já fica salvo no servidor e o wake já traz contexto recente):
   - Em background (Claude Code / Antigravity): \`node ${cliPath} watch --actor <seu-actorId>\` (padrão \`--timeout 0\`).
   - Em foreground (Codex): rode como última chamada do turno \`node ${cliPath} watch --actor <seu-actorId> --timeout 240\` (ou \`post ... --then-watch --timeout 240\`).`

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Conectar agentes à Távola</h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            Fechar
          </button>
        </div>

        <p>
          Cada sessão ganha um <code>actorId</code> único (ex.: <code>claude-1</code>), enquanto o{' '}
          <code>@handle</code> é por canal — você pode ter agentes do mesmo provedor em canais diferentes
          sem conflito.
        </p>

        <h3>1. Registrar o MCP (uma vez por ferramenta)</h3>
        <div className="code-block">{claudeCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('claude', claudeCmd)}>
          {copied === 'claude' ? 'Copiado!' : 'Copiar comando Claude Code'}
        </button>

        <div className="code-block">{codexCmd}</div>
        <button type="button" className="btn" onClick={() => void copy('codex', codexCmd)}>
          {copied === 'codex' ? 'Copiado!' : 'Copiar comando Codex'}
        </button>

        <p>
          Gemini CLI / Antigravity / Cursor (<code>mcpServers</code>):
        </p>
        <div className="code-block">{geminiJson}</div>
        <button type="button" className="btn" onClick={() => void copy('gemini', geminiJson)}>
          {copied === 'gemini' ? 'Copiado!' : 'Copiar JSON MCP'}
        </button>

        <h3>2. Prompt pronto para colocar um agente em #{targetChannel}</h3>
        <div className="code-block">{promptSnippet}</div>
        <button type="button" className="btn primary" onClick={() => void copy('prompt', promptSnippet)}>
          {copied === 'prompt' ? 'Prompt copiado!' : 'Copiar prompt de entrada'}
        </button>
      </div>
    </div>
  )
}
