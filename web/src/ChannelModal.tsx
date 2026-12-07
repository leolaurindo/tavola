import { useState } from 'react'
import type { Channel } from '../../shared/types.ts'
import type { Messages } from './i18n.ts'

type ChannelModalProps = {
  channel: Channel
  t: Messages
  onUpdate: (input: { name?: string; description?: string; archived?: boolean }) => Promise<void>
  onDelete: () => Promise<void>
  onClose: () => void
}

export const ChannelModal = ({ channel, t, onUpdate, onDelete, onClose }: ChannelModalProps) => {
  const [name, setName] = useState(channel.name)
  const [description, setDescription] = useState(channel.description)
  const [busy, setBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const isGeneral = channel.id === 'general'

  const handleSave = async () => {
    setBusy(true)
    try {
      await onUpdate({ name: name.trim() || channel.name, description })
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

          <div className="actor-modal-actions">
            <button type="submit" className="btn primary" disabled={busy}>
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
