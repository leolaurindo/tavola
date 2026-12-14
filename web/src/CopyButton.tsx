import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Messages } from './i18n.ts'
import { CheckIcon, CopyIcon, FailIcon } from './icons.tsx'

type CopyButtonProps = {
  /** Text to copy, or a loader for content that must be fetched first (e.g. a full thread). */
  text: string | (() => Promise<string>)
  t: Messages
  /** Tooltip / accessible name while idle. Defaults to "Copy message as Markdown". */
  title?: string
  /** Optional visible label next to the icon. Icon-only when omitted. */
  children?: ReactNode
  /** `message` hides the button until the message is hovered; `inline` is always visible. */
  variant?: 'message' | 'inline'
  /** Base button classes; defaults to the ghost button style. */
  buttonClass?: string
  /** Called with the copied text after a successful copy. */
  onCopied?: (text: string) => void
  /** ARIA role override, e.g. `menuitem` inside a popup menu. */
  role?: string
}

const legacyCopy = (text: string): void => {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try {
    if (!document.execCommand('copy')) throw new Error('copy failed')
  } finally {
    document.body.removeChild(ta)
  }
}

/** Writes to the clipboard and resolves with the text that was copied. */
const writeClipboard = async (source: string | (() => Promise<string>)): Promise<string> => {
  const modern = Boolean(navigator.clipboard && window.isSecureContext)
  if (typeof source === 'string') {
    if (modern) await navigator.clipboard.writeText(source)
    else legacyCopy(source)
    return source
  }
  // Pass the pending text straight to the clipboard so the click's user activation is kept
  // while the content is still being fetched (required by Safari, harmless elsewhere).
  const pendingText = source()
  if (modern && typeof ClipboardItem !== 'undefined') {
    const pendingBlob = pendingText.then((text) => new Blob([text], { type: 'text/plain' }))
    pendingBlob.catch(() => {}) // Rejection is surfaced via `pendingText` below.
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': pendingBlob })])
      return await pendingText
    } catch {
      // Clipboard refused the deferred item; retry with plain text below.
    }
  }
  const text = await pendingText
  if (modern) await navigator.clipboard.writeText(text)
  else legacyCopy(text)
  return text
}

/** Copies Markdown to the clipboard, showing a check (or cross) for 1.5s. */
export const CopyButton = ({
  text,
  t,
  title,
  children,
  variant = 'message',
  buttonClass = 'btn ghost',
  onCopied,
  role,
}: CopyButtonProps) => {
  const [state, setState] = useState<'idle' | 'busy' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const handleCopy = async () => {
    if (state === 'busy') return
    setState('busy')
    try {
      const copied = await writeClipboard(text)
      setState('copied')
      onCopied?.(copied)
    } catch {
      setState('failed')
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1500)
  }

  const idleTitle = title ?? t.copyMessage
  const label = state === 'copied' ? t.copied : state === 'failed' ? t.copyFailed : idleTitle
  const variantClass = variant === 'message' ? 'copy-btn' : 'icon-action'

  return (
    <button
      type="button"
      role={role}
      className={`${buttonClass} ${variantClass} ${state !== 'idle' ? `visible ${state}` : ''}`}
      onClick={() => void handleCopy()}
      title={label}
      aria-label={children ? undefined : label}
      disabled={state === 'busy'}
    >
      {state === 'copied' ? <CheckIcon /> : state === 'failed' ? <FailIcon /> : <CopyIcon />}
      {children && <span>{state === 'copied' ? t.copied : children}</span>}
    </button>
  )
}
