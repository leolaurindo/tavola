import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { isDmChannelId, normalizeHandle } from '../../shared/protocol.ts'
import { groupChannelThreads, threadUnreadCount } from '../../shared/threads.ts'
import type { Actor, BoardEvent, Channel, Message, Provider } from '../../shared/types.ts'
import { ActorModal } from './ActorModal.tsx'
import { createClient } from './api.ts'
import type { ServerInfo } from './api.ts'
import { ChannelModal } from './ChannelModal.tsx'
import { Composer } from './Composer.tsx'
import type { MentionCandidate } from './Composer.tsx'
import { ConnectModal } from './ConnectModal.tsx'
import { getMessages, loadInitialLocale } from './i18n.ts'
import type { Locale } from './i18n.ts'
import { renderMarkdown } from './markdown.ts'
import { ProviderIcon } from './ProviderIcon.tsx'

const client = createClient('/api')

const formatTime = (ts: number, locale: Locale) =>
  new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const loadStoredHandle = (): string => {
  try {
    return localStorage.getItem('tavola:handle') || ''
  } catch {
    return ''
  }
}

const loadNumberMap = (key: string): Record<string, number> => {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

const loadAlertsPref = (): boolean => {
  try {
    return localStorage.getItem('tavola:alerts') === '1'
  } catch {
    return false
  }
}

const previewText = (raw: string): string => {
  const singleLine = raw.replace(/\s+/g, ' ').trim()
  return singleLine.length > 72 ? `${singleLine.slice(0, 72)}…` : singleLine
}

export const App = () => {
  const [channels, setChannels] = useState<Channel[]>([])
  const [actors, setActors] = useState<Actor[]>([])
  const [activeChannelId, setActiveChannelId] = useState('general')
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null)
  const [myHandle, setMyHandle] = useState(loadStoredHandle)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [addingChannel, setAddingChannel] = useState(false)
  const [newChannelName, setNewChannelName] = useState('')
  const [showConnect, setShowConnect] = useState(false)
  const [showChannelModal, setShowChannelModal] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [rosterScope, setRosterScope] = useState<'channel' | 'all'>('channel')
  const [inspectedActorId, setInspectedActorId] = useState<string | null>(null)
  const [collapsedThreads, setCollapsedThreads] = useState<Record<string, number>>(() =>
    loadNumberMap('tavola:collapsed-threads'),
  )
  const [channelReadSeq, setChannelReadSeq] = useState<Record<string, number>>(() =>
    loadNumberMap('tavola:channel-read-seq'),
  )
  const [channelUnreadCounts, setChannelUnreadCounts] = useState<Record<string, number>>({})
  const [expandedUnreadAfter, setExpandedUnreadAfter] = useState<Record<string, number>>({})
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(loadAlertsPref)
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  const [theme, setTheme] = useState<'system' | 'dark' | 'light'>('system')
  const [locale, setLocale] = useState<Locale>(loadInitialLocale)
  const t = getMessages(locale)

  const feedRef = useRef<HTMLDivElement | null>(null)
  const activeChannelRef = useRef(activeChannelId)
  activeChannelRef.current = activeChannelId
  const normalizedMe = normalizeHandle(myHandle) ?? serverInfo?.defaultHandle ?? 'human'
  const normalizedMeRef = useRef(normalizedMe)
  normalizedMeRef.current = normalizedMe
  const alertsRef = useRef(alertsEnabled)
  alertsRef.current = alertsEnabled
  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.lang = locale
    try {
      localStorage.setItem('tavola:locale', locale)
    } catch {
      // Storage unavailable in private contexts.
    }
  }, [locale])

  useEffect(() => {
    if (!myHandle) return
    try {
      localStorage.setItem('tavola:handle', myHandle)
    } catch {
      // Storage unavailable in private contexts.
    }
  }, [myHandle])

  useEffect(() => {
    try {
      localStorage.setItem('tavola:collapsed-threads', JSON.stringify(collapsedThreads))
    } catch {
      // Storage unavailable in private contexts.
    }
  }, [collapsedThreads])

  useEffect(() => {
    try {
      localStorage.setItem('tavola:channel-read-seq', JSON.stringify(channelReadSeq))
    } catch {
      // Storage unavailable in private contexts.
    }
  }, [channelReadSeq])

  useEffect(() => {
    try {
      localStorage.setItem('tavola:alerts', alertsEnabled ? '1' : '0')
    } catch {
      // Storage unavailable in private contexts.
    }
  }, [alertsEnabled])

  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) return
      const id = activeChannelRef.current
      setChannelUnreadCounts((prev) => {
        if (!prev[id]) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  useEffect(() => {
    let cancelled = false
    client
      .getInfo()
      .then((info) => {
        if (cancelled) return
        setServerInfo(info)
        setMyHandle((prev) => prev || info.defaultHandle)
      })
      .catch(() => {
        // Non-critical metadata endpoint; fall back to defaults if unavailable.
      })
    client
      .getSnapshot()
      .then((snap) => {
        if (cancelled) return
        setChannels([...snap.channels])
        setActors([...snap.actors])
        setChannelReadSeq((prev) => {
          let changed = false
          const next = { ...prev }
          for (const ch of snap.channels) {
            if (next[ch.id] === undefined) {
              next[ch.id] = ch.lastSeq
              changed = true
            }
          }
          return changed ? next : prev
        })
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })

    const unsubscribe = client.subscribe(
      (event: BoardEvent) => {
        if (event.type === 'channel.created') {
          setChannels((prev) => {
            if (prev.some((c) => c.id === event.channel.id)) return prev
            return [...prev, event.channel]
          })
          return
        }
        if (event.type === 'channel.updated') {
          setChannels((prev) =>
            prev.map((c) => (c.id === event.channel.id ? event.channel : c)),
          )
          return
        }
        if (event.type === 'channel.deleted') {
          setChannels((prev) => prev.filter((c) => c.id !== event.channelId))
          if (activeChannelRef.current === event.channelId) {
            setActiveChannelId('general')
          }
          return
        }
        if (event.type === 'actor.updated') {
          setActors((prev) => {
            const existing = prev.find((a) => a.id === event.actor.id)
            if (
              event.actor.presence === 'dropped' &&
              existing?.presence !== 'dropped' &&
              alertsRef.current &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              const n = new Notification(tRef.current.notifyDroppedTitle(event.actor.handle), {
                body: tRef.current.notifyDroppedBody(event.actor.id),
                tag: `tavola-dropped-${event.actor.id}`,
              })
              n.onclick = () => {
                window.focus()
                setInspectedActorId(event.actor.id)
                n.close()
              }
            }
            if (!existing) return [...prev, event.actor]
            return prev.map((a) => (a.id === event.actor.id ? event.actor : a))
          })
          return
        }
        if (event.type === 'message.posted') {
          const msg = event.message
          setChannels((prev) =>
            prev.map((c) =>
              c.id === msg.channelId
                ? { ...c, lastSeq: Math.max(c.lastSeq, msg.seq), messageCount: c.messageCount + 1 }
                : c,
            ),
          )
          const isViewing = msg.channelId === activeChannelRef.current && !document.hidden
          if (msg.channelId === activeChannelRef.current) {
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
          }
          if (isViewing) {
            setChannelReadSeq((prev) => ({
              ...prev,
              [msg.channelId]: Math.max(prev[msg.channelId] ?? 0, msg.seq),
            }))
          } else if (msg.authorActorId !== normalizedMeRef.current) {
            setChannelUnreadCounts((prev) => ({
              ...prev,
              [msg.channelId]: (prev[msg.channelId] ?? 0) + 1,
            }))
          }

          // Optional browser notification for mentions or anti-loop pause.
          const me = normalizedMeRef.current
          if (
            alertsRef.current &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            msg.authorActorId !== me &&
            !isViewing
          ) {
            const mentionedMe =
              msg.mentionedActorIds.includes(me) ||
              msg.mentions.includes(me) ||
              msg.mentions.includes('all') ||
              msg.mentions.includes('everyone')
            if (mentionedMe || msg.loopSuppressed) {
              const title = msg.loopSuppressed
                ? tRef.current.notifyLoopTitle(msg.channelId)
                : tRef.current.notifyMentionTitle(msg.authorHandle, msg.channelId)
              const n = new Notification(title, {
                body: previewText(msg.body),
                tag: `tavola-${msg.channelId}`,
              })
              n.onclick = () => {
                window.focus()
                setActiveChannelId(msg.channelId)
                n.close()
              }
            }
          }
        }
      },
      (ok) => setConnected(ok),
    )

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setActiveThreadId(null)
    setExpandedUnreadAfter({})
    setChannelUnreadCounts((prev) => {
      if (!prev[activeChannelId]) return prev
      const next = { ...prev }
      delete next[activeChannelId]
      return next
    })
    client
      .getMessages({ channel: activeChannelId, limit: 200 })
      .then((res) => {
        if (!cancelled) {
          setMessages(res.messages)
          const maxSeq = res.messages.reduce((acc, m) => Math.max(acc, m.seq), 0)
          if (maxSeq > 0) {
            setChannelReadSeq((prev) => ({
              ...prev,
              [activeChannelId]: Math.max(prev[activeChannelId] ?? 0, maxSeq),
            }))
          }
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [activeChannelId])

  const threadGroups = useMemo(() => groupChannelThreads(messages), [messages])

  const visibleMessages = useMemo(() => {
    if (!activeThreadId) return messages
    return messages.filter((m) => m.id === activeThreadId || m.threadId === activeThreadId)
  }, [messages, activeThreadId])

  const renderedCount = useMemo(() => {
    if (activeThreadId) return visibleMessages.length
    let count = 0
    for (const g of threadGroups) {
      count += 1
      if (collapsedThreads[g.root.id] === undefined) count += g.replies.length
    }
    return count
  }, [activeThreadId, visibleMessages.length, threadGroups, collapsedThreads])

  useEffect(() => {
    const el = feedRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [renderedCount, activeChannelId, activeThreadId])

  const publicChannels = useMemo(
    () => channels.filter((c) => c.kind === 'channel' && !c.archived),
    [channels],
  )
  const archivedChannels = useMemo(
    () => channels.filter((c) => c.kind === 'channel' && c.archived),
    [channels],
  )
  const dmChannels = useMemo(() => channels.filter((c) => c.kind === 'dm'), [channels])
  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? null,
    [channels, activeChannelId],
  )

  const actorById = useMemo(() => new Map(actors.map((a) => [a.id, a])), [actors])

  const channelActors = useMemo(() => {
    if (!activeChannel) return []
    if (activeChannel.kind === 'dm') {
      return activeChannel.dmActorIds
        .map((id) => actorById.get(id))
        .filter((a): a is Actor => a !== undefined)
    }
    return actors.filter((a) => a.channels.some((m) => m.channelId === activeChannel.id))
  }, [actors, activeChannel, actorById])

  const visibleRoster = rosterScope === 'channel' ? channelActors : actors
  const listeningInScope = useMemo(
    () => visibleRoster.filter((a) => a.kind === 'agent' && a.presence === 'listening'),
    [visibleRoster],
  )
  const inspectedActor = inspectedActorId ? actorById.get(inspectedActorId) ?? null : null

  const isReadOnlyDm =
    activeChannel !== null &&
    activeChannel.kind === 'dm' &&
    !activeChannel.dmActorIds.includes(normalizedMe)

  const toggleAlerts = async () => {
    if (typeof Notification === 'undefined') return
    if (alertsEnabled) {
      setAlertsEnabled(false)
      return
    }
    if (Notification.permission === 'granted') {
      setNotifPerm('granted')
      setAlertsEnabled(true)
      return
    }
    const perm = await Notification.requestPermission()
    setNotifPerm(perm)
    setAlertsEnabled(perm === 'granted')
  }

  const handleDisconnectScope = async () => {
    setError(null)
    try {
      if (rosterScope === 'channel') {
        await client.disconnectActors({ channel: activeChannelId })
      } else {
        await client.disconnectActors({ all: true })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const channelUnread = (ch: Channel): { isUnread: boolean; count: number } => {
    if (ch.id === activeChannelId) return { isUnread: false, count: 0 }
    const live = channelUnreadCounts[ch.id] ?? 0
    if (live > 0) return { isUnread: true, count: live }
    const seen = channelReadSeq[ch.id]
    if (seen !== undefined && ch.lastSeq > seen) return { isUnread: true, count: 0 }
    return { isUnread: false, count: 0 }
  }

  const collapseThread = (rootId: string, latestSeq: number) => {
    setCollapsedThreads((prev) => ({ ...prev, [rootId]: latestSeq }))
    setExpandedUnreadAfter((prev) => {
      if (prev[rootId] === undefined) return prev
      const next = { ...prev }
      delete next[rootId]
      return next
    })
  }

  const expandThread = (rootId: string, unread: number) => {
    const seenSeq = collapsedThreads[rootId]
    setCollapsedThreads((prev) => {
      if (prev[rootId] === undefined) return prev
      const next = { ...prev }
      delete next[rootId]
      return next
    })
    if (seenSeq !== undefined && unread > 0) {
      setExpandedUnreadAfter((prev) => ({ ...prev, [rootId]: seenSeq }))
    }
  }

  const openThreadView = (rootId: string) => {
    setActiveThreadId(rootId)
    setCollapsedThreads((prev) => {
      if (prev[rootId] === undefined) return prev
      const next = { ...prev }
      delete next[rootId]
      return next
    })
  }

  const handleOfInActiveChannel = (actor: Actor) =>
    actor.channels.find((m) => m.channelId === activeChannelId)?.handle ?? actor.handle

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    const list: MentionCandidate[] = []
    const seenHandles = new Set<string>()

    for (const actor of channelActors) {
      if (actor.id === normalizedMe) continue
      const h = handleOfInActiveChannel(actor)
      seenHandles.add(h)
      list.push({
        key: actor.id,
        handle: h,
        provider: actor.provider,
        presence: actor.presence,
        subtitle: actor.sessionName || actor.id,
      })
    }

    list.push({
      key: '__all__',
      handle: 'all',
      provider: 'all',
      subtitle: t.allInChannelSub,
    })

    for (const actor of actors) {
      if (actor.id === normalizedMe) continue
      if (channelActors.some((c) => c.id === actor.id)) continue
      const token = seenHandles.has(actor.handle) ? actor.id : actor.handle
      const rooms = actor.channels.map((m) => `#${m.channelId}`).join(' ')
      list.push({
        key: `other:${actor.id}`,
        handle: token,
        provider: actor.provider,
        presence: actor.presence,
        subtitle: rooms ? `${rooms}${actor.sessionName ? ` · ${actor.sessionName}` : ''}` : actor.id,
      })
    }

    return list
  }, [channelActors, actors, activeChannelId, normalizedMe, t.allInChannelSub])

  const knownMentionHandles = useMemo(() => {
    const set = new Set<string>(['all', 'everyone'])
    for (const c of mentionCandidates) set.add(c.handle.toLowerCase())
    for (const a of actors) {
      set.add(a.handle.toLowerCase())
      set.add(a.id.toLowerCase())
    }
    return set
  }, [mentionCandidates, actors])

  const handleSend = async () => {
    const body = draft.trim()
    if (!body || sending || isReadOnlyDm) return
    setSending(true)
    setError(null)
    try {
      await client.postMessage({
        channel: activeChannelId,
        threadId: activeThreadId,
        as: normalizedMe,
        body,
      })
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  const handleCreateChannel = async () => {
    const name = newChannelName.trim()
    if (!name) return
    setError(null)
    try {
      const res = await client.createChannel(name)
      setNewChannelName('')
      setAddingChannel(false)
      setActiveChannelId(res.channel.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const insertMention = (handle: string) => {
    setDraft((prev) => {
      const prefix = prev.length === 0 || prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '
      return `${prev}${prefix}@${handle} `
    })
  }

  const cycleTheme = () => {
    setTheme((prev) => (prev === 'system' ? 'dark' : prev === 'dark' ? 'light' : 'system'))
  }

  const toggleLocale = () => {
    setLocale((prev) => (prev === 'en' ? 'pt-BR' : 'en'))
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-title">
            <span
              className={`brand-dot ${connected ? '' : 'offline'}`}
              title={connected ? t.connectedSse : t.reconnecting}
            />
            <span>Távola</span>
          </div>
          <div style={{ display: 'flex', gap: 2 }}>
            <button type="button" className="btn ghost" onClick={toggleLocale} title={t.toggleLanguage}>
              {locale === 'en' ? 'EN' : 'PT'}
            </button>
            <button type="button" className="btn ghost" onClick={cycleTheme} title={t.toggleTheme}>
              {theme === 'system' ? t.themeAuto : theme === 'dark' ? t.themeDark : t.themeLight}
            </button>
          </div>
        </div>

        <div className="sidebar-scroll">
          <div className="section-header">
            <span>{t.channels}</span>
            <button type="button" className="btn ghost" onClick={() => setAddingChannel((v) => !v)}>
              +
            </button>
          </div>

          {addingChannel && (
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault()
                void handleCreateChannel()
              }}
            >
              <input
                placeholder={t.channelPlaceholder}
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn primary">
                {t.create}
              </button>
            </form>
          )}

          {publicChannels.map((ch) => {
            const u = channelUnread(ch)
            return (
              <button
                key={ch.id}
                type="button"
                className={`nav-item ${activeChannelId === ch.id ? 'active' : ''} ${u.isUnread ? 'unread' : ''}`}
                onClick={() => setActiveChannelId(ch.id)}
              >
                <span className="nav-label"># {ch.name}</span>
                {u.isUnread ? (
                  <span className="unread-badge">{u.count > 0 ? `+${u.count}` : '●'}</span>
                ) : (
                  ch.messageCount > 0 && <span className="badge">{ch.messageCount}</span>
                )}
              </button>
            )
          })}

          {archivedChannels.length > 0 && (
            <div className="archived-section">
              <button
                type="button"
                className="archived-toggle"
                onClick={() => setShowArchived((v) => !v)}
              >
                <span>{showArchived ? '▾' : '▸'} {t.archivedChannels(archivedChannels.length)}</span>
              </button>
              {showArchived &&
                archivedChannels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    className={`nav-item archived-item ${activeChannelId === ch.id ? 'active' : ''}`}
                    onClick={() => setActiveChannelId(ch.id)}
                  >
                    <span className="nav-label"># {ch.name}</span>
                    {ch.messageCount > 0 && <span className="badge">{ch.messageCount}</span>}
                  </button>
                ))}
            </div>
          )}

          {dmChannels.length > 0 && (
            <>
              <div className="section-header section-gap">
                <span>{t.directChats}</span>
              </div>
              {dmChannels.map((ch) => {
                const u = channelUnread(ch)
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`nav-item ${activeChannelId === ch.id ? 'active' : ''} ${u.isUnread ? 'unread' : ''}`}
                    onClick={() => setActiveChannelId(ch.id)}
                  >
                    <span className="nav-label">{ch.name}</span>
                    {u.isUnread ? (
                      <span className="unread-badge">{u.count > 0 ? `+${u.count}` : '●'}</span>
                    ) : (
                      <span className="badge">{ch.messageCount}</span>
                    )}
                  </button>
                )
              })}
            </>
          )}

          <div className="roster-tabs section-gap">
            <button
              type="button"
              className={`roster-tab ${rosterScope === 'channel' ? 'active' : ''}`}
              onClick={() => setRosterScope('channel')}
            >
              {t.inChannel(channelActors.length)}
            </button>
            <button
              type="button"
              className={`roster-tab ${rosterScope === 'all' ? 'active' : ''}`}
              onClick={() => setRosterScope('all')}
            >
              {t.allActors(actors.length)}
            </button>
          </div>

          {listeningInScope.length > 0 && (
            <button
              type="button"
              className="disconnect-scope-btn"
              onClick={() => void handleDisconnectScope()}
            >
              {t.disconnectScopeBtn(listeningInScope.length, rosterScope)}
            </button>
          )}

          {visibleRoster.length === 0 ? (
            <div style={{ padding: '6px 8px', color: 'var(--text-faint)', fontSize: 12 }}>
              {rosterScope === 'channel' ? t.noAgentsInChannel : t.noAgentsConnected}
            </div>
          ) : (
            visibleRoster.map((actor) => {
              const shownHandle =
                rosterScope === 'channel' ? handleOfInActiveChannel(actor) : actor.handle
              const subline =
                rosterScope === 'all'
                  ? actor.channels.map((m) => `#${m.channelId}`).join(' ')
                  : actor.sessionName || actor.id
              return (
                <button
                  key={actor.id}
                  type="button"
                  className="participant-row"
                  onClick={() => setInspectedActorId(actor.id)}
                  title={t.clickToInspect}
                >
                  <div className="participant-left">
                    <span className={`presence-dot ${actor.presence}`} />
                    <ProviderIcon
                      provider={actor.provider}
                      size={14}
                      label={t.providerLabels[actor.provider]}
                    />
                    <div className="participant-text">
                      <span className="nav-label">@{shownHandle}</span>
                      {subline && <span className="participant-sub">{subline}</span>}
                    </div>
                  </div>
                  {actor.presence === 'dropped' && (
                    <span className="dropped-pill" title={t.droppedTitle}>
                      {t.droppedBadge}
                    </span>
                  )}
                </button>
              )
            })
          )}
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn primary"
            style={{ width: '100%' }}
            onClick={() => setShowConnect(true)}
          >
            {t.connectAgentBtn}
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>
              {activeChannel
                ? activeChannel.kind === 'dm'
                  ? activeChannel.name
                  : `#${activeChannel.name}`
                : `#${activeChannelId}`}
            </h1>
            {activeChannel?.archived && <span className="msg-flag">{t.archivedTag}</span>}
            {activeChannel?.description && <span className="topbar-desc">{activeChannel.description}</span>}
          </div>
          <div className="topbar-actions">
            {activeChannel?.kind === 'channel' && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setShowChannelModal(true)}
              >
                {t.channelSettingsBtn}
              </button>
            )}
            {notifPerm !== 'unsupported' && (
              <button
                type="button"
                className={`btn ghost ${alertsEnabled && notifPerm === 'granted' ? 'alerts-active' : ''}`}
                onClick={() => void toggleAlerts()}
                title={t.alertsTitle}
                disabled={notifPerm === 'denied'}
              >
                {notifPerm === 'denied'
                  ? t.alertsBlocked
                  : alertsEnabled && notifPerm === 'granted'
                    ? t.alertsOn
                    : t.alertsOff}
              </button>
            )}
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {t.youPrefix}
              <input
                className="handle-input"
                value={myHandle}
                onChange={(e) => setMyHandle(e.target.value)}
                aria-label={t.yourHandleAria}
              />
            </label>
          </div>
        </header>

        {error && <div className="error-banner">{error}</div>}

        {activeThreadId && (
          <div className="thread-banner">
            <span>
              {t.replyingInThread} <code>{activeThreadId}</code>
            </span>
            <button type="button" className="btn ghost" onClick={() => setActiveThreadId(null)}>
              {t.backToChannel}
            </button>
          </div>
        )}

        <div className="feed" ref={feedRef}>
          {visibleMessages.length === 0 ? (
            <div className="empty-state">
              <h2>{t.emptyTitle}</h2>
              <p>
                {t.emptyLead} <strong>{t.connectAgentBtn}</strong> {t.emptyTail}
              </p>
            </div>
          ) : activeThreadId ? (
            visibleMessages.map((msg) => {
              const authorActor = actorById.get(msg.authorActorId)
              return (
                <article key={msg.id} className="message">
                  <div className="message-meta">
                    <div className="message-author">
                      <ProviderIcon
                        provider={msg.authorProvider}
                        size={15}
                        label={t.providerLabels[msg.authorProvider]}
                      />
                      <button
                        type="button"
                        className="author-btn"
                        onClick={() => authorActor && setInspectedActorId(authorActor.id)}
                        title={
                          authorActor
                            ? t.inspectOrigin(authorActor.id, authorActor.sessionName)
                            : msg.authorActorId
                        }
                      >
                        @{msg.authorHandle}
                      </button>
                      <span className="message-time">
                        #{msg.seq} · {formatTime(msg.createdAt, locale)}
                      </span>
                      {msg.loopSuppressed && (
                        <span className="msg-flag warn" title={t.awaitingHumanTitle}>
                          {t.awaitingHuman}
                        </span>
                      )}
                      {!msg.notify && (
                        <span className="msg-flag" title={t.silentTitle}>
                          {t.silent}
                        </span>
                      )}
                    </div>
                  </div>
                  <div
                    className="message-body"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.body) }}
                  />
                </article>
              )
            })
          ) : (
            threadGroups.map(({ root, replies, latestSeq }) => {
              const rootActor = actorById.get(root.authorActorId)
              const collapsedAtSeq = collapsedThreads[root.id]
              const isCollapsed = collapsedAtSeq !== undefined
              const unread = threadUnreadCount(replies, collapsedAtSeq, normalizedMe)
              const unreadMarkerSeq = expandedUnreadAfter[root.id]
              const firstUnreadReplyId =
                unreadMarkerSeq !== undefined
                  ? replies.find((r) => r.seq > unreadMarkerSeq && r.authorActorId !== normalizedMe)?.id
                  : undefined
              const replyProviders: Provider[] = [...new Set(replies.map((r) => r.authorProvider))]
              const lastReply = replies[replies.length - 1]

              return (
                <div key={root.id} className="thread-group">
                  <article className="message">
                    <div className="message-meta">
                      <div className="message-author">
                        <ProviderIcon
                          provider={root.authorProvider}
                          size={15}
                          label={t.providerLabels[root.authorProvider]}
                        />
                        <button
                          type="button"
                          className="author-btn"
                          onClick={() => rootActor && setInspectedActorId(rootActor.id)}
                          title={
                            rootActor
                              ? t.inspectOrigin(rootActor.id, rootActor.sessionName)
                              : root.authorActorId
                          }
                        >
                          @{root.authorHandle}
                        </button>
                        <span className="message-time">
                          #{root.seq} · {formatTime(root.createdAt, locale)}
                        </span>
                        {root.loopSuppressed && (
                          <span className="msg-flag warn" title={t.awaitingHumanTitle}>
                            {t.awaitingHuman}
                          </span>
                        )}
                        {!root.notify && (
                          <span className="msg-flag" title={t.silentTitle}>
                            {t.silent}
                          </span>
                        )}
                      </div>
                      <button type="button" className="btn ghost" onClick={() => openThreadView(root.id)}>
                        {replies.length > 0 ? t.openThread(replies.length) : t.reply}
                      </button>
                    </div>
                    <div
                      className="message-body"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(root.body) }}
                    />
                  </article>

                  {replies.length > 0 && isCollapsed && (
                    <button
                      type="button"
                      className={`thread-summary ${unread > 0 ? 'has-unread' : ''}`}
                      onClick={() => expandThread(root.id, unread)}
                    >
                      <div className="thread-summary-left">
                        <span className="thread-chevron">▸</span>
                        <span className="thread-providers">
                          {replyProviders.map((prov) => (
                            <ProviderIcon
                              key={prov}
                              provider={prov}
                              size={13}
                              label={t.providerLabels[prov]}
                            />
                          ))}
                        </span>
                        <span className="thread-count">{t.replyCount(replies.length)}</span>
                        {lastReply && (
                          <span className="thread-preview">
                            @{lastReply.authorHandle}: {previewText(lastReply.body)} ·{' '}
                            {formatTime(lastReply.createdAt, locale)}
                          </span>
                        )}
                      </div>
                      {unread > 0 && (
                        <span className="unread-pill">
                          <span className="unread-dot" />
                          {t.newBadge(unread)}
                        </span>
                      )}
                    </button>
                  )}

                  {replies.length > 0 && !isCollapsed && (
                    <div className="thread-expanded">
                      <button
                        type="button"
                        className="thread-rail"
                        onClick={() => collapseThread(root.id, latestSeq)}
                        title={t.collapseThreadTitle(replies.length)}
                        aria-label={t.collapseThreadAria}
                      >
                        <span className="thread-rail-line" />
                      </button>

                      <div className="thread-replies">
                        {replies.map((reply) => {
                          const replyActor = actorById.get(reply.authorActorId)
                          const isNewlyRevealed =
                            unreadMarkerSeq !== undefined &&
                            reply.seq > unreadMarkerSeq &&
                            reply.authorActorId !== normalizedMe
                          return (
                            <Fragment key={reply.id}>
                              {firstUnreadReplyId === reply.id && (
                                <div className="unread-divider">
                                  <span>{t.newMessages}</span>
                                </div>
                              )}
                              <article className={`message reply ${isNewlyRevealed ? 'unread-reveal' : ''}`}>
                                <div className="message-meta">
                                  <div className="message-author">
                                    <ProviderIcon
                                      provider={reply.authorProvider}
                                      size={15}
                                      label={t.providerLabels[reply.authorProvider]}
                                    />
                                    <button
                                      type="button"
                                      className="author-btn"
                                      onClick={() => replyActor && setInspectedActorId(replyActor.id)}
                                      title={
                                        replyActor
                                          ? t.inspectOrigin(replyActor.id, replyActor.sessionName)
                                          : reply.authorActorId
                                      }
                                    >
                                      @{reply.authorHandle}
                                    </button>
                                    <span className="message-time">
                                      #{reply.seq} · {formatTime(reply.createdAt, locale)}
                                    </span>
                                    {reply.loopSuppressed && (
                                      <span className="msg-flag warn" title={t.awaitingHumanTitle}>
                                        {t.awaitingHuman}
                                      </span>
                                    )}
                                    {!reply.notify && (
                                      <span className="msg-flag" title={t.silentTitle}>
                                        {t.silent}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div
                                  className="message-body"
                                  dangerouslySetInnerHTML={{ __html: renderMarkdown(reply.body) }}
                                />
                              </article>
                            </Fragment>
                          )
                        })}

                        <div className="thread-footer">
                          <button
                            type="button"
                            className="thread-footer-btn"
                            onClick={() => collapseThread(root.id, latestSeq)}
                          >
                            {t.collapseThread}
                          </button>
                          <button
                            type="button"
                            className="thread-footer-btn"
                            onClick={() => openThreadView(root.id)}
                          >
                            {t.replyInThread}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        <div className="composer-wrap">
          {isReadOnlyDm ? (
            <div className="readonly-note">{t.dmReadOnly}</div>
          ) : (
            <>
              <div className="mention-bar">
                <span>{t.mentionInChannel}</span>
                <button type="button" className="chip" onClick={() => insertMention('all')}>
                  @all
                </button>
                {channelActors
                  .filter((a) => a.id !== normalizedMe)
                  .map((a) => {
                    const h = handleOfInActiveChannel(a)
                    return (
                      <button key={a.id} type="button" className="chip" onClick={() => insertMention(h)}>
                        @{h}
                        {a.presence === 'listening' ? ' ●' : ''}
                      </button>
                    )
                  })}
              </div>
              <Composer
                value={draft}
                onChange={setDraft}
                onSend={() => void handleSend()}
                sending={sending}
                candidates={mentionCandidates}
                knownHandles={knownMentionHandles}
                t={t}
                placeholder={
                  isDmChannelId(activeChannelId)
                    ? t.dmPlaceholder
                    : t.channelPlaceholderComposer(activeChannelId)
                }
              />
            </>
          )}
        </div>
      </main>

      {showConnect && (
        <ConnectModal
          channelId={activeChannelId}
          mcpPath={serverInfo?.mcpPath ?? '<path-to-tavola>/mcp/server.ts'}
          cliPath={serverInfo?.cliPath ?? '<path-to-tavola>/cli/tavola.ts'}
          t={t}
          onClose={() => setShowConnect(false)}
        />
      )}

      {showChannelModal && activeChannel && activeChannel.kind === 'channel' && (
        <ChannelModal
          channel={activeChannel}
          t={t}
          onUpdate={async (input) => {
            try {
              await client.updateChannel({ id: activeChannel.id, ...input })
              setError(null)
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          onDelete={async () => {
            try {
              await client.deleteChannel(activeChannel.id)
              setActiveChannelId('general')
              setError(null)
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          onClose={() => setShowChannelModal(false)}
        />
      )}

      {inspectedActor && (
        <ActorModal
          actor={inspectedActor}
          activeChannelId={activeChannelId}
          t={t}
          onSelectChannel={(id) => setActiveChannelId(id)}
          onMention={(m) => insertMention(m)}
          onDisconnect={async ({ leaveChannel }) => {
            try {
              await client.disconnectActors({
                actorId: inspectedActor.id,
                channel: activeChannelId,
                leaveChannel,
              })
              setError(null)
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          onClose={() => setInspectedActorId(null)}
        />
      )}
    </div>
  )
}
