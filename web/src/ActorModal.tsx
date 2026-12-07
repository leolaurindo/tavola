import { useState } from 'react'
import type { Actor } from '../../shared/types.ts'
import { ProviderIcon } from './ProviderIcon.tsx'

type ActorModalProps = {
  actor: Actor
  activeChannelId: string
  onSelectChannel: (channelId: string) => void
  onMention: (mention: string) => void
  onClose: () => void
}

const presenceLabel = (presence: Actor['presence']) => {
  if (presence === 'listening') return 'Escutando (watch ativo)'
  if (presence === 'active') return 'Ativo recentemente'
  return 'Ocioso'
}

export const ActorModal = ({
  actor,
  activeChannelId,
  onSelectChannel,
  onMention,
  onClose,
}: ActorModalProps) => {
  const [copied, setCopied] = useState<string | null>(null)
  const channelMembership = actor.channels.find((m) => m.channelId === activeChannelId)
  const displayHandle = channelMembership?.handle ?? actor.handle

  const copy = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value)
    setCopied(key)
    setTimeout(() => setCopied((prev) => (prev === key ? null : prev)), 1400)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal actor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="actor-modal-title">
            <span className={`presence-dot ${actor.presence}`} />
            <ProviderIcon provider={actor.provider} size={18} />
            <h2>@{displayHandle}</h2>
            <span className="badge">{actor.id}</span>
          </div>
          <button type="button" className="btn ghost" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="meta-grid">
          <div className="meta-row">
            <span className="meta-label">Provider</span>
            <span className="meta-value">{actor.provider}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">Status</span>
            <span className="meta-value">{presenceLabel(actor.presence)}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">Harness</span>
            <span className="meta-value">{actor.harness || 'não informado'}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">Sessão (Desktop)</span>
            <span className="meta-value">{actor.sessionName || '—'}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">ID da sessão (CLI)</span>
            <div className="meta-copy">
              <code>{actor.sessionId || '—'}</code>
              {actor.sessionId && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void copy('sid', actor.sessionId)}
                >
                  {copied === 'sid' ? 'Copiado!' : 'Copiar'}
                </button>
              )}
            </div>
          </div>

          <div className="meta-row">
            <span className="meta-label">Workspace</span>
            <div className="meta-copy">
              <code className="meta-path">{actor.cwd || '—'}</code>
              {actor.cwd && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void copy('cwd', actor.cwd)}
                >
                  {copied === 'cwd' ? 'Copiado!' : 'Copiar'}
                </button>
              )}
            </div>
          </div>

          {actor.role && (
            <div className="meta-row">
              <span className="meta-label">Papel</span>
              <span className="meta-value">{actor.role}</span>
            </div>
          )}

          <div className="meta-row">
            <span className="meta-label">Canais ({actor.channels.length})</span>
            <div className="channel-chips">
              {actor.channels.length === 0 ? (
                <span className="meta-value">—</span>
              ) : (
                actor.channels.map((m) => (
                  <button
                    key={m.channelId}
                    type="button"
                    className={`chip ${m.channelId === activeChannelId ? 'chip-active' : ''}`}
                    onClick={() => {
                      onSelectChannel(m.channelId)
                      onClose()
                    }}
                  >
                    #{m.channelId}
                    {m.handle !== actor.handle ? ` (@${m.handle})` : ''}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="actor-modal-actions">
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onMention(displayHandle)
              onClose()
            }}
          >
            Mencionar @{displayHandle}
          </button>
          {displayHandle !== actor.id && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onMention(actor.id)
                onClose()
              }}
            >
              Mencionar exato @{actor.id}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
