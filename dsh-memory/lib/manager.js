/**
 * The memory plugin runtime: session behavior capture, durable store,
 * background summarization, per-workspace prompt memory, tools, and the
 * Web-page HTTP endpoint.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  addNote,
  allNotes,
  allSessions,
  applySessionPatch,
  ensureSession,
  ensureWorkspace,
  normalizeStore,
  pruneStore,
  rebuildAggregate,
  NOTE_KINDS,
  storeStats,
  workspaceKeysByActivity,
} from './store.js'
import {
  buildTranscript,
  collectSessionFacts,
  heuristicDigest,
  messagesAsEvents,
} from './collect.js'
import { MemoryLlm } from './llm.js'
import {
  buildUiSnapshot,
  renderMemoryContext,
  renderProfile,
  renderRecall,
  effectiveProfile,
  factsOf,
} from './render.js'
import { normalizeWorkspacePath, now, shortText, workspaceTitleOf } from './util.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SAVE_DEBOUNCE_MS = 1200
const MAX_HTTP_BODY_BYTES = 64 * 1024
const DEFAULT_HTTP_PATH = '/memory/api'

/** @param {unknown} value @param {number} fallback */
function numberConfig(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

/**
 * Resolve the plugin configuration against defaults, keeping every value in a
 * range the runtime can trust.
 * @param {Record<string, any>} raw
 */
export function resolveConfig(raw = {}) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    dataDir: typeof source.dataDir === 'string' ? source.dataDir.trim() : '',
    provider: typeof source.provider === 'string' ? source.provider.trim() : '',
    model: typeof source.model === 'string' ? source.model.trim() : '',
    injectContext: source.injectContext !== false,
    injectInSubagents: source.injectInSubagents === true,
    maxContextChars: Math.max(500, Math.min(20000, numberConfig(source.maxContextChars, 3500))),
    summarize: source.summarize !== false,
    summarizeOnIdleMs: Math.max(5000, Math.min(600000, numberConfig(source.summarizeOnIdleMs, 45000))),
    llmTimeoutMs: Math.max(10000, Math.min(600000, numberConfig(source.llmTimeoutMs, 120000))),
    maxInputChars: Math.max(4000, Math.min(120000, numberConfig(source.maxInputChars, 24000))),
    profileEvery: Math.max(1, Math.min(50, numberConfig(source.profileEvery, 2))),
    profileDebounceMs: Math.max(1000, Math.min(300000, numberConfig(source.profileDebounceMs, 20000))),
    briefRefreshMinutes: Math.max(5, Math.min(1440, numberConfig(source.briefRefreshMinutes, 120))),
    briefEveryDigests: Math.max(1, Math.min(20, numberConfig(source.briefEveryDigests, 2))),
    backfillOnStart: source.backfillOnStart !== false,
    backfillDays: Math.max(1, Math.min(365, numberConfig(source.backfillDays, 21))),
    backfillDigestSessions: Math.max(0, Math.min(20, numberConfig(source.backfillDigestSessions, 2))),
    retentionDays: Math.max(7, Math.min(3650, numberConfig(source.retentionDays, 120))),
    maxSessionsPerWorkspace: Math.max(20, Math.min(2000, numberConfig(source.maxSessionsPerWorkspace, 250))),
    maxWorkspaces: Math.max(5, Math.min(200, numberConfig(source.maxWorkspaces, 40))),
    httpPath: typeof source.httpPath === 'string' && source.httpPath.startsWith('/') ? source.httpPath : DEFAULT_HTTP_PATH,
    ui: source.ui !== false,
    logLevel: typeof source.logLevel === 'string' ? source.logLevel : 'warn',
  }
}

/**
 * Resolve the profile-scoped data directory.
 * @param {Record<string, any>} config
 * @returns {string}
 */
export function resolveDataDir(config) {
  if (config.dataDir !== '') return path.resolve(config.dataDir)
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.trim() !== '') return path.join(profileDir, 'memory')
  const home = process.env.DSH_HOME
  if (typeof home === 'string' && home.trim() !== '') return path.join(home, 'memory')
  return path.join(os.homedir(), '.dsh', 'memory')
}

/**
 * Subagent sessions are internal research work; they must never become the
 * user's own memory or profile evidence.
 * @param {any} header
 * @returns {boolean}
 */
function isSubagentHeader(header) {
  if (header === null || typeof header !== 'object') return false
  return header.origin === 'subagent'
    || header.parentSession !== undefined
    || (Number.isFinite(header.delegationDepth) && header.delegationDepth > 0)
}

export class MemoryManager {
  /**
   * @param {any} ctx Cordis context of the Host plugin
   * @param {Record<string, any>} rawConfig
   */
  constructor(ctx, rawConfig) {
    this.ctx = ctx
    this.config = resolveConfig(rawConfig)
    this.dataDir = resolveDataDir(this.config)
    this.file = path.join(this.dataDir, 'memory.json')
    this.store = this.loadStore()
    this.logger = typeof ctx.logger === 'function' ? ctx.logger('dsh-memory') : undefined
    this.llm = new MemoryLlm(ctx, this.config, (level, message) => this.log(level, message))
    this.live = new Map()
    this.pathKeys = new Map()
    this.injectionCache = new WeakMap()
    this.digestQueue = []
    this.queuedDigests = new Set()
    this.digestRunning = false
    this.profileBusy = false
    this.profileTimer = null
    this.briefBusy = false
    this.briefTimer = null
    this.saveTimer = null
    this.backfillTimer = null
    this.abort = new AbortController()
    this.disposed = false
    this.started = false
    this.lastSessionAt = null
  }

  /** @param {string} level @param {string} message */
  log(level, message) {
    const order = { debug: 0, info: 1, warn: 2, error: 3 }
    const configured = order[this.config.logLevel] ?? 2
    if ((order[level] ?? 1) < configured) return
    try {
      if (this.logger !== undefined) this.logger[level]?.(message)
      else if (level === 'error') console.error(`[dsh-memory] ${message}`)
      else if (level === 'warn') console.warn(`[dsh-memory] ${message}`)
    } catch {
      // Logging must never break memory handling.
    }
  }

  /** @returns {object} */
  loadStore() {
    try {
      const text = fs.readFileSync(this.file, 'utf8')
      const parsed = JSON.parse(text)
      const store = normalizeStore(parsed)
      this.log('info', `loaded memory store from ${this.file}`)
      return store
    } catch (error) {
      if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
        return normalizeStore(undefined)
      }
      this.log('warn', `cannot read memory store at ${this.file}: ${error instanceof Error ? error.message : String(error)}`)
      try {
        fs.mkdirSync(this.dataDir, { recursive: true })
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
      } catch {
        // The corrupt file may be unreadable; starting empty is still correct.
      }
      return normalizeStore(undefined)
    }
  }

  /** Write the store atomically and keep one backup. */
  saveNow() {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    try {
      fs.mkdirSync(this.dataDir, { recursive: true })
      this.store.updatedAt = now()
      const payload = JSON.stringify(this.store)
      const temp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(temp, payload, 'utf8')
      try {
        if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`)
        fs.renameSync(temp, this.file)
      } catch {
        fs.writeFileSync(this.file, payload, 'utf8')
        try {
          fs.unlinkSync(temp)
        } catch {
          // Best effort cleanup.
        }
      }
      this.log('debug', `saved memory store (${payload.length} bytes)`)
    } catch (error) {
      this.log('warn', `cannot save memory store: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  markDirty() {
    if (this.disposed || this.saveTimer !== null) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveNow()
    }, SAVE_DEBOUNCE_MS)
    this.saveTimer.unref?.()
  }

  /** Start all registrations. */
  start() {
    if (this.started) return
    this.started = true
    fs.mkdirSync(this.dataDir, { recursive: true })
    this.prune()
    this.registerPromptContext()
    this.registerSessionEvents()
    const tools = this.ctx.get('tools')
    if (tools !== undefined && typeof tools.register === 'function') {
      this.registerTools(tools)
    } else {
      this.log('warn', 'tools service is unavailable; memory tools are not registered')
    }
    this.registerHttp()
    // Existing live sessions may have been created before this plugin loaded.
    try {
      const headers = new Map()
      for (const session of this.ctx.sessions?.list?.() ?? []) {
        this.trackSession(session)
        if (session?.header !== undefined) headers.set(session.id, session.header)
      }
      this.purgeSubagentRecords(headers)
    } catch (error) {
      this.log('warn', `cannot list existing sessions: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (this.config.backfillOnStart) {
      this.backfillTimer = setTimeout(() => { void this.backfill() }, 2000)
      this.backfillTimer.unref?.()
    } else {
      this.repairDigests()
    }
    this.scheduleBriefRefresh(8000)
    this.log('info', `memory plugin active; data directory ${this.dataDir}`)
  }

  /** Flush and release every resource. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.abort.abort(new Error('memory plugin disposed'))
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    if (this.profileTimer !== null) clearTimeout(this.profileTimer)
    if (this.backfillTimer !== null) clearTimeout(this.backfillTimer)
    if (this.briefTimer !== null) clearTimeout(this.briefTimer)
    for (const record of this.live.values()) if (record.timer !== null) clearTimeout(record.timer)
    this.saveNow()
  }

  prune() {
    pruneStore(this.store, {
      retentionDays: this.config.retentionDays,
      maxSessionsPerWorkspace: this.config.maxSessionsPerWorkspace,
      maxWorkspaces: this.config.maxWorkspaces,
    })
  }

  /**
   * Drop records that turn out to belong to subagent sessions. Headers are the
   * only trustworthy source because store records do not carry the origin.
   * @param {Map<string, any>} headersById
   * @returns {number} removed record count
   */
  purgeSubagentRecords(headersById) {
    if (!(headersById instanceof Map) || headersById.size === 0) return 0
    let removed = 0
    for (const [key, ws] of Object.entries(this.store.workspaces)) {
      for (const sessionId of Object.keys(ws.sessions)) {
        const header = headersById.get(sessionId)
        if (header !== undefined && isSubagentHeader(header)) {
          delete ws.sessions[sessionId]
          removed++
        }
      }
      if (Object.keys(ws.sessions).length === 0 && (ws.notes?.length ?? 0) === 0) delete this.store.workspaces[key]
    }
    if (removed > 0) {
      rebuildAggregate(this.store)
      this.markDirty()
      this.log('info', `removed ${removed} subagent session record(s) from memory`)
    }
    return removed
  }

  /**
   * Queue background summaries for stored sessions that have no summary yet.
   * Only persisted sessions are repaired; live sessions are summarized by their
   * own turn boundary so an in-flight conversation is never read mid-turn.
   */
  repairDigests() {
    if (!this.config.summarize || this.config.backfillDigestSessions <= 0) return
    const candidates = allSessions(this.store)
      .filter(session => session.summary === '' && !this.live.has(session.id) && (session.digest?.attempts ?? 0) < 3)
      .sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
      .slice(0, this.config.backfillDigestSessions)
    for (const session of candidates) this.enqueueDigest(session.id)
  }

  /** @param {string} cwd @returns {string} */
  workspaceKeyFor(cwd) {
    if (typeof cwd !== 'string' || cwd.trim() === '') return ''
    const cached = this.pathKeys.get(cwd)
    if (cached !== undefined) return cached
    const key = normalizeWorkspacePath(cwd, (input) => fs.realpathSync.native(input))
    if (key !== '') this.pathKeys.set(cwd, key)
    return key
  }

  /**
   * Register one live session in the store. Safe to call repeatedly.
   * @param {any} session
   */
  trackSession(session) {
    if (session === null || typeof session !== 'object') return
    const header = session.header ?? {}
    if (isSubagentHeader(header)) return
    const cwd = typeof header.cwd === 'string' ? header.cwd : ''
    const startedAt = Number.isFinite(header.createdAt) ? header.createdAt : now()
    const wsKey = this.workspaceKeyFor(cwd)
    const workspaceKey = wsKey === '' ? '' : wsKey
    const ws = ensureWorkspace(this.store, workspaceKey, { title: workspaceKey === '' ? '未分组' : workspaceTitleOf(workspaceKey) })
    const record = ensureSession(this.store, workspaceKey, session.id, {
      startedAt,
      lastActiveAt: startedAt,
      workspaceTitle: ws.title,
    })
    const existing = this.live.get(session.id)
    if (existing !== undefined) {
      existing.session = session
      return
    }
    this.live.set(session.id, {
      session,
      workspaceKey,
      cwd: cwd || workspaceKey,
      title: record.title,
      turns: record.turnCount,
      userMessages: record.userMessageCount,
      toolCalls: record.toolCalls,
      tools: { ...record.tools },
      errors: record.errorCount,
      lastEventAt: record.lastActiveAt,
      lastPrompt: record.lastPrompt,
      lastDigestTurns: record.digest?.turns ?? 0,
      timer: null,
    })
    this.lastSessionAt = startedAt
    this.resolveWorkspaceTitle(workspaceKey, cwd)
    this.markDirty()
  }

  /**
   * Ask the workspace registry for the user-visible project title.
   * @param {string} workspaceKey
   * @param {string} cwd
   */
  resolveWorkspaceTitle(workspaceKey, cwd) {
    const registry = this.ctx.get('workspaceRegistry')
    if (registry === undefined || registry === null || typeof registry.resolveByPath !== 'function' || cwd === '') return
    Promise.resolve(registry.resolveByPath(cwd)).then((workspace) => {
      if (this.disposed || workspace === undefined || workspace === null) return
      if (typeof workspace.title !== 'string' || workspace.title.trim() === '') return
      const ws = ensureWorkspace(this.store, workspaceKey, { title: workspace.title })
      ws.title = shortText(workspace.title, 120)
      this.markDirty()
    }).catch(() => {
      // A missing directory or unavailable registry only costs the nicer title.
    })
  }

  registerSessionEvents() {
    this.ctx.on('session/created', (session) => {
      try {
        this.trackSession(session)
      } catch (error) {
        this.log('warn', `session/created handling failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    this.ctx.on('session/event', (session, event) => {
      try {
        this.onSessionEvent(session, event)
      } catch (error) {
        this.log('warn', `session/event handling failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    this.ctx.on('session/disposed', (session) => {
      try {
        this.onSessionDisposed(session)
      } catch (error) {
        this.log('warn', `session/disposed handling failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }

  /**
   * Apply one committed session event to the live counters and store record.
   * @param {any} session
   * @param {any} event
   */
  onSessionEvent(session, event) {
    if (event === null || typeof event !== 'object') return
    let live = this.live.get(session.id)
    if (live === undefined) {
      this.trackSession(session)
      live = this.live.get(session.id)
    }
    if (live === undefined) return
    const time = Number.isFinite(event.time) ? event.time : now()
    live.lastEventAt = time
    const wsKey = live.workspaceKey === '' ? '' : live.workspaceKey
    if (wsKey === '') return
    const record = ensureSession(this.store, wsKey, session.id, { lastActiveAt: time })
    const data = event.data
    switch (event.type) {
      case 'user/message': {
        const source = data?.source
        if (source !== null && typeof source === 'object' && source.kind === 'user') {
          live.userMessages = record.userMessageCount + 1
          record.userMessageCount = live.userMessages
          const text = this.textOf(data.content)
          if (text !== '') {
            live.lastPrompt = text
            record.lastPrompt = shortText(text, 800)
            if (record.title === '') record.title = shortText(text, 60)
          }
        }
        break
      }
      case 'assistant/message': {
        break
      }
      case 'tool/call': {
        const name = typeof data?.name === 'string' ? data.name : ''
        if (name !== '') {
          live.toolCalls++
          live.tools[name] = (live.tools[name] ?? 0) + 1
          record.toolCalls = live.toolCalls
          record.tools = { ...live.tools }
        }
        break
      }
      case 'tool/result': {
        if (data?.message?.isError === true || data?.error !== undefined) {
          live.errors++
          record.errorCount = live.errors
        }
        break
      }
      case 'turn/end': {
        live.turns = record.turnCount + 1
        record.turnCount = live.turns
        record.lastActiveAt = time
        // New work earns a fresh model attempt even after earlier failures.
        if (record.digest !== null && typeof record.digest === 'object') record.digest.attempts = 0
        this.scheduleDigest(session.id)
        break
      }
      case 'session/title': {
        const title = shortText(data?.title, 120)
        if (title !== '') {
          record.title = title
          live.title = title
        }
        break
      }
      case 'working-directory/change': {
        if (typeof data?.cwd === 'string' && data.cwd !== '') live.cwd = data.cwd
        break
      }
      default:
        break
    }
    ensureWorkspace(this.store, wsKey).lastSeenAt = Math.max(this.store.workspaces[wsKey]?.lastSeenAt ?? 0, time)
    this.markDirty()
  }

  /**
   * @param {readonly unknown[]} content
   * @returns {string}
   */
  textOf(content) {
    if (!Array.isArray(content)) return ''
    const parts = []
    for (const block of content) {
      if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    }
    return parts.join('\n').trim()
  }

  /**
   * @param {any} session
   */
  onSessionDisposed(session) {
    const live = this.live.get(session.id)
    if (live === undefined) return
    if (live.timer !== null) {
      clearTimeout(live.timer)
      live.timer = null
    }
    const shouldDigest = this.config.summarize && live.turns > live.lastDigestTurns
    this.live.delete(session.id)
    if (shouldDigest) this.enqueueDigest(session.id)
    this.saveNow()
  }

  /**
   * Schedule one debounced digest after a turn boundary.
   * @param {string} sessionId
   */
  scheduleDigest(sessionId) {
    if (!this.config.summarize) return
    const live = this.live.get(sessionId)
    if (live === undefined) return
    if (live.timer !== null) clearTimeout(live.timer)
    live.timer = setTimeout(() => {
      live.timer = null
      this.enqueueDigest(sessionId)
    }, this.config.summarizeOnIdleMs)
    live.timer.unref?.()
  }

  /**
   * Queue a digest; only one digest runs at a time so background indexing does
   * not compete with interactive turns.
   * @param {string} sessionId
   */
  enqueueDigest(sessionId) {
    if (this.disposed || this.config.summarize === false) return
    if (this.queuedDigests.has(sessionId)) return
    this.queuedDigests.add(sessionId)
    this.digestQueue.push(sessionId)
    void this.pumpDigestQueue()
  }

  async pumpDigestQueue() {
    if (this.digestRunning || this.disposed) return
    this.digestRunning = true
    try {
      while (this.digestQueue.length > 0 && !this.disposed) {
        const sessionId = this.digestQueue.shift()
        this.queuedDigests.delete(sessionId)
        try {
          await this.digestSession(sessionId)
        } catch (error) {
          this.log('warn', `digest failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
          this.store.meta.llmFailures = (this.store.meta.llmFailures ?? 0) + 1
          this.store.meta.lastError = shortText(error instanceof Error ? error.message : String(error), 300)
          this.markDirty()
        }
      }
    } finally {
      this.digestRunning = false
    }
  }

  /**
   * Read the current surface events of a session, live or persisted.
   * @param {string} sessionId
   * @returns {Promise<Array<any>>}
   */
  async readSurfaceEvents(sessionId) {
    const query = this.ctx.get('sessionQuery')
    if (query !== undefined && query !== null && typeof query.readSurface === 'function') {
      try {
        const snapshot = await query.readSurface(sessionId)
        if (Array.isArray(snapshot?.events) && snapshot.events.length > 0) return snapshot.events
      } catch (error) {
        this.log('debug', `sessionQuery.readSurface failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const session = this.ctx.sessions?.get?.(sessionId)
    if (session !== undefined && session !== null && typeof session.deriveMessages === 'function') {
      try {
        return messagesAsEvents(session.deriveMessages(), { startedAt: session.header?.createdAt })
      } catch (error) {
        this.log('debug', `deriveMessages failed for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return []
  }

  /**
   * Resolve a store record without a live session entry.
   * @param {string} sessionId
   * @returns {{workspaceKey: string, record: any} | undefined}
   */
  storedSession(sessionId) {
    for (const [key, ws] of Object.entries(this.store.workspaces)) {
      const record = ws.sessions[sessionId]
      if (record !== undefined) return { workspaceKey: key, record }
    }
    return undefined
  }

  /**
   * Summarize one session and fold the result into the store.
   * @param {string} sessionId
   */
  async digestSession(sessionId) {
    if (this.disposed) return
    const live = this.live.get(sessionId)
    const stored = this.storedSession(sessionId)
    if (live === undefined && stored === undefined) return
    const workspaceKey = live?.workspaceKey ?? stored?.workspaceKey ?? ''
    if (workspaceKey === '') return
    const ws = this.store.workspaces[workspaceKey]
    if (ws === undefined) return
    let record = ws.sessions[sessionId]
    if (record === undefined) record = ensureSession(this.store, workspaceKey, sessionId, {})
    const startedAt = record.startedAt
    const events = await this.readSurfaceEvents(sessionId)
    if (events.length === 0) {
      this.log('debug', `no surface events for ${sessionId}; skipping digest`)
      return
    }
    const facts = collectSessionFacts(events, { startedAt, title: record.title })
    if (facts.userMessageCount === 0 && facts.turns === 0) return
    const priorTurns = record.digest?.turns ?? 0
    if (facts.turns > 0 && facts.turns <= priorTurns && record.digest?.source !== 'none') {
      this.log('debug', `session ${sessionId} has no new turns since last digest`)
      return
    }
    const title = record.title || facts.prompts[0]?.text?.slice(0, 60) || workspaceTitleOf(workspaceKey)
    const heuristic = heuristicDigest(facts, { title })
    applySessionPatch(record, {
      startedAt: facts.startedAt ?? record.startedAt,
      lastActiveAt: facts.lastActiveAt ?? record.lastActiveAt,
      turnCount: Math.max(record.turnCount, facts.turns),
      userMessageCount: Math.max(record.userMessageCount, facts.userMessageCount),
      toolCalls: Math.max(record.toolCalls, facts.toolCallCount),
      errorCount: Math.max(record.errorCount, facts.toolErrorCount),
      files: facts.files,
      title: title,
      lastPrompt: facts.lastPrompt || record.lastPrompt,
      summary: record.summary !== '' ? record.summary : heuristic.summary,
      statusLine: record.statusLine !== '' ? record.statusLine : heuristic.statusLine,
      topics: record.topics.length > 0 ? record.topics : heuristic.topics,
      progress: record.progress.length > 0 ? record.progress : heuristic.progress,
      nextSteps: record.nextSteps.length > 0 ? record.nextSteps : heuristic.nextSteps,
      digest: { turns: facts.turns, pending: this.config.summarize && this.llm.available, source: record.digest?.source ?? 'none' },
    })
    // Imported or restored sessions have no live counters yet; record the
    // tool mix once, without adding a second pass on top of live tracking.
    if (Object.keys(record.tools).length === 0 && Object.keys(facts.toolNameCounts).length > 0) {
      record.tools = { ...facts.toolNameCounts }
    }
    rebuildAggregate(this.store)
    this.markDirty()

    let refined = undefined
    if (this.config.summarize && this.llm.available && facts.prompts.length > 0) {
      const transcript = buildTranscript(facts, {
        workspace: ws.path,
        title,
        maxChars: this.config.maxInputChars,
        now: now(),
      })
      refined = await this.llm.digestSession({
        transcript,
        title,
        workspace: ws.path,
        language: facts.language,
        signal: this.abort.signal,
        sessionId,
      })
    }
    if (refined === undefined && this.config.summarize && this.llm.available) {
      this.store.meta.lastError = this.llm.lastError ?? 'model call failed'
      if (record.digest !== null && typeof record.digest === 'object') {
        record.digest.attempts = (record.digest.attempts ?? 0) + 1
      }
    }
    if (refined !== undefined) {
      applySessionPatch(record, {
        summary: refined.summary,
        statusLine: refined.statusLine || record.statusLine,
        progress: refined.progress,
        nextSteps: refined.nextSteps,
        topics: refined.topics,
        painPoints: refined.painPoints,
        preferences: refined.preferences,
        digest: { turns: facts.turns, digestedAt: now(), source: 'llm', pending: false, attempts: 0 },
      })
      this.store.meta.digests = (this.store.meta.digests ?? 0) + 1
      this.store.meta.llmCalls = (this.store.meta.llmCalls ?? 0) + 1
      this.scheduleBriefRefresh()
      this.log('info', `summarized session ${sessionId} (${facts.turns} turns)`)
    } else {
      const source = 'heuristic'
      record.digest = { turns: facts.turns, digestedAt: now(), source, pending: false, attempts: record.digest?.attempts ?? 0 }
      if (this.config.summarize && this.llm.available) {
        this.store.meta.llmFailures = (this.store.meta.llmFailures ?? 0) + 1
      }
    }
    ws.updatedAt = now()
    rebuildAggregate(this.store)
    this.markDirty()
    this.scheduleProfileRefresh()
    if (live !== undefined) {
      live.lastDigestTurns = facts.turns
      // New turns arrived while the digest ran: summarize once more.
      if (live.turns > facts.turns) this.enqueueDigest(sessionId)
    }
  }

  scheduleProfileRefresh() {
    if (this.disposed || !this.llm.available) return
    const profile = this.store.global.profile
    const refreshed = Number.isSafeInteger(profile.refreshedSessions) ? profile.refreshedSessions : 0
    const digests = this.store.meta.digests ?? 0
    if (profile.summary !== '' && digests - refreshed < this.config.profileEvery) return
    if (this.profileTimer !== null) return
    this.profileTimer = setTimeout(() => {
      this.profileTimer = null
      void this.refreshProfile()
    }, this.config.profileDebounceMs)
    this.profileTimer.unref?.()
  }

  async refreshProfile() {
    if (this.disposed || this.profileBusy || !this.llm.available) return
    const sessions = allSessions(this.store).filter(session => session.summary !== '')
    if (sessions.length === 0) return
    this.profileBusy = true
    try {
      const recent = sessions.slice(0, 10)
      const workspaceNames = new Map()
      for (const [key, ws] of Object.entries(this.store.workspaces)) workspaceNames.set(key, ws.title || ws.path)
      const digests = recent.map(session => {
        const workspaceKey = this.workspaceKeyOfSession(session.id)
        const workspace = workspaceNames.get(workspaceKey) ?? workspaceKey
        return [
          `- [${workspace}] ${session.title || '(untitled)'}: ${session.summary}`,
          session.progress?.length > 0 ? `  progress: ${session.progress.join('; ')}` : '',
          session.nextSteps?.length > 0 ? `  next: ${session.nextSteps.join('; ')}` : '',
          session.painPoints?.length > 0 ? `  pain: ${session.painPoints.join('; ')}` : '',
          session.preferences?.length > 0 ? `  preferences: ${session.preferences.join('; ')}` : '',
        ].filter(Boolean).join('\n')
      }).join('\n')
      const notes = allNotes(this.store).slice(0, 15).map(note => `(${note.kind}) ${note.text}`)
      const zh = recent.filter(session => /[\u4e00-\u9fff]/.test(session.lastPrompt ?? '')).length
      const language = zh * 2 >= recent.length ? 'zh' : 'en'
      const refreshed = await this.llm.refreshProfile({
        existing: {
          summary: this.store.global.profile.summary,
          communicationStyle: this.store.global.profile.communicationStyle,
          technicalLevel: this.store.global.profile.technicalLevel,
          preferences: factsOf(this.store.global.profile.preferences).map(fact => fact.text),
          painPoints: factsOf(this.store.global.profile.painPoints).map(fact => fact.text),
          goals: factsOf(this.store.global.profile.goals).map(fact => fact.text),
          workHabits: factsOf(this.store.global.profile.workHabits).map(fact => fact.text),
        },
        aggregate: this.aggregateForPrompt(),
        notes,
        digests,
        language,
        signal: this.abort.signal,
      })
      if (refreshed === undefined) {
        if (this.llm.available && this.llm.lastError !== null) this.store.meta.lastError = this.llm.lastError
        return
      }
      if (this.disposed) return
      this.store.global.profile = {
        ...this.store.global.profile,
        summary: refreshed.summary,
        communicationStyle: refreshed.communicationStyle,
        technicalLevel: refreshed.technicalLevel,
        preferences: refreshed.preferences,
        painPoints: refreshed.painPoints,
        goals: refreshed.goals,
        workHabits: refreshed.workHabits,
        confidence: refreshed.confidence,
        updatedAt: now(),
        refreshedSessions: this.store.meta.digests ?? 0,
      }
      this.store.meta.profileRefreshes = (this.store.meta.profileRefreshes ?? 0) + 1
      this.store.meta.llmCalls = (this.store.meta.llmCalls ?? 0) + 1
      this.markDirty()
      this.scheduleBriefRefresh(3000)
      this.log('info', 'refreshed the global user profile')
    } catch (error) {
      this.log('warn', `profile refresh failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.profileBusy = false
    }
  }

  /**
   * Refresh the page-level AI summary when it is missing, old, or behind the
   * latest session memories. One extra model call per few sessions; the page
   * itself only ever reads the cached result.
   * @param {number} [delay]
   */
  scheduleBriefRefresh(delay = 5000) {
    if (this.disposed || !this.llm.available) return
    const brief = this.store.global.brief ?? {}
    const digests = this.store.meta.digests ?? 0
    const age = Number.isFinite(brief.updatedAt) ? now() - brief.updatedAt : Infinity
    const staleByAge = age >= this.config.briefRefreshMinutes * 60000
    const staleByDigests = digests - (brief.digestCount ?? 0) >= this.config.briefEveryDigests
    if (brief.source === 'llm' && !staleByAge && !staleByDigests) return
    if (this.briefTimer !== null) return
    this.briefTimer = setTimeout(() => {
      this.briefTimer = null
      void this.refreshBrief()
    }, Math.max(1000, delay))
    this.briefTimer.unref?.()
  }

  async refreshBrief() {
    if (this.disposed || this.briefBusy || !this.llm.available) return
    const sessions = allSessions(this.store).filter(session => session.summary !== '').slice(0, 10)
    if (sessions.length === 0) return
    this.briefBusy = true
    try {
      const workspaceNames = new Map()
      for (const [key, ws] of Object.entries(this.store.workspaces)) workspaceNames.set(key, ws.title || ws.path)
      const sessionLines = sessions.map(session => {
        const workspaceKey = this.workspaceKeyOfSession(session.id)
        const workspace = workspaceNames.get(workspaceKey) ?? workspaceKey
        return [
          `- [${workspace}] ${session.title || '(untitled)'} (${new Date(session.lastActiveAt || session.startedAt).toISOString()})`,
          `  summary: ${session.summary}`,
          session.nextSteps?.length > 0 ? `  next: ${session.nextSteps.join('; ')}` : '',
          session.painPoints?.length > 0 ? `  pain: ${session.painPoints.join('; ')}` : '',
        ].filter(Boolean).join('\n')
      }).join('\n')
      const notes = allNotes(this.store).slice(0, 10).map(note => `(${note.kind}) ${note.text}`)
      const zh = sessions.filter(session => /[\u4e00-\u9fff]/.test(session.lastPrompt ?? '')).length
      const language = zh * 2 >= sessions.length ? 'zh' : 'en'
      const brief = await this.llm.summarizeBrief({
        profile: {
          summary: this.store.global.profile.summary,
          preferences: factsOf(this.store.global.profile.preferences).map(fact => fact.text),
          painPoints: factsOf(this.store.global.profile.painPoints).map(fact => fact.text),
          goals: factsOf(this.store.global.profile.goals).map(fact => fact.text),
        },
        sessions: sessionLines,
        notes,
        language,
        signal: this.abort.signal,
      })
      if (brief === undefined) {
        if (this.llm.lastError !== null) this.store.meta.lastError = this.llm.lastError
        return
      }
      if (this.disposed) return
      this.store.global.brief = {
        headline: brief.headline,
        focus: brief.focus,
        nextSteps: brief.nextSteps,
        blockers: brief.blockers,
        topics: brief.topics,
        updatedAt: now(),
        digestCount: this.store.meta.digests ?? 0,
        source: 'llm',
      }
      this.store.meta.llmCalls = (this.store.meta.llmCalls ?? 0) + 1
      this.markDirty()
      this.log('info', 'refreshed the page AI summary')
    } catch (error) {
      this.log('warn', `AI summary refresh failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.briefBusy = false
    }
  }

  /** @param {string} sessionId @returns {string} */
  workspaceKeyOfSession(sessionId) {
    for (const [key, ws] of Object.entries(this.store.workspaces)) {
      if (ws.sessions[sessionId] !== undefined) return key
    }
    return ''
  }

  aggregateForPrompt() {
    const aggregate = this.store.global.aggregate
    const top = (bucket, limit) => Object.entries(bucket ?? {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([key, count]) => `${key} (${count})`)
    return {
      sessions: aggregate?.sessions ?? 0,
      workspaces: Object.keys(this.store.workspaces).length,
      topics: top(aggregate?.topics, 8),
      tools: top(aggregate?.tools, 8),
      painPoints: top(aggregate?.painPoints, 6),
      preferences: top(aggregate?.preferences, 6),
      activeHours: top(aggregate?.hours, 4),
      languages: aggregate?.languages ?? {},
      firstSeenAt: aggregate?.firstSeenAt ?? null,
      lastActiveAt: aggregate?.lastActiveAt ?? null,
    }
  }

  /**
   * Import session history that predates the plugin (headers and titles only).
   */
  async backfill() {
    if (this.disposed || !this.config.backfillOnStart) return
    const query = this.ctx.get('sessionQuery')
    if (query === undefined || query === null || typeof query.listSessions !== 'function') return
    this.log('info', 'backfill: reading stored session history')
    try {
      const reference = now()
      const since = reference - this.config.backfillDays * DAY_MS
      const listedRaw = await query.listSessions()
      const listed = Array.isArray(listedRaw) ? listedRaw : []
      const allHeaders = new Map()
      for (const entry of Array.isArray(listed) ? listed : []) {
        if (entry?.header?.id !== undefined) allHeaders.set(entry.header.id, entry.header)
      }
      this.purgeSubagentRecords(allHeaders)
      const candidates = (Array.isArray(listed) ? listed : [])
        .filter(entry => entry !== null && typeof entry === 'object'
          && entry.header !== null && typeof entry.header === 'object'
          && !isSubagentHeader(entry.header)
          && typeof entry.header.cwd === 'string' && entry.header.cwd !== ''
          && Number.isFinite(entry.header.createdAt) && entry.header.createdAt >= since)
        .sort((a, b) => b.header.createdAt - a.header.createdAt)
        .slice(0, 400)
      if (candidates.length === 0) {
        this.store.meta.lastBackfillAt = reference
        this.markDirty()
        return
      }
      /** @type {Map<string, string>} */
      const titles = new Map()
      try {
        const ids = candidates.slice(0, 150).map(entry => entry.header.id)
        const snapshots = await query.readTitleSnapshots(ids)
        for (const item of Array.isArray(snapshots) ? snapshots : []) {
          const sessionId = item?.sessionId
          const title = item?.status === 'fulfilled' ? item?.value?.title?.title : undefined
          if (typeof sessionId === 'string' && typeof title === 'string' && title.trim() !== '') titles.set(sessionId, title)
        }
      } catch (error) {
        this.log('debug', `backfill titles unavailable: ${error instanceof Error ? error.message : String(error)}`)
      }
      let imported = 0
      const digestIds = []
      for (const entry of candidates) {
        const header = entry.header
        const key = this.workspaceKeyFor(header.cwd)
        if (key === '') continue
        const existing = this.store.workspaces[key]?.sessions?.[header.id]
        if (existing !== undefined) continue
        const ws = ensureWorkspace(this.store, key, { title: workspaceTitleOf(key) })
        ensureSession(this.store, key, header.id, {
          startedAt: header.createdAt,
          lastActiveAt: header.createdAt,
          title: titles.get(header.id) ?? '',
          backfilled: true,
        })
        imported++
        if (digestIds.length < this.config.backfillDigestSessions) digestIds.push(header.id)
        this.resolveWorkspaceTitle(key, header.cwd)
        ws.updatedAt = reference
      }
      this.store.meta.lastBackfillAt = reference
      rebuildAggregate(this.store)
      this.saveNow()
      this.log('info', `backfill: imported ${imported} session(s)`)
      for (const sessionId of digestIds) {
        const live = this.live.get(sessionId)
        if (live !== undefined && live.turns === 0) continue
        this.enqueueDigest(sessionId)
      }
      this.repairDigests()
    } catch (error) {
      this.log('warn', `backfill failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Register the dynamic memory context for every agent. The Harness
   * materializes it as a durable runtime-context user message after history and
   * re-emits it only when the rendered text changes.
   */
  registerPromptContext() {
    const systemPrompt = this.ctx.get('systemPrompt')
    if (systemPrompt === undefined || systemPrompt === null || typeof systemPrompt.context !== 'function') {
      this.log('warn', 'systemPrompt service is unavailable; memory will not be injected into model context')
      return
    }
    systemPrompt.context({
      name: 'memory:recall',
      order: 125,
      required: false,
      interpolate: false,
      text: (assembly) => {
        try {
          return this.injectionText(assembly?.agent)
        } catch {
          return ''
        }
      },
    })
  }

  /**
   * Render (and cache) the memory snapshot injected into one agent's requests.
   * @param {any} agent
   * @returns {string}
   */
  injectionText(agent) {
    if (this.disposed || !this.config.injectContext) return ''
    if (agent === undefined || agent === null) return ''
    const session = agent.session
    if (session === undefined || session === null) return ''
    const header = session.header ?? {}
    if (this.config.injectInSubagents !== true && (header.origin === 'subagent' || header.parentSession !== undefined || (Number.isFinite(header.delegationDepth) && header.delegationDepth > 0))) {
      return ''
    }
    const cached = this.injectionCache.get(agent)
    if (cached !== undefined) return cached
    const cwd = typeof header.cwd === 'string' ? header.cwd : ''
    const workspaceKey = this.workspaceKeyFor(cwd)
    const text = renderMemoryContext(this.store, {
      workspaceKey,
      now: now(),
      maxChars: this.config.maxContextChars,
      excludeSessionId: session.id,
    })
    const bounded = text.length > 0 ? text : ''
    this.injectionCache.set(agent, bounded)
    return bounded
  }

  /**
   * Register the three model-facing memory tools.
   * @param {any} tools
   */
  registerTools(tools) {
    // Tool bodies are called by the executor, not as methods of this instance,
    // so they close over the manager explicitly.
    const manager = this
    const textOutput = (value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]

    tools.register({
      name: 'memory_recall',
      description:
        'Search the assistant\'s long-term memory of this user and their workspaces. Returns summaries of relevant past sessions, progress and next steps, known difficulties, saved notes, and the user profile. Use it when the user refers to earlier work, asks what was done before, resumes a project, or when past context would change your answer.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What to recall, as keywords or a question. Omit to list the most recent memory.' },
          scope: { type: 'string', enum: ['all', 'global', 'workspace'], description: 'Search everything (default), only the current workspace, or only cross-workspace/global memory.' },
          days: { type: 'number', description: 'How many days back to search, from 1 to 365. Default 90.' },
        },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textOutput(value) },
      execute: async (args, exec) => {
        const request = args !== null && typeof args === 'object' ? args : {}
        const cwd = exec?.agent?.session?.header?.cwd ?? ''
        const workspaceKey = cwd === '' ? '' : manager.keyForTool(cwd)
        return renderRecall(manager.store, {
          query: typeof request.query === 'string' ? request.query : '',
          scope: request.scope === 'global' || request.scope === 'workspace' ? request.scope : 'all',
          workspaceKey,
          days: Number.isFinite(request.days) ? request.days : 90,
          now: now(),
        })
      },
    })

    tools.register({
      name: 'memory_profile',
      description:
        'Read the user profile learned from past sessions: identity and project themes, communication preferences, recurring pain points, goals, work habits, and how confident that profile is. Use it before planning a large task or when the user asks what you know about them.',
      parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: (_args, value) => textOutput(value) },
      execute: async () => renderProfile(manager.store),
    })

    tools.register({
      name: 'memory_note',
      description:
        'Record one durable memory about the user, their workspace, or ongoing work so later sessions remember it. Use it when the user states a lasting preference or correction, when you identify a recurring difficulty, or when a project decision or unfinished next step should survive this session. Do not record secrets, credentials, or one-off transient details.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The fact to remember, one or two sentences in the user\'s language.' },
          kind: { type: 'string', enum: ['preference', 'pain-point', 'goal', 'progress', 'fact'], description: 'What kind of memory this is. Default fact.' },
          scope: { type: 'string', enum: ['workspace', 'global'], description: 'workspace (default for project progress) or global (for preferences and traits that apply everywhere).' },
        },
        required: ['text'],
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textOutput(value) },
      execute: async (args, exec) => {
        const request = args !== null && typeof args === 'object' ? args : {}
        const text = typeof request.text === 'string' ? request.text.trim() : ''
        if (text === '') throw new Error('memory_note requires a non-empty text')
        const kind = NOTE_KINDS.includes(request.kind) ? request.kind : 'fact'
        const cwd = exec?.agent?.session?.header?.cwd ?? ''
        const workspaceKey = cwd === '' ? '' : manager.keyForTool(cwd)
        const scope = request.scope === 'global' || workspaceKey === '' ? 'global' : 'workspace'
        const note = addNote(manager.store, {
          text: shortText(text, 800),
          kind,
          scope,
          workspace: scope === 'workspace' ? workspaceKey : '',
          source: 'agent',
        })
        rebuildAggregate(manager.store)
        manager.saveNow()
        return scope === 'workspace'
          ? `Saved to workspace memory: (${note.kind}) ${note.text}`
          : `Saved to global memory: (${note.kind}) ${note.text}`
      },
    })
  }

  /** @param {string} cwd @returns {string} */
  keyForTool(cwd) {
    return this.workspaceKeyFor(cwd)
  }

  /** Register the Web page data endpoint when the Host serves HTTP. */
  registerHttp() {
    const webServer = this.ctx.get('webServer')
    if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') {
      this.log('debug', 'webServer service is unavailable; memory page endpoint is not registered')
      return
    }
    const connection = this.ctx.get('connection')
    const path = this.config.httpPath
    this.ctx.effect(() => webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        try {
          if (connection !== undefined && connection !== null && typeof connection.requestRejection === 'function') {
            const rejection = connection.requestRejection(req)
            if (rejection !== undefined) {
              res.statusCode = rejection
              res.end()
              return
            }
          }
          if (req.method === 'GET' || req.method === 'HEAD') {
            this.sendJson(res, 200, this.snapshotForUi())
            return
          }
          if (req.method !== 'POST') {
            res.statusCode = 405
            res.setHeader('allow', 'GET, POST')
            res.end()
            return
          }
          const body = await this.readBoundedBody(req)
          if (body === null) {
            this.sendJson(res, 413, { ok: false, error: 'body-too-large' })
            return
          }
          let parsed
          try {
            parsed = JSON.parse(body)
          } catch {
            this.sendJson(res, 400, { ok: false, error: 'invalid-json' })
            return
          }
          const result = this.runUiAction(parsed)
          this.sendJson(res, result.ok ? 200 : 400, result)
        } catch (error) {
          this.log('warn', `memory HTTP handler failed: ${error instanceof Error ? error.message : String(error)}`)
          try {
            if (!res.headersSent) this.sendJson(res, 500, { ok: false, error: 'internal' })
            else res.end()
          } catch {
            // Connection already gone.
          }
        }
      },
    }), 'dsh-memory: memory page API')
  }

  /** @param {string} path @returns {Promise<string | null>} */
  async readBoundedBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += Buffer.isBuffer(chunk) ? chunk.byteLength : Buffer.byteLength(chunk)
      if (size > MAX_HTTP_BODY_BYTES) {
        req.resume()
        return null
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  /** @param {any} res @param {number} status @param {unknown} payload */
  sendJson(res, status, payload) {
    const text = JSON.stringify(payload)
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(text)
  }

  /**
   * Apply one mutation requested by the memory page.
   * @param {unknown} body
   * @returns {{ok: boolean, error?: string, snapshot?: object}}
   */
  runUiAction(body) {
    if (body === null || typeof body !== 'object') return { ok: false, error: 'invalid-body' }
    const action = body.action
    if (action === 'add-note') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') return { ok: false, error: 'empty-text' }
      const kind = NOTE_KINDS.includes(body.kind) ? body.kind : 'fact'
      const scope = body.scope === 'workspace' && typeof body.workspace === 'string' && body.workspace !== '' ? 'workspace' : 'global'
      addNote(this.store, {
        text: shortText(text, 800),
        kind,
        scope,
        workspace: scope === 'workspace' ? body.workspace : '',
        source: 'user',
      })
      rebuildAggregate(this.store)
      this.saveNow()
      return { ok: true, snapshot: this.snapshotForUi() }
    }
    if (action === 'delete-note') {
      const noteId = typeof body.id === 'string' ? body.id : ''
      let removed = false
      const globalBefore = this.store.notes.length
      this.store.notes = this.store.notes.filter(note => note.id !== noteId)
      if (this.store.notes.length !== globalBefore) removed = true
      for (const ws of Object.values(this.store.workspaces)) {
        const before = ws.notes.length
        ws.notes = ws.notes.filter(note => note.id !== noteId)
        if (ws.notes.length !== before) removed = true
      }
      if (!removed) return { ok: false, error: 'note-not-found' }
      rebuildAggregate(this.store)
      this.saveNow()
      return { ok: true, snapshot: this.snapshotForUi() }
    }
    if (action === 'refresh-profile') {
      this.store.global.profile.refreshedSessions = Math.max(0, (this.store.meta.digests ?? 0) - this.config.profileEvery)
      if (this.profileTimer !== null) {
        clearTimeout(this.profileTimer)
        this.profileTimer = null
      }
      if (this.llm.available) {
        void this.refreshProfile()
        return { ok: true, refreshing: true, snapshot: this.snapshotForUi() }
      }
      rebuildAggregate(this.store)
      return { ok: true, refreshing: false, error: 'llm-unavailable', snapshot: this.snapshotForUi() }
    }
    if (action === 'refresh-brief') {
      if (!this.llm.available) {
        return { ok: false, error: 'llm-unavailable', snapshot: this.snapshotForUi() }
      }
      if (this.briefTimer !== null) {
        clearTimeout(this.briefTimer)
        this.briefTimer = null
      }
      void this.refreshBrief()
      return { ok: true, refreshing: true, snapshot: this.snapshotForUi() }
    }
    if (action === 'prune') {
      this.prune()
      this.saveNow()
      return { ok: true, snapshot: this.snapshotForUi() }
    }
    return { ok: false, error: 'unknown-action' }
  }

  /** @returns {object} */
  snapshotForUi() {
    const profile = effectiveProfile(this.store)
    const stats = storeStats(this.store)
    const snapshot = buildUiSnapshot(this.store, {
      now: now(),
      dataDir: this.dataDir,
      route: this.llm.currentRoute() ?? null,
      stats: {
        sessions: stats.sessions,
        workspaces: stats.workspaces,
        notes: stats.notes,
        summarized: stats.summarizedSessions,
        pending: stats.pendingSessions,
        llmCalls: stats.llmCalls,
        llmFailures: stats.llmFailures,
        lastBackfillAt: this.store.meta?.lastBackfillAt ?? null,
      },
      config: {
        summarize: this.config.summarize,
        injectContext: this.config.injectContext,
        maxContextChars: this.config.maxContextChars,
        retentionDays: this.config.retentionDays,
        profile,
      },
    })
    const cached = this.store.global.brief
    if (cached !== undefined && cached.source === 'llm' && cached.focus !== '') {
      snapshot.aiBrief = {
        ...snapshot.aiBrief,
        headline: cached.headline,
        focus: cached.focus,
        nextSteps: cached.nextSteps.length > 0 ? cached.nextSteps : snapshot.aiBrief.nextSteps,
        // Once the model has synthesized the brief, its empty blocker list is
        // authoritative: do not resurrect older difficulties from other sessions.
        blockers: cached.blockers,
        blockersSource: cached.blockers.length > 0 ? 'session' : 'none',
        topics: cached.topics.length > 0 ? cached.topics : snapshot.aiBrief.topics,
        updatedAt: cached.updatedAt ?? snapshot.aiBrief.updatedAt,
        source: 'llm',
      }
    } else if (snapshot.aiBrief !== undefined) {
      snapshot.aiBrief.source = 'derived'
    }
    snapshot.briefRefreshing = this.briefBusy
    return snapshot
  }
}
