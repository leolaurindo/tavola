import { useState } from 'react'
import type { Actor } from '../../shared/types.ts'
import type { Messages } from './i18n.ts'
import { ProviderIcon } from './ProviderIcon.tsx'

type ActorModalProps = {
  actor: Actor
  activeChannelId: string
  t: Messages
  onSelectChannel: (channelId: string) => void
  onMention: (mention: string) => void
  onDisconnect: (opts: { leaveChannel: boolean }) => Promise<void>
  onClose: () => void
}

export const ActorModal = ({
  actor,
  activeChannelId,
  t,
  onSelectChannel,
  onMention,
  onDisconnect,
  onClose,
}: ActorModalProps) => {
  const [copied, setCopied] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const channelMembership = actor.channels.find((m) => m.channelId === activeChannelId)
  const displayHandle = channelMembership?.handle ?? actor.handle
  const canDisconnect = actor.kind === 'agent' && actor.presence === 'listening'
  const canRemoveFromChannel = actor.kind === 'agent' && channelMembership !== undefined

  const handleDisconnect = async (leaveChannel: boolean) => {
    setBusy(true)
    try {
      await onDisconnect({ leaveChannel })
      onClose()
    } finally {
      setBusy(false)
    }
  }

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
            <ProviderIcon provider={actor.provider} size={18} label={t.providerLabels[actor.provider]} />
            <h2>@{displayHandle}</h2>
            <span className="badge">{actor.id}</span>
          </div>
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.close}
          </button>
        </div>

        <div className="meta-grid">
          <div className="meta-row">
            <span className="meta-label">{t.actorProvider}</span>
            <span className="meta-value">{actor.provider}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">{t.actorStatus}</span>
            <span className={`meta-value ${actor.presence === 'dropped' ? 'status-dropped' : ''}`}>
              {t.presenceLabel(actor.presence)}
            </span>
          </div>

          <div className="meta-row">
            <span className="meta-label">{t.actorHarness}</span>
            <span className="meta-value">{actor.harness || t.actorHarnessUnknown}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">{t.actorSessionDesktop}</span>
            <span className="meta-value">{actor.sessionName || '—'}</span>
          </div>

          <div className="meta-row">
            <span className="meta-label">{t.actorSessionCli}</span>
            <div className="meta-copy">
              <code>{actor.sessionId || '—'}</code>
              {actor.sessionId && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void copy('sid', actor.sessionId)}
                >
                  {copied === 'sid' ? t.copied : t.copy}
                </button>
              )}
            </div>
          </div>

          <div className="meta-row">
            <span className="meta-label">{t.actorWorkspace}</span>
            <div className="meta-copy">
              <code className="meta-path">{actor.cwd || '—'}</code>
              {actor.cwd && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void copy('cwd', actor.cwd)}
                >
                  {copied === 'cwd' ? t.copied : t.copy}
                </button>
              )}
            </div>
          </div>

          {actor.role && (
            <div className="meta-row">
              <span className="meta-label">{t.actorRole}</span>
              <span className="meta-value">{actor.role}</span>
            </div>
          )}

          <div className="meta-row">
            <span className="meta-label">{t.actorChannels(actor.channels.length)}</span>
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
            {t.mentionHandle(displayHandle)}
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
              {t.mentionExact(actor.id)}
            </button>
          )}
          {canDisconnect && (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => void handleDisconnect(false)}
            >
              {t.disconnectWatch}
            </button>
          )}
          {canRemoveFromChannel && (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => void handleDisconnect(true)}
            >
              {t.removeFromChannel(activeChannelId)}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
