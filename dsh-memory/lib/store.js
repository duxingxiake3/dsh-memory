/**
 * In-memory model of the plugin's durable memory file.
 *
 * The store is plain JSON so it can be loaded, inspected and edited by hand.
 * All functions here are pure with respect to the object they receive; the
 * manager owns persistence and scheduling.
 */
import { iso, now, dayKey, weekStartKey, uniqueStrings, shortText, stringArray } from './util.js'

export const STORE_VERSION = 1
export const NOTE_KINDS = ['preference', 'pain-point', 'goal', 'progress', 'fact']

/** @typedef {'preference' | 'pain-point' | 'goal' | 'progress' | 'fact'} NoteKind */

/**
 * @typedef {object} SessionRecord
 * @property {string} id
 * @property {string} title
 * @property {number} startedAt
 * @property {number} lastActiveAt
 * @property {number} turnCount
 * @property {number} userMessageCount
 * @property {number} toolCalls
 * @property {number} errorCount
 * @property {string} summary
 * @property {string} statusLine
 * @property {string[]} progress
 * @property {string[]} nextSteps
 * @property {string[]} topics
 * @property {string[]} painPoints
 * @property {string[]} preferences
 * @property {Record<string, number>} tools
 * @property {string[]} files
 * @property {string} lastPrompt
 * @property {{turns: number, digestedAt: number | null, source: 'llm' | 'heuristic' | 'none', pending: boolean}} digest
 * @property {boolean} backfilled
 */

/**
 * @typedef {object} NoteRecord
 * @property {string} id
 * @property {string} text
 * @property {NoteKind} kind
 * @property {'global' | 'workspace'} scope
 * @property {string} workspace
 * @property {number} createdAt
 * @property {'agent' | 'user' | 'summary'} source
 */

/**
 * The page-level AI brief: one synthesized overview of recent work that is
 * cached between requests instead of being recomputed on every page load.
 * @returns {object}
 */
export function emptyBrief() {
  return {
    headline: '',
    focus: '',
    nextSteps: [],
    blockers: [],
    topics: [],
    updatedAt: null,
    digestCount: 0,
    source: 'none',
  }
}

/** @param {unknown} raw @returns {object} */
function normalizeBrief(raw) {
  const brief = emptyBrief()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return brief
  const source = /** @type {Record<string, any>} */ (raw)
  brief.headline = shortText(source.headline, 160)
  brief.focus = shortText(source.focus, 800)
  brief.nextSteps = uniqueStrings(stringArray(source.nextSteps).map(item => shortText(item, 240))).slice(0, 4)
  brief.blockers = uniqueStrings(stringArray(source.blockers).map(item => shortText(item, 240))).slice(0, 4)
  brief.topics = uniqueStrings(stringArray(source.topics).map(item => shortText(item, 120))).slice(0, 8)
  brief.updatedAt = Number.isFinite(source.updatedAt) ? source.updatedAt : null
  brief.digestCount = Number.isSafeInteger(source.digestCount) ? Math.max(0, source.digestCount) : 0
  brief.source = source.source === 'llm' ? 'llm' : 'none'
  return brief
}

/** @returns {object} a fresh empty store */
export function emptyStore() {
  const ts = now()
  return {
    version: STORE_VERSION,
    createdAt: ts,
    updatedAt: ts,
    global: {
      profile: {
        summary: '',
        communicationStyle: '',
        technicalLevel: '',
        preferences: [],
        painPoints: [],
        goals: [],
        workHabits: [],
        confidence: 0,
        updatedAt: null,
        refreshedSessions: 0,
      },
      aggregate: emptyAggregate(),
      brief: emptyBrief(),
    },
    workspaces: {},
    notes: [],
    meta: {
      lastBackfillAt: null,
      digests: 0,
      profileRefreshes: 0,
      llmCalls: 0,
      llmFailures: 0,
      lastError: null,
    },
  }
}

/** @returns {object} */
export function emptyAggregate() {
  return {
    sessions: 0,
    workspaces: {},
    topics: {},
    tools: {},
    painPoints: {},
    preferences: {},
    languages: {},
    hours: {},
    firstSeenAt: null,
    lastActiveAt: null,
  }
}

/** @param {number} ts @returns {string} local hour bucket, e.g. `19` */
function hourKey(ts) {
  return String(new Date(ts).getHours()).padStart(2, '0')
}

/** @param {Record<string, number>} bucket @param {string} key @param {number} [amount] */
function bump(bucket, key, amount = 1) {
  if (typeof key !== 'string' || key.trim() === '') return
  bucket[key] = (bucket[key] ?? 0) + amount
}

/** @param {Record<string, number>} bucket @param {number} max @returns {Array<{key: string, count: number}>} */
export function topCounts(bucket, max = 5) {
  if (bucket === null || typeof bucket !== 'object') return []
  return Object.keys(bucket)
    .map(key => ({ key, count: bucket[key] }))
    .filter(item => Number.isFinite(item.count) && item.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, max)
}

/**
 * Validate and upgrade a decoded store document. Unknown future versions are
 * kept but normalized defensively; the caller decides whether to rewrite.
 * @param {unknown} raw
 * @returns {object}
 */
export function normalizeStore(raw) {
  const store = emptyStore()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return store
  const source = /** @type {Record<string, any>} */ (raw)
  store.version = Number.isSafeInteger(source.version) ? source.version : 0
  if (Number.isFinite(source.createdAt)) store.createdAt = source.createdAt
  if (Number.isFinite(source.updatedAt)) store.updatedAt = source.updatedAt

  const profile = source.global?.profile
  if (profile !== null && typeof profile === 'object') {
    store.global.profile.summary = shortText(profile.summary, 2000)
    store.global.profile.communicationStyle = shortText(profile.communicationStyle, 500)
    store.global.profile.technicalLevel = shortText(profile.technicalLevel, 500)
    store.global.profile.preferences = normalizeFacts(profile.preferences)
    store.global.profile.painPoints = normalizeFacts(profile.painPoints)
    store.global.profile.goals = normalizeFacts(profile.goals)
    store.global.profile.workHabits = normalizeFacts(profile.workHabits)
    store.global.profile.confidence = Number.isFinite(profile.confidence) ? profile.confidence : 0
    store.global.profile.updatedAt = Number.isFinite(profile.updatedAt) ? profile.updatedAt : null
    store.global.profile.refreshedSessions = Number.isSafeInteger(profile.refreshedSessions)
      ? Math.max(0, profile.refreshedSessions)
      : 0
  }

  store.global.brief = normalizeBrief(source.global?.brief)

  if (source.workspaces !== null && typeof source.workspaces === 'object' && !Array.isArray(source.workspaces)) {
    for (const [key, value] of Object.entries(source.workspaces)) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
      const ws = /** @type {Record<string, any>} */ (value)
      if (typeof ws.path !== 'string' || ws.path === '') continue
      store.workspaces[key] = {
        path: ws.path,
        title: shortText(ws.title, 120) || ws.path,
        createdAt: Number.isFinite(ws.createdAt) ? ws.createdAt : store.createdAt,
        updatedAt: Number.isFinite(ws.updatedAt) ? ws.updatedAt : store.createdAt,
        firstSeenAt: Number.isFinite(ws.firstSeenAt) ? ws.firstSeenAt : store.createdAt,
        lastSeenAt: Number.isFinite(ws.lastSeenAt) ? ws.lastSeenAt : store.createdAt,
        sessions: {},
        notes: Array.isArray(ws.notes) ? ws.notes.map(normalizeNote).filter(Boolean) : [],
      }
      const sessions = ws.sessions !== null && typeof ws.sessions === 'object' && !Array.isArray(ws.sessions)
        ? ws.sessions
        : {}
      for (const [sessionId, session] of Object.entries(sessions)) {
        store.workspaces[key].sessions[sessionId] = normalizeSession(session, sessionId)
      }
    }
  }

  if (Array.isArray(source.notes)) store.notes = source.notes.map(normalizeNote).filter(Boolean)
  if (source.meta !== null && typeof source.meta === 'object') {
    const meta = /** @type {Record<string, any>} */ (source.meta)
    store.meta.lastBackfillAt = Number.isFinite(meta.lastBackfillAt) ? meta.lastBackfillAt : null
    store.meta.digests = Number.isSafeInteger(meta.digests) ? Math.max(0, meta.digests) : 0
    store.meta.profileRefreshes = Number.isSafeInteger(meta.profileRefreshes) ? Math.max(0, meta.profileRefreshes) : 0
    store.meta.llmCalls = Number.isSafeInteger(meta.llmCalls) ? Math.max(0, meta.llmCalls) : 0
    store.meta.llmFailures = Number.isSafeInteger(meta.llmFailures) ? Math.max(0, meta.llmFailures) : 0
    store.meta.lastError = typeof meta.lastError === 'string' ? shortText(meta.lastError, 300) : null
  }
  rebuildAggregate(store)
  return store
}

/** @param {unknown} value @returns {Array<{text: string, confidence: number, updatedAt: number | null}>} */
function normalizeFacts(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    const text = typeof item === 'string' ? item : item !== null && typeof item === 'object' ? item.text : ''
    const clean = shortText(text, 240)
    if (clean === '') continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const confidence = item !== null && typeof item === 'object' && Number.isFinite(item.confidence)
      ? Math.max(0, Math.min(1, item.confidence))
      : 0.6
    const updatedAt = item !== null && typeof item === 'object' && Number.isFinite(item.updatedAt) ? item.updatedAt : null
    out.push({ text: clean, confidence, updatedAt })
  }
  return out.slice(0, 24)
}

/** @param {unknown} value @param {string} fallbackId @returns {SessionRecord} */
function normalizeSession(value, fallbackId) {
  const source = value !== null && typeof value === 'object' ? /** @type {Record<string, any>} */ (value) : {}
  const startedAt = Number.isFinite(source.startedAt) ? source.startedAt : Date.now()
  return {
    id: typeof source.id === 'string' ? source.id : fallbackId,
    title: shortText(source.title, 120),
    startedAt,
    lastActiveAt: Number.isFinite(source.lastActiveAt) ? source.lastActiveAt : startedAt,
    turnCount: Number.isSafeInteger(source.turnCount) ? Math.max(0, source.turnCount) : 0,
    userMessageCount: Number.isSafeInteger(source.userMessageCount) ? Math.max(0, source.userMessageCount) : 0,
    toolCalls: Number.isSafeInteger(source.toolCalls) ? Math.max(0, source.toolCalls) : 0,
    errorCount: Number.isSafeInteger(source.errorCount) ? Math.max(0, source.errorCount) : 0,
    summary: shortText(source.summary, 1200),
    statusLine: shortText(source.statusLine, 400),
    progress: stringArray(source.progress).map(item => shortText(item, 240)).filter(Boolean).slice(0, 10),
    nextSteps: stringArray(source.nextSteps).map(item => shortText(item, 240)).filter(Boolean).slice(0, 10),
    topics: stringArray(source.topics).map(item => shortText(item, 120)).filter(Boolean).slice(0, 10),
    painPoints: stringArray(source.painPoints).map(item => shortText(item, 240)).filter(Boolean).slice(0, 10),
    preferences: stringArray(source.preferences).map(item => shortText(item, 240)).filter(Boolean).slice(0, 10),
    tools: source.tools !== null && typeof source.tools === 'object' && !Array.isArray(source.tools) ? { ...source.tools } : {},
    files: stringArray(source.files).map(item => shortText(item, 300)).filter(Boolean).slice(0, 30),
    lastPrompt: shortText(source.lastPrompt, 800),
    digest: {
      turns: Number.isSafeInteger(source.digest?.turns) ? Math.max(0, source.digest.turns) : 0,
      digestedAt: Number.isFinite(source.digest?.digestedAt) ? source.digest.digestedAt : null,
      source: source.digest?.source === 'llm' || source.digest?.source === 'heuristic' ? source.digest.source : 'none',
      pending: source.digest?.pending === true,
      attempts: Number.isSafeInteger(source.digest?.attempts) ? Math.max(0, source.digest.attempts) : 0,
    },
    backfilled: source.backfilled === true,
  }
}

/** @param {unknown} value @returns {NoteRecord | undefined} */
function normalizeNote(value) {
  if (value === null || typeof value !== 'object') return undefined
  const source = /** @type {Record<string, any>} */ (value)
  const text = shortText(source.text, 800)
  if (text === '') return undefined
  return {
    id: typeof source.id === 'string' ? source.id : `note-${now()}-${Math.random().toString(36).slice(2, 8)}`,
    text,
    kind: NOTE_KINDS.includes(source.kind) ? source.kind : 'fact',
    scope: source.scope === 'workspace' ? 'workspace' : 'global',
    workspace: typeof source.workspace === 'string' ? source.workspace : '',
    createdAt: Number.isFinite(source.createdAt) ? source.createdAt : now(),
    source: source.source === 'agent' || source.source === 'user' ? source.source : 'summary',
  }
}

/**
 * Return the workspace record for a canonical path, creating it when absent.
 * @param {object} store
 * @param {string} key canonical workspace path
 * @param {{title?: string}} [meta]
 * @returns {object}
 */
export function ensureWorkspace(store, key, meta = {}) {
  const ts = now()
  let ws = store.workspaces[key]
  if (ws === undefined) {
    ws = {
      path: key,
      title: shortText(meta.title, 120) || key,
      createdAt: ts,
      updatedAt: ts,
      firstSeenAt: ts,
      lastSeenAt: ts,
      sessions: {},
      notes: [],
    }
    store.workspaces[key] = ws
  } else if (typeof meta.title === 'string' && meta.title.trim() !== '' && ws.title !== meta.title) {
    ws.title = shortText(meta.title, 120)
  }
  return ws
}

/**
 * Insert or update one session record.
 * @param {object} store
 * @param {string} workspaceKey
 * @param {string} sessionId
 * @param {Partial<SessionRecord> & {path?: string, workspaceTitle?: string}} [patch]
 * @returns {SessionRecord}
 */
export function ensureSession(store, workspaceKey, sessionId, patch = {}) {
  const ws = ensureWorkspace(store, workspaceKey, { title: patch.workspaceTitle })
  let record = ws.sessions[sessionId]
  const ts = now()
  if (record === undefined) {
    record = normalizeSession({
      id: sessionId,
      startedAt: Number.isFinite(patch.startedAt) ? patch.startedAt : ts,
      lastActiveAt: Number.isFinite(patch.lastActiveAt) ? patch.lastActiveAt : ts,
      title: patch.title,
    }, sessionId)
    ws.sessions[sessionId] = record
  }
  applySessionPatch(record, patch)
  if (record.lastActiveAt > ws.lastSeenAt) ws.lastSeenAt = record.lastActiveAt
  if (record.startedAt < ws.firstSeenAt) ws.firstSeenAt = record.startedAt
  ws.updatedAt = Math.max(ws.updatedAt, ts)
  return record
}

/**
 * Apply only the fields present on a patch to one session record.
 * @param {SessionRecord} record
 * @param {Partial<SessionRecord>} patch
 */
export function applySessionPatch(record, patch) {
  const scalar = ['title', 'summary', 'statusLine', 'lastPrompt']
  for (const field of scalar) {
    if (typeof patch[field] === 'string' && patch[field] !== '') {
      record[field] = field === 'title' ? shortText(patch[field], 120) : shortText(patch[field], field === 'lastPrompt' ? 800 : 1200)
    }
  }
  const numeric = ['startedAt', 'lastActiveAt', 'turnCount', 'userMessageCount', 'toolCalls', 'errorCount']
  for (const field of numeric) {
    if (Number.isFinite(patch[field])) record[field] = Math.max(field === 'startedAt' ? 0 : 0, patch[field])
  }
  const lists = ['progress', 'nextSteps', 'topics', 'painPoints', 'preferences', 'files']
  for (const field of lists) {
    if (Array.isArray(patch[field])) record[field] = uniqueStrings(patch[field]).slice(0, field === 'files' ? 30 : 10)
  }
  if (patch.tools !== null && typeof patch.tools === 'object') {
    for (const [name, count] of Object.entries(patch.tools)) {
      if (typeof name === 'string' && Number.isFinite(count)) record.tools[name] = (record.tools[name] ?? 0) + count
    }
  }
  if (patch.digest !== null && typeof patch.digest === 'object') {
    record.digest = { ...record.digest, ...patch.digest }
  }
  if (patch.backfilled === true) record.backfilled = true
}

/**
 * Add a note to global or workspace scope.
 * @param {object} store
 * @param {{text: string, kind?: NoteKind, scope?: 'global' | 'workspace', workspace?: string, source?: 'agent' | 'user' | 'summary'}} input
 * @returns {NoteRecord}
 */
export function addNote(store, input) {
  const note = normalizeNote({
    id: `note-${now()}-${Math.random().toString(36).slice(2, 8)}`,
    text: input.text,
    kind: input.kind,
    scope: input.scope,
    workspace: input.workspace,
    createdAt: now(),
    source: input.source,
  })
  if (note === undefined) throw new Error('memory note text must not be empty')
  if (note.scope === 'workspace') {
    const ws = ensureWorkspace(store, input.workspace ?? '')
    ws.notes.push(note)
    if (ws.notes.length > 80) ws.notes = ws.notes.slice(-80)
    ws.updatedAt = now()
  } else {
    store.notes.push(note)
    if (store.notes.length > 200) store.notes = store.notes.slice(-200)
  }
  store.updatedAt = now()
  rebuildAggregate(store)
  return note
}

/**
 * Recompute the deterministic global aggregate from every stored session and
 * note. Cheap enough (a few thousand records) to run after each digest.
 * @param {object} store
 */
export function rebuildAggregate(store) {
  const aggregate = emptyAggregate()
  const workspaces = Object.values(store.workspaces)
  aggregate.workspaces = {}
  for (const ws of workspaces) {
    for (const session of Object.values(ws.sessions)) {
      aggregate.sessions++
      bump(aggregate.workspaces, ws.title || ws.path)
      for (const [tool, count] of Object.entries(session.tools)) bump(aggregate.tools, tool, count)
      for (const topic of session.topics) bump(aggregate.topics, topic)
      for (const pain of session.painPoints) bump(aggregate.painPoints, pain)
      for (const pref of session.preferences) bump(aggregate.preferences, pref)
      bump(aggregate.hours, hourKey(session.lastActiveAt || session.startedAt))
      if (session.userMessageCount > 0) bump(aggregate.languages, looksLikeChinese(session.lastPrompt) ? 'zh' : 'en')
      if (aggregate.firstSeenAt === null || session.startedAt < aggregate.firstSeenAt) aggregate.firstSeenAt = session.startedAt
      if (aggregate.lastActiveAt === null || session.lastActiveAt > aggregate.lastActiveAt) aggregate.lastActiveAt = session.lastActiveAt
    }
  }
  for (const note of store.notes) {
    if (note.kind === 'pain-point') bump(aggregate.painPoints, note.text)
    else if (note.kind === 'preference') bump(aggregate.preferences, note.text)
  }
  store.global.aggregate = aggregate
  store.updatedAt = now()
}

/** @param {string} text @returns {boolean} */
function looksLikeChinese(text) {
  return /[\u4e00-\u9fff]/.test(typeof text === 'string' ? text : '')
}

/**
 * Deterministic profile used before the first LLM profile refresh succeeds.
 * @param {object} store
 * @returns {{summary: string, preferences: string[], painPoints: string[], goals: string[], workHabits: string[], confidence: number}}
 */
export function fallbackProfile(store) {
  const aggregate = store.global.aggregate ?? emptyAggregate()
  const topics = topCounts(aggregate.topics, 6).map(item => item.key)
  const tools = topCounts(aggregate.tools, 5).map(item => item.key)
  const pains = topCounts(aggregate.painPoints, 5).map(item => item.key)
  const prefs = topCounts(aggregate.preferences, 5).map(item => item.key)
  const workspaces = topCounts(aggregate.workspaces, 4).map(item => item.key)
  const summary = aggregate.sessions === 0
    ? ''
    : `已记录 ${aggregate.sessions} 个会话，涉及 ${Object.keys(store.workspaces).length} 个工作区`
      + `${workspaces.length > 0 ? `（${workspaces.join('、')}）` : ''}`
      + `${topics.length > 0 ? `；主要话题：${topics.join('、')}` : ''}`
      + `${tools.length > 0 ? `；常用工具：${tools.join('、')}` : ''}。`
  const habits = []
  const activeHours = topCounts(aggregate.hours, 3).map(item => `${item.key} 点`)
  if (activeHours.length > 0) habits.push(`常在 ${activeHours.join('、')} 工作`)
  return {
    summary,
    preferences: prefs,
    painPoints: pains,
    goals: [],
    workHabits: habits,
    confidence: aggregate.sessions === 0 ? 0 : Math.min(0.5, 0.15 + aggregate.sessions * 0.02),
  }
}

/**
 * Delete sessions beyond the retention window and per-workspace caps.
 * @param {object} store
 * @param {{retentionDays?: number, maxSessionsPerWorkspace?: number, maxWorkspaces?: number}} options
 * @param {number} [reference]
 * @returns {{removedSessions: number, removedWorkspaces: number}}
 */
export function pruneStore(store, options = {}, reference = now()) {
  const retentionDays = Number.isFinite(options.retentionDays) && options.retentionDays > 0 ? options.retentionDays : 120
  const perWorkspace = Number.isFinite(options.maxSessionsPerWorkspace) && options.maxSessionsPerWorkspace > 0
    ? options.maxSessionsPerWorkspace
    : 250
  const maxWorkspaces = Number.isFinite(options.maxWorkspaces) && options.maxWorkspaces > 0 ? options.maxWorkspaces : 40
  const cutoff = reference - retentionDays * 24 * 60 * 60 * 1000
  let removedSessions = 0
  let removedWorkspaces = 0
  for (const [key, ws] of Object.entries(store.workspaces)) {
    const records = Object.entries(ws.sessions)
      .filter(([, session]) => (session.lastActiveAt || session.startedAt) >= cutoff)
      .sort((a, b) => (b[1].lastActiveAt || b[1].startedAt) - (a[1].lastActiveAt || a[1].startedAt))
      .slice(0, perWorkspace)
    const keep = new Set(records.map(([id]) => id))
    for (const id of Object.keys(ws.sessions)) {
      if (!keep.has(id)) {
        delete ws.sessions[id]
        removedSessions++
      }
    }
    if (records.length === 0 && ws.notes.length === 0) {
      delete store.workspaces[key]
      removedWorkspaces++
    }
  }
  const workspaceEntries = Object.entries(store.workspaces)
    .sort((a, b) => (b[1].lastSeenAt || 0) - (a[1].lastSeenAt || 0))
  for (const [key] of workspaceEntries.slice(maxWorkspaces)) {
    delete store.workspaces[key]
    removedWorkspaces++
  }
  if (removedSessions > 0 || removedWorkspaces > 0) rebuildAggregate(store)
  return { removedSessions, removedWorkspaces }
}

/**
 * Sessions grouped by local day, newest day first.
 * @param {Iterable<SessionRecord>} sessions
 * @returns {Map<string, SessionRecord[]>}
 */
export function groupByDay(sessions) {
  const days = new Map()
  for (const session of sessions) {
    const key = dayKey(session.lastActiveAt || session.startedAt)
    const list = days.get(key)
    if (list === undefined) days.set(key, [session])
    else list.push(session)
  }
  for (const list of days.values()) list.sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
  return days
}

/**
 * Sessions whose activity fell inside [since, reference], newest first.
 * @param {Iterable<SessionRecord>} sessions
 * @param {number} since
 * @param {number} [reference]
 * @returns {SessionRecord[]}
 */
export function sessionsSince(sessions, since, reference = now()) {
  const out = []
  for (const session of sessions) {
    const at = session.lastActiveAt || session.startedAt
    if (at >= since && at <= reference) out.push(session)
  }
  return out.sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
}

/** @param {object} store @returns {SessionRecord[]} all sessions newest first */
export function allSessions(store) {
  const out = []
  for (const ws of Object.values(store.workspaces)) {
    for (const session of Object.values(ws.sessions)) out.push(session)
  }
  return out.sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
}

/** @param {object} store @returns {NoteRecord[]} every note newest first */
export function allNotes(store) {
  const out = [...store.notes]
  for (const ws of Object.values(store.workspaces)) out.push(...ws.notes)
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * Lightweight stats for tools and the UI.
 * @param {object} store
 */
export function storeStats(store) {
  const sessions = allSessions(store)
  return {
    sessions: sessions.length,
    workspaces: Object.keys(store.workspaces).length,
    notes: allNotes(store).length,
    firstSeenAt: store.global.aggregate?.firstSeenAt ?? null,
    lastActiveAt: store.global.aggregate?.lastActiveAt ?? null,
    summarizedSessions: sessions.filter(session => session.digest.source === 'llm').length,
    pendingSessions: sessions.filter(session => session.digest.pending).length,
    llmCalls: store.meta.llmCalls ?? 0,
    llmFailures: store.meta.llmFailures ?? 0,
    profileUpdatedAt: store.global.profile.updatedAt,
    profileConfidence: store.global.profile.confidence,
  }
}

/** @param {object} store @param {string} key @returns {object | undefined} */
export function workspaceByKey(store, key) {
  return typeof key === 'string' && key !== '' ? store.workspaces[key] : undefined
}

/**
 * Resolve workspace by a session cwd, tolerating trailing separators and, on
 * Windows, drive-letter case differences.
 * @param {object} store
 * @param {string} cwd
 * @returns {{key: string, workspace: object} | undefined}
 */
export function resolveWorkspace(store, cwd) {
  if (typeof cwd !== 'string' || cwd === '') return undefined
  const direct = normalizeLoose(cwd)
  for (const [key, workspace] of Object.entries(store.workspaces)) {
    if (normalizeLoose(key) === direct || normalizeLoose(workspace.path) === direct) return { key, workspace }
  }
  return undefined
}

/** @param {string} value @returns {string} */
function normalizeLoose(value) {
  let text = String(value ?? '').replace(/[\\/]+$/, '')
  if (process.platform === 'win32') text = text.toLowerCase()
  return text
}

/** @param {object} store @returns {string[]} workspace keys sorted by last activity, newest first */
export function workspaceKeysByActivity(store) {
  return Object.entries(store.workspaces)
    .sort((a, b) => (b[1].lastSeenAt || 0) - (a[1].lastSeenAt || 0))
    .map(([key]) => key)
}

/** @param {number} ts @returns {string} ISO timestamp used in reports */
export function stamp(ts = now()) {
  return iso(ts)
}

/** @param {number} ts @returns {number} start of the local week containing ts */
export function weekStartMs(ts) {
  const key = weekStartKey(ts)
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
}
