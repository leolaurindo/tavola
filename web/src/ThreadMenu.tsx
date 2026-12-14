import { useEffect, useRef, useState } from 'react'
import { CopyButton } from './CopyButton.tsx'
import type { Messages } from './i18n.ts'
import { DownloadIcon, MoreIcon } from './icons.tsx'

type ThreadMenuProps = {
  /** Builds the thread's Markdown (main message + replies) on demand. */
  buildText: () => Promise<string>
  onDownload: () => void
  onCopied: (text: string) => void
  downloading: boolean
  t: Messages
}

/** Hover-revealed "⋯" popup on a thread's main message with thread-wide copy/export actions. */
export const ThreadMenu = ({ buildText, onDownload, onCopied, downloading, t }: ThreadMenuProps) => {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    },
    [],
  )

  const closeSoon = () => {
    // Leave the "Copied!" confirmation visible briefly before the popup goes away.
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 700)
  }

  return (
    <div className="thread-menu" ref={wrapRef}>
      <button
        type="button"
        className={`btn ghost more-btn ${open ? 'open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={t.threadActions}
        aria-label={t.threadActions}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreIcon />
      </button>
      {open && (
        <div className="menu-popup" role="menu">
          <CopyButton
            text={buildText}
            t={t}
            title={t.copyThreadTitle}
            variant="inline"
            buttonClass="menu-item"
            role="menuitem"
            onCopied={(text) => {
              onCopied(text)
              closeSoon()
            }}
          >
            {t.copyWithReplies}
          </CopyButton>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            disabled={downloading}
            title={t.exportThreadTitle}
            onClick={() => {
              onDownload()
              setOpen(false)
            }}
          >
            <DownloadIcon />
            <span>{t.exportThreadBtn}</span>
          </button>
        </div>
      )}
    </div>
  )
}
