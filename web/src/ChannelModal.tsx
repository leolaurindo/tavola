import { useState } from 'react'
import type { Channel } from '../../shared/types.ts'
import type { Messages } from './i18n.ts'

type ChannelModalProps = {
  channel: Channel
  globalMaxAgentTurns: number
  t: Messages
  onUpdate: (input: {
    name?: string
    description?: string
    archived?: boolean
    maxAgentTurns?: number | null
  }) => Promise<void>
  onDelete: () => Promise<void>
  onClose: () => void
}

const CHANNEL_PRESETS = [2, 4, 8, 12, 0] as const

export const ChannelModal = ({
  channel,
  globalMaxAgentTurns,
  t,
  onUpdate,
  onDelete,
  onClose,
}: ChannelModalProps) => {
  const [name, setName] = useState(channel.name)
  const [description, setDescription] = useState(channel.description)
  const [turnsDraft, setTurnsDraft] = useState(
    channel.maxAgentTurns === null ? '' : String(channel.maxAgentTurns),
  )
  const [busy, setBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const isGeneral = channel.id === 'general'

  const trimmedTurns = turnsDraft.trim()
  const parsedTurns = trimmedTurns === '' ? null : Number.parseInt(trimmedTurns, 10)
  const turnsValid =
    parsedTurns === null ||
    (Number.isFinite(parsedTurns) &&
      String(parsedTurns) === trimmedTurns &&
      parsedTurns >= 0 &&
      parsedTurns <= 1000)

  const handleSave = async () => {
    if (!turnsValid) return
    setBusy(true)
    try {
      await onUpdate({
        name: name.trim() || channel.name,
        description,
        maxAgentTurns: parsedTurns,
      })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const handleToggleArchive = async () => {
    setBusy(true)
    try {
      await onUpdate({ archived: !channel.archived })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    setBusy(true)
    try {
      await onDelete()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal channel-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            {t.channelSettings} · #{channel.id}
          </h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.close}
          </button>
        </div>

        <form
          className="channel-form"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSave()
          }}
        >
          <label className="form-field">
            <span>{t.channelNameLabel}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={48} />
          </label>

          <label className="form-field">
            <span>{t.channelDescLabel}</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t.channelDescPlaceholder}
              maxLength={240}
            />
          </label>

          <label className="form-field">
            <span>{t.channelMaxTurnsLabel}</span>
            <p className="field-hint">{t.channelMaxTurnsHint}</p>
            <div className="preset-row">
              <button
                type="button"
                className={`btn preset-chip ${parsedTurns === null ? 'active' : ''}`}
                onClick={() => setTurnsDraft('')}
              >
                {t.inheritGlobal(globalMaxAgentTurns)}
              </button>
              {CHANNEL_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`btn preset-chip ${turnsValid && parsedTurns === n ? 'active' : ''}`}
                  onClick={() => setTurnsDraft(String(n))}
                >
                  {n === 0 ? t.unlimitedTurns : n}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={0}
              max={1000}
              step={1}
              value={turnsDraft}
              onChange={(e) => setTurnsDraft(e.target.value)}
              placeholder={t.inheritGlobal(globalMaxAgentTurns)}
            />
          </label>

          <div className="actor-modal-actions">
            <button type="submit" className="btn primary" disabled={busy || !turnsValid}>
              {t.saveChanges}
            </button>
            {!isGeneral && (
              <button type="button" className="btn" disabled={busy} onClick={() => void handleToggleArchive()}>
                {channel.archived ? t.unarchiveChannel : t.archiveChannel}
              </button>
            )}
          </div>
        </form>

        {!isGeneral && (
          <div className="danger-zone">
            {!confirmingDelete ? (
              <button
                type="button"
                className="btn danger"
                disabled={busy}
                onClick={() => setConfirmingDelete(true)}
              >
                {t.deleteChannel}
              </button>
            ) : (
              <div className="danger-confirm">
                <span>{t.confirmDeleteChannel(channel.name)}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn danger-solid"
                    disabled={busy}
                    onClick={() => void handleDelete()}
                  >
                    {t.confirmDeleteBtn}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => setConfirmingDelete(false)}
                  >
                    {t.cancel}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
