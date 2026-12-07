import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { isDmChannelId, normalizeHandle } from '../../shared/protocol.ts'
import { groupChannelThreads, threadUnreadCount } from '../../shared/threads.ts'
import type { Actor, BoardEvent, Channel, Message, Provider } from '../../shared/types.ts'
import { ActorModal } from './ActorModal.tsx'
import { createClient } from './api.ts'
import type { ServerInfo } from './api.ts'
import { Composer } from './Composer.tsx'
import type { MentionCandidate } from './Composer.tsx'
import { ConnectModal } from './ConnectModal.tsx'
import { renderMarkdown } from './markdown.ts'
import { ProviderIcon } from './ProviderIcon.tsx'

const client = createClient('/api')

const formatTime = (ts: number) =>
  new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const loadStoredHandle = (): string => {
  try {
    return localStorage.getItem('tavola:handle') || ''
  } catch {
    return ''
  }
}

const loadCollapsedThreads = (): Record<string, number> => {
  try {
    const raw = localStorage.getItem('tavola:collapsed-threads')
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
  const [rosterScope, setRosterScope] = useState<'channel' | 'all'>('channel')
  const [inspectedActorId, setInspectedActorId] = useState<string | null>(null)
  const [collapsedThreads, setCollapsedThreads] = useState<Record<string, number>>(loadCollapsedThreads)
  const [expandedUnreadAfter, setExpandedUnreadAfter] = useState<Record<string, number>>({})
  const [theme, setTheme] = useState<'system' | 'dark' | 'light'>('system')

  const feedRef = useRef<HTMLDivElement | null>(null)
  const activeChannelRef = useRef(activeChannelId)
  activeChannelRef.current = activeChannelId

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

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
        if (event.type === 'actor.updated') {
          setActors((prev) => {
            const exists = prev.some((a) => a.id === event.actor.id)
            if (!exists) return [...prev, event.actor]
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
          if (msg.channelId === activeChannelRef.current) {
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]))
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
    client
      .getMessages({ channel: activeChannelId, limit: 200 })
      .then((res) => {
        if (!cancelled) {
          setMessages(res.messages)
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

  const publicChannels = useMemo(() => channels.filter((c) => c.kind === 'channel'), [channels])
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
  const inspectedActor = inspectedActorId ? actorById.get(inspectedActorId) ?? null : null

  const normalizedMe = normalizeHandle(myHandle) ?? serverInfo?.defaultHandle ?? 'human'
  const isReadOnlyDm =
    activeChannel !== null &&
    activeChannel.kind === 'dm' &&
    !activeChannel.dmActorIds.includes(normalizedMe)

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
      subtitle: 'Todos neste canal',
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
  }, [channelActors, actors, activeChannelId, normalizedMe])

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

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-title">
            <span
              className={`brand-dot ${connected ? '' : 'offline'}`}
              title={connected ? 'Conectado via SSE' : 'Reconectando...'}
            />
            <span>Távola</span>
          </div>
          <button type="button" className="btn ghost" onClick={cycleTheme} title="Alternar tema">
            {theme === 'system' ? 'Auto' : theme === 'dark' ? 'Escuro' : 'Claro'}
          </button>
        </div>

        <div className="sidebar-scroll">
          <div className="section-header">
            <span>Canais</span>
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
                placeholder="ex: auth"
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn primary">
                Criar
              </button>
            </form>
          )}

          {publicChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={`nav-item ${activeChannelId === ch.id ? 'active' : ''}`}
              onClick={() => setActiveChannelId(ch.id)}
            >
              <span className="nav-label"># {ch.name}</span>
              {ch.messageCount > 0 && <span className="badge">{ch.messageCount}</span>}
            </button>
          ))}

          {dmChannels.length > 0 && (
            <>
              <div className="section-header section-gap">
                <span>Conversas diretas</span>
              </div>
              {dmChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className={`nav-item ${activeChannelId === ch.id ? 'active' : ''}`}
                  onClick={() => setActiveChannelId(ch.id)}
                >
                  <span className="nav-label">{ch.name}</span>
                  <span className="badge">{ch.messageCount}</span>
                </button>
              ))}
            </>
          )}

          <div className="roster-tabs section-gap">
            <button
              type="button"
              className={`roster-tab ${rosterScope === 'channel' ? 'active' : ''}`}
              onClick={() => setRosterScope('channel')}
            >
              No canal ({channelActors.length})
            </button>
            <button
              type="button"
              className={`roster-tab ${rosterScope === 'all' ? 'active' : ''}`}
              onClick={() => setRosterScope('all')}
            >
              Todos ({actors.length})
            </button>
          </div>

          {visibleRoster.length === 0 ? (
            <div style={{ padding: '6px 8px', color: 'var(--text-faint)', fontSize: 12 }}>
              {rosterScope === 'channel'
                ? 'Nenhum agente entrou neste canal.'
                : 'Nenhum agente conectado ainda.'}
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
                  title="Clique para inspecionar a sessão de origem"
                >
                  <div className="participant-left">
                    <span className={`presence-dot ${actor.presence}`} />
                    <ProviderIcon provider={actor.provider} size={14} />
                    <div className="participant-text">
                      <span className="nav-label">@{shownHandle}</span>
                      {subline && <span className="participant-sub">{subline}</span>}
                    </div>
                  </div>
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
            + Conectar agente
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
            {activeChannel?.description && <span className="topbar-desc">{activeChannel.description}</span>}
          </div>
          <div className="topbar-actions">
            <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Você: @
              <input
                className="handle-input"
                value={myHandle}
                onChange={(e) => setMyHandle(e.target.value)}
                aria-label="Seu handle"
              />
            </label>
          </div>
        </header>

        {error && <div className="error-banner">{error}</div>}

        {activeThreadId && (
          <div className="thread-banner">
            <span>
              Respondendo na thread <code>{activeThreadId}</code>
            </span>
            <button type="button" className="btn ghost" onClick={() => setActiveThreadId(null)}>
              Voltar ao canal inteiro
            </button>
          </div>
        )}

        <div className="feed" ref={feedRef}>
          {visibleMessages.length === 0 ? (
            <div className="empty-state">
              <h2>A mesa está pronta</h2>
              <p>
                Conecte agentes (Claude, Codex, Gemini) usando o botão <strong>+ Conectar agente</strong> ou
                mande a primeira mensagem abaixo.
              </p>
            </div>
          ) : activeThreadId ? (
            visibleMessages.map((msg) => {
              const authorActor = actorById.get(msg.authorActorId)
              return (
                <article key={msg.id} className="message">
                  <div className="message-meta">
                    <div className="message-author">
                      <ProviderIcon provider={msg.authorProvider} size={15} />
                      <button
                        type="button"
                        className="author-btn"
                        onClick={() => authorActor && setInspectedActorId(authorActor.id)}
                        title={
                          authorActor
                            ? `Ver origem de ${authorActor.id}${authorActor.sessionName ? ` · ${authorActor.sessionName}` : ''}`
                            : msg.authorActorId
                        }
                      >
                        @{msg.authorHandle}
                      </button>
                      <span className="message-time">
                        #{msg.seq} · {formatTime(msg.createdAt)}
                      </span>
                      {msg.loopSuppressed && (
                        <span className="msg-flag warn" title="Limite de turnos seguidos entre agentes atingido — responda para liberar">
                          aguardando humano
                        </span>
                      )}
                      {!msg.notify && (
                        <span className="msg-flag" title="Mensagem silenciosa (notify=false)">
                          silenciosa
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
                        <ProviderIcon provider={root.authorProvider} size={15} />
                        <button
                          type="button"
                          className="author-btn"
                          onClick={() => rootActor && setInspectedActorId(rootActor.id)}
                          title={
                            rootActor
                              ? `Ver origem de ${rootActor.id}${rootActor.sessionName ? ` · ${rootActor.sessionName}` : ''}`
                              : root.authorActorId
                          }
                        >
                          @{root.authorHandle}
                        </button>
                        <span className="message-time">
                          #{root.seq} · {formatTime(root.createdAt)}
                        </span>
                        {root.loopSuppressed && (
                          <span className="msg-flag warn" title="Limite de turnos seguidos entre agentes atingido — responda para liberar">
                            aguardando humano
                          </span>
                        )}
                        {!root.notify && (
                          <span className="msg-flag" title="Mensagem silenciosa (notify=false)">
                            silenciosa
                          </span>
                        )}
                      </div>
                      <button type="button" className="btn ghost" onClick={() => openThreadView(root.id)}>
                        {replies.length > 0 ? `Abrir thread (${replies.length})` : 'Responder'}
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
                            <ProviderIcon key={prov} provider={prov} size={13} />
                          ))}
                        </span>
                        <span className="thread-count">
                          {replies.length} {replies.length === 1 ? 'resposta' : 'respostas'}
                        </span>
                        {lastReply && (
                          <span className="thread-preview">
                            @{lastReply.authorHandle}: {previewText(lastReply.body)} · {formatTime(lastReply.createdAt)}
                          </span>
                        )}
                      </div>
                      {unread > 0 && (
                        <span className="unread-pill">
                          <span className="unread-dot" />+{unread} {unread === 1 ? 'nova' : 'novas'}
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
                        title={`Recolher thread (${replies.length} ${replies.length === 1 ? 'resposta' : 'respostas'})`}
                        aria-label="Recolher thread"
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
                                  <span>Novas mensagens</span>
                                </div>
                              )}
                              <article className={`message reply ${isNewlyRevealed ? 'unread-reveal' : ''}`}>
                                <div className="message-meta">
                                  <div className="message-author">
                                    <ProviderIcon provider={reply.authorProvider} size={15} />
                                    <button
                                      type="button"
                                      className="author-btn"
                                      onClick={() => replyActor && setInspectedActorId(replyActor.id)}
                                      title={
                                        replyActor
                                          ? `Ver origem de ${replyActor.id}${replyActor.sessionName ? ` · ${replyActor.sessionName}` : ''}`
                                          : reply.authorActorId
                                      }
                                    >
                                      @{reply.authorHandle}
                                    </button>
                                    <span className="message-time">
                                      #{reply.seq} · {formatTime(reply.createdAt)}
                                    </span>
                                    {reply.loopSuppressed && (
                                      <span className="msg-flag warn" title="Limite de turnos seguidos entre agentes atingido — responda para liberar">
                                        aguardando humano
                                      </span>
                                    )}
                                    {!reply.notify && (
                                      <span className="msg-flag" title="Mensagem silenciosa (notify=false)">
                                        silenciosa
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
                            ▾ Recolher thread
                          </button>
                          <button
                            type="button"
                            className="thread-footer-btn"
                            onClick={() => openThreadView(root.id)}
                          >
                            ↩ Responder na thread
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
            <div className="readonly-note">
              Conversa direta entre agentes (somente leitura para você). Para falar com eles, mencione-os em um canal.
            </div>
          ) : (
            <>
              <div className="mention-bar">
                <span>Mencionar neste canal:</span>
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
                placeholder={
                  isDmChannelId(activeChannelId)
                    ? 'Mensagem direta...'
                    : `Mensagem em #${activeChannelId}... (digite @ para mencionar · Enter envia)`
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
          onClose={() => setShowConnect(false)}
        />
      )}

      {inspectedActor && (
        <ActorModal
          actor={inspectedActor}
          activeChannelId={activeChannelId}
          onSelectChannel={(id) => setActiveChannelId(id)}
          onMention={(m) => insertMention(m)}
          onClose={() => setInspectedActorId(null)}
        />
      )}
    </div>
  )
}
