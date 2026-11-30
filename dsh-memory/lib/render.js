/**
 * Pure renderers: the model-facing memory snapshot, recall/profile text for
 * tools, and the JSON snapshot the Web page reads.
 */
import {
  allNotes,
  allSessions,
  fallbackProfile,
  sessionsSince,
  topCounts,
} from './store.js'
import {
  dayKey,
  formatLocal,
  previousDayKey,
  relativeAge,
  shortText,
  uniqueStrings,
  weekStartKey,
} from './util.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** @param {unknown} list @returns {Array<{text: string, confidence: number}>} */
export function factsOf(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    const text = typeof item === 'string' ? item : item !== null && typeof item === 'object' ? item.text : ''
    const clean = shortText(text, 240)
    if (clean === '') continue
    const confidence = item !== null && typeof item === 'object' && Number.isFinite(item.confidence) ? item.confidence : 0.6
    out.push({ text: clean, confidence })
  }
  return out
}

/**
 * Effective profile: the model-written one when present, otherwise the
 * deterministic fallback built from aggregates.
 * @param {object} store
 */
export function effectiveProfile(store) {
  const stored = store.global?.profile ?? {}
  const fallback = fallbackProfile(store)
  const hasStored = typeof stored.summary === 'string' && stored.summary.trim() !== ''
  return {
    summary: hasStored ? stored.summary : fallback.summary,
    communicationStyle: typeof stored.communicationStyle === 'string' ? stored.communicationStyle : '',
    technicalLevel: typeof stored.technicalLevel === 'string' ? stored.technicalLevel : '',
    preferences: factsOf(stored.preferences?.length > 0 ? stored.preferences : fallback.preferences.map(text => ({ text }))),
    painPoints: factsOf(stored.painPoints?.length > 0 ? stored.painPoints : fallback.painPoints.map(text => ({ text }))),
    goals: factsOf(stored.goals),
    workHabits: factsOf(stored.workHabits?.length > 0 ? stored.workHabits : fallback.workHabits.map(text => ({ text }))),
    confidence: hasStored && Number.isFinite(stored.confidence) ? stored.confidence : fallback.confidence,
    updatedAt: Number.isFinite(stored.updatedAt) ? stored.updatedAt : null,
    generated: hasStored,
  }
}

/**
 * Sessions of one workspace that were active inside the window.
 * @param {object} store
 * @param {string} workspaceKey
 * @param {number} now
 * @param {number} days
 */
export function workspaceSessionsSince(store, workspaceKey, now, days) {
  const ws = store.workspaces?.[workspaceKey]
  if (ws === undefined) return []
  return sessionsSince(Object.values(ws.sessions), now - days * DAY_MS, now)
}

/**
 * A compact deterministic digest of a set of sessions.
 * @param {Array<any>} sessions
 */
export function summarizeSessions(sessions) {
  const topics = new Map()
  const progress = []
  const nextSteps = []
  for (const session of sessions) {
    for (const topic of session.topics ?? []) topics.set(topic, (topics.get(topic) ?? 0) + 1)
    for (const item of session.progress ?? []) if (progress.length < 6) progress.push(item)
    for (const item of session.nextSteps ?? []) if (nextSteps.length < 6) nextSteps.push(item)
  }
  return {
    count: sessions.length,
    topics: [...topics.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([topic]) => topic),
    progress: uniqueStrings(progress).slice(0, 6),
    nextSteps: uniqueStrings(nextSteps).slice(0, 6),
  }
}

/**
 * Sessions active on one local calendar day, newest first.
 * @param {Iterable<any>} sessions
 * @param {string} day
 */
export function sessionsOnDay(sessions, day) {
  return [...sessions]
    .filter(session => dayKey(session.lastActiveAt || session.startedAt) === day)
    .sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
}

/** @param {Array<any>} sessions @returns {string} */
function sessionLines(sessions, limit = 4) {
  return sessions.slice(0, limit).map(session => {
    const when = formatLocal(session.lastActiveAt || session.startedAt)
    const title = session.title || shortText(session.lastPrompt, 60) || '未命名会话'
    const summary = session.summary || session.statusLine
    return summary === '' ? `- ${when} ${title}` : `- ${when} ${title}：${shortText(summary, 220)}`
  }).join('\n')
}

/**
 * Render one workspace's "yesterday + last 7 days" block.
 * @param {object} store
 * @param {string} workspaceKey
 * @param {number} now
 * @param {string} [excludeSessionId] the session currently assembling its own request
 * @returns {string}
 */
export function renderWorkspaceDigest(store, workspaceKey, now = Date.now(), excludeSessionId = '') {
  const ws = store.workspaces?.[workspaceKey]
  if (ws === undefined) return ''
  const sessions = Object.values(ws.sessions).filter(session => session.id !== excludeSessionId)
  const week = sessionsSince(sessions, now - 7 * DAY_MS, now)
  const yesterday = previousDayKey(now)
  const ySessions = sessionsOnDay(sessions, yesterday)
  const lines = [`Workspace: ${ws.title || ws.path} (${ws.path})`]
  if (sessions.length === 0) {
    lines.push('No earlier sessions in this workspace are recorded yet.')
    return lines.join('\n')
  }
  lines.push(`Recorded sessions in this workspace: ${sessions.length}; last activity: ${relativeAge(ws.lastSeenAt || now, now)}.`)
  if (week.length > 0) {
    const weekSummary = summarizeSessions(week)
    lines.push(`Last 7 days: ${weekSummary.count} session(s)${weekSummary.topics.length > 0 ? `, topics: ${weekSummary.topics.join(', ')}` : ''}.`)
    const weekLines = sessionLines(week, 5)
    if (weekLines !== '') lines.push(weekLines)
    if (weekSummary.nextSteps.length > 0) lines.push(`Open items this week: ${weekSummary.nextSteps.join('; ')}`)
  }
  if (ySessions.length > 0) {
    lines.push(`Yesterday (${yesterday}):`)
    lines.push(sessionLines(ySessions, 4))
    const ySummary = summarizeSessions(ySessions)
    if (ySummary.progress.length > 0) lines.push(`- Progress: ${ySummary.progress.join('; ')}`)
    if (ySummary.nextSteps.length > 0) lines.push(`- Next steps: ${ySummary.nextSteps.join('; ')}`)
  } else if (week.length > 0) {
    const latest = week[0]
    lines.push(`Most recent session (${formatLocal(latest.lastActiveAt || latest.startedAt)}): ${latest.title || '(untitled)'}`)
    if (latest.summary) lines.push(`- ${shortText(latest.summary, 300)}`)
    if (Array.isArray(latest.nextSteps) && latest.nextSteps.length > 0) lines.push(`- Next steps: ${latest.nextSteps.join('; ')}`)
  }
  const recent = sessions
    .filter(session => session.statusLine || session.nextSteps?.length > 0)
    .sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))[0]
  if (recent !== undefined && recent.statusLine) lines.push(`Where things stand: ${shortText(recent.statusLine, 260)}`)
  const painPoints = uniqueStrings(sessions.flatMap(session => session.painPoints ?? [])).slice(0, 4)
  if (painPoints.length > 0) lines.push(`Known difficulties here: ${painPoints.join('; ')}`)
  const preferences = uniqueStrings(sessions.flatMap(session => session.preferences ?? [])).slice(0, 4)
  if (preferences.length > 0) lines.push(`Observed preferences here: ${preferences.join('; ')}`)
  const wsNotes = Array.isArray(ws.notes) ? ws.notes.slice(-4) : []
  if (wsNotes.length > 0) lines.push(`Notes: ${wsNotes.map(note => shortText(note.text, 160)).join('; ')}`)
  return lines.join('\n')
}

/**
 * Render recent global activity when the current workspace has no memory yet.
 * @param {object} store
 * @param {number} now
 * @param {string} [excludeSessionId]
 * @returns {string}
 */
export function renderGlobalRecent(store, now = Date.now(), excludeSessionId = '') {
  const sessions = allSessions(store).filter(session => session.id !== excludeSessionId)
  if (sessions.length === 0) return ''
  const week = sessionsSince(sessions, now - 7 * DAY_MS, now)
  const lines = [`Global recent activity: ${week.length} session(s) in the last 7 days across ${Object.keys(store.workspaces).length} workspace(s).`]
  const byWorkspace = new Map()
  for (const [key, ws] of Object.entries(store.workspaces)) {
    const wsWeek = sessionsSince(
      Object.values(ws.sessions).filter(session => session.id !== excludeSessionId),
      now - 7 * DAY_MS,
      now,
    )
    if (wsWeek.length === 0) continue
    byWorkspace.set(ws.title || key, wsWeek)
  }
  for (const [title, wsSessions] of [...byWorkspace.entries()].slice(0, 4)) {
    const latest = wsSessions[0]
    lines.push(`- ${title}: ${wsSessions.length} session(s), latest ${formatLocal(latest.lastActiveAt || latest.startedAt)} — ${shortText(latest.summary || latest.title, 200)}`)
  }
  return lines.join('\n')
}

/**
 * Render the durable memory snapshot injected into a model request.
 * @param {object} store
 * @param {{workspaceKey?: string, now?: number, maxChars?: number}} [options]
 * @returns {string}
 */
export function renderMemoryContext(store, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const maxChars = Number.isFinite(options.maxChars) ? options.maxChars : 3500
  const profile = effectiveProfile(store)
  const parts = []
  parts.push('Long-term memory (maintained by the dsh-memory plugin). Use the memory_recall tool for details, memory_profile for the full profile, and memory_note to record a new durable fact.')
  if (profile.summary) {
    parts.push(`User profile (global, confidence ${Math.round(profile.confidence * 100)}%): ${shortText(profile.summary, 900)}`)
    const prefs = profile.preferences.slice(0, 5).map(fact => fact.text)
    if (prefs.length > 0) parts.push(`Preferences: ${prefs.join('; ')}`)
    const pains = profile.painPoints.slice(0, 5).map(fact => fact.text)
    if (pains.length > 0) parts.push(`Known pain points: ${pains.join('; ')}`)
    const goals = profile.goals.slice(0, 4).map(fact => fact.text)
    if (goals.length > 0) parts.push(`Goals: ${goals.join('; ')}`)
    if (profile.communicationStyle) parts.push(`Communication style: ${shortText(profile.communicationStyle, 300)}`)
    const habits = profile.workHabits.slice(0, 4).map(fact => fact.text)
    if (habits.length > 0) parts.push(`Work habits: ${habits.join('; ')}`)
  }
  if (typeof options.workspaceKey === 'string' && options.workspaceKey !== '') {
    const wsDigest = renderWorkspaceDigest(store, options.workspaceKey, now, options.excludeSessionId ?? '')
    if (wsDigest !== '') parts.push('', wsDigest)
    else parts.push('', 'This workspace has no earlier recorded sessions yet.')
  }
  const globalRecent = renderGlobalRecent(store, now, options.excludeSessionId ?? '')
  if (globalRecent !== '') parts.push('', globalRecent)
  const globalNotes = Array.isArray(store.notes) ? store.notes.slice(-5) : []
  if (globalNotes.length > 0) parts.push('', `Saved notes: ${globalNotes.map(note => shortText(note.text, 160)).join('; ')}`)
  let text = parts.join('\n').trim()
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`
  return text
}

/**
 * Rank matching sessions for a recall query.
 * @param {Array<any>} sessions
 * @param {string} query
 * @param {number} limit
 */
function searchSessions(sessions, query, limit) {
  const needle = String(query ?? '').toLowerCase().trim()
  const terms = needle.split(/\s+/).filter(term => term.length > 0)
  const scored = []
  for (const session of sessions) {
    const haystack = [
      session.title,
      session.summary,
      session.statusLine,
      session.lastPrompt,
      ...(session.topics ?? []),
      ...(session.progress ?? []),
      ...(session.nextSteps ?? []),
      ...(session.painPoints ?? []),
      ...(session.preferences ?? []),
      ...(session.files ?? []),
    ].join('\n').toLowerCase()
    let score = 0
    if (terms.length === 0) score = 1
    else {
      for (const term of terms) if (haystack.includes(term)) score++
      if (score === 0) continue
    }
    scored.push({ session, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || (b.session.lastActiveAt || b.session.startedAt) - (a.session.lastActiveAt || a.session.startedAt))
    .slice(0, limit)
    .map(item => item.session)
}

/**
 * Render `memory_recall` output.
 * @param {object} store
 * @param {{query?: string, scope?: 'all' | 'global' | 'workspace', workspaceKey?: string, days?: number, now?: number}} request
 * @returns {string}
 */
export function renderRecall(store, request = {}) {
  const now = Number.isFinite(request.now) ? request.now : Date.now()
  const days = Number.isFinite(request.days) && request.days > 0 ? Math.min(365, request.days) : 90
  const scope = request.scope === 'global' || request.scope === 'workspace' ? request.scope : 'all'
  const query = typeof request.query === 'string' ? request.query.trim() : ''
  const since = now - days * DAY_MS
  const profile = effectiveProfile(store)
  const lines = []
  if (scope !== 'workspace' && profile.summary) {
    lines.push(`User profile: ${shortText(profile.summary, 700)}`)
    const prefs = profile.preferences.slice(0, 4).map(fact => fact.text)
    if (prefs.length > 0) lines.push(`Preferences: ${prefs.join('; ')}`)
    const pains = profile.painPoints.slice(0, 4).map(fact => fact.text)
    if (pains.length > 0) lines.push(`Known pain points: ${pains.join('; ')}`)
  }
  /** @type {Array<{workspace: string, session: any}>} */
  const candidates = []
  for (const [key, ws] of Object.entries(store.workspaces)) {
    if (scope === 'workspace' && key !== request.workspaceKey) continue
    for (const session of Object.values(ws.sessions)) {
      const at = session.lastActiveAt || session.startedAt
      if (at < since) continue
      candidates.push({ workspace: ws.title || ws.path, session })
    }
  }
  const matched = searchSessions(candidates.map(item => item.session), query, 8)
  const matchedSet = new Set(matched.map(session => session.id))
  const picked = candidates.filter(item => matchedSet.has(item.session.id))
  if (picked.length === 0) {
    lines.push(query === '' ? 'No matching memory in the requested range.' : `No memory matched "${query}".`)
  } else {
    lines.push(query === '' ? 'Most relevant recent sessions:' : `Sessions matching "${query}":`)
    for (const { workspace, session } of picked) {
      lines.push('')
      lines.push(`[${formatLocal(session.lastActiveAt || session.startedAt)}] ${workspace} — ${session.title || '(untitled)'}`)
      if (session.summary) lines.push(`  Summary: ${shortText(session.summary, 600)}`)
      if (session.statusLine) lines.push(`  Status: ${shortText(session.statusLine, 300)}`)
      if (session.progress?.length > 0) lines.push(`  Progress: ${session.progress.join('; ')}`)
      if (session.nextSteps?.length > 0) lines.push(`  Next steps: ${session.nextSteps.join('; ')}`)
      if (session.painPoints?.length > 0) lines.push(`  Difficulties: ${session.painPoints.join('; ')}`)
      if (session.preferences?.length > 0) lines.push(`  Preferences: ${session.preferences.join('; ')}`)
      if (session.files?.length > 0) lines.push(`  Files: ${session.files.slice(0, 8).join(', ')}`)
    }
  }
  const notes = allNotes(store).filter(note => note.createdAt >= since)
    .filter(note => scope !== 'workspace' || note.scope === 'global' || note.workspace === request.workspaceKey)
    .filter(note => query === '' || note.text.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 8)
  if (notes.length > 0) {
    lines.push('')
    lines.push('Saved notes:')
    for (const note of notes) lines.push(`- (${note.kind}) ${note.text}`)
  }
  return lines.join('\n').trim()
}

/**
 * Render `memory_profile` output.
 * @param {object} store
 * @returns {string}
 */
export function renderProfile(store) {
  const profile = effectiveProfile(store)
  const stats = store.global?.aggregate ?? {}
  const lines = []
  lines.push(`User profile (confidence ${Math.round(profile.confidence * 100)}%${profile.updatedAt ? `, updated ${formatLocal(profile.updatedAt)}` : ''})`)
  if (profile.summary) lines.push('', profile.summary)
  else lines.push('', 'No profile has been learned yet. Talk with the user and record observations with memory_note.')
  if (profile.communicationStyle) lines.push('', `Communication style: ${profile.communicationStyle}`)
  if (profile.technicalLevel) lines.push(`Technical level: ${profile.technicalLevel}`)
  const section = (title, facts) => {
    if (facts.length === 0) return
    lines.push('', `${title}:`)
    for (const fact of facts) lines.push(`- ${fact.text}${fact.confidence < 0.5 ? ' (low confidence)' : ''}`)
  }
  section('Preferences', profile.preferences)
  section('Pain points', profile.painPoints)
  section('Goals', profile.goals)
  section('Work habits', profile.workHabits)
  lines.push('', `Observed: ${stats.sessions ?? 0} sessions, workspaces: ${Object.keys(store.workspaces ?? {}).length}, first seen: ${stats.firstSeenAt ? formatLocal(stats.firstSeenAt) : 'unknown'}.`)
  return lines.join('\n')
}

/**
 * Render one session's memory card, used by recall and the UI.
 * @param {any} session
 * @returns {string}
 */
export function renderSessionCard(session) {
  const lines = [`${session.title || '(untitled)'} — ${formatLocal(session.lastActiveAt || session.startedAt)}`]
  if (session.summary) lines.push(session.summary)
  if (session.statusLine) lines.push(`Status: ${session.statusLine}`)
  if (session.nextSteps?.length > 0) lines.push(`Next steps: ${session.nextSteps.join('; ')}`)
  return lines.join('\n')
}

/**
 * Compose the one-screen "AI summary" briefing: what the user worked on most
 * recently, what comes next, and which difficulties recur. Every ingredient is
 * already model-generated memory, so the card is a summary of summaries rather
 * than a second model call.
 * @param {Array<any>} workspaces rendered workspace views, newest activity first
 * @param {any} profile effective profile
 * @param {any} stats rendered statistics
 * @param {number} now
 * @returns {{focus: string, focusWorkspace: string, focusTitle: string, nextSteps: string[], blockers: string[], topics: string[], updatedAt: number, sessionCount: number, summarizedCount: number}}
 */
export function buildAiBrief(workspaces, profile, stats, now = Date.now()) {
  const candidates = []
  for (const workspace of workspaces) {
    for (const session of workspace.recentSessions ?? []) {
      if (session.summary === '' && session.statusLine === '') continue
      candidates.push({ workspace, session })
    }
  }
  candidates.sort((a, b) => (b.session.when || 0) - (a.session.when || 0))
  const latest = candidates[0]
  const activeWorkspace = latest?.workspace ?? workspaces[0]
  const focus = latest?.session.statusLine
    || shortText(latest?.session.summary, 260)
    || shortText(profile.summary, 260)
    || ''
  const nextSteps = uniqueStrings([
    ...(latest?.session.nextSteps ?? []),
    ...(activeWorkspace?.week?.nextSteps ?? []),
    ...(activeWorkspace?.current?.nextSteps ?? []),
  ]).slice(0, 2)
  const sessionBlockers = uniqueStrings([
    ...(latest?.session.painPoints ?? []),
    ...((activeWorkspace?.recentSessions ?? []).flatMap(session => session.painPoints ?? [])),
  ])
  const blockers = sessionBlockers.length > 0
    ? sessionBlockers.slice(0, 2)
    : uniqueStrings((profile.painPoints ?? []).map(fact => fact.text)).slice(0, 2)
  const topics = uniqueStrings([
    ...(latest?.session.topics ?? []),
    ...(activeWorkspace?.week?.topics ?? []),
  ]).slice(0, 6)
  return {
    focus,
    focusWorkspace: latest?.workspace?.title ?? '',
    focusTitle: latest?.session?.title ?? '',
    nextSteps,
    blockers,
    blockersSource: sessionBlockers.length > 0 ? 'session' : 'profile',
    topics,
    updatedAt: Math.max(profile.updatedAt ?? 0, latest?.session?.when ?? 0) || now,
    sessionCount: stats.sessions ?? 0,
    summarizedCount: stats.summarized ?? 0,
  }
}

/**
 * Build the JSON payload of `GET /memory/api`, consumed by the Web page.
 * @param {object} store
 * @param {{now?: number, dataDir?: string, config?: Record<string, any>, route?: {provider: string, model: string}, stats?: object}} [options]
 */
export function buildUiSnapshot(store, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const profile = effectiveProfile(store)
  const sessions = allSessions(store)
  const yKey = previousDayKey(now)
  const ySessions = sessionsOnDay(sessions, yKey)
  const weekSessions = sessionsSince(sessions, now - 7 * DAY_MS, now)
  const workspaces = []
  for (const [key, ws] of Object.entries(store.workspaces)) {
    const wsSessions = Object.values(ws.sessions)
    const wsWeek = workspaceSessionsSince(store, key, now, 7)
    const wsYesterday = sessionsOnDay(wsSessions, yKey)
    const latest = wsSessions.slice().sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))[0]
    const weekSummary = summarizeSessions(wsWeek)
    const yesterdaySummary = summarizeSessions(wsYesterday)
    workspaces.push({
      key,
      title: ws.title || ws.path,
      path: ws.path,
      lastSeenAt: ws.lastSeenAt,
      sessionCount: wsSessions.length,
      week: {
        count: wsWeek.length,
        topics: weekSummary.topics,
        nextSteps: weekSummary.nextSteps,
        sessions: wsWeek.slice(0, 6).map(sessionView),
      },
      yesterday: {
        date: yKey,
        count: wsYesterday.length,
        progress: yesterdaySummary.progress,
        nextSteps: yesterdaySummary.nextSteps,
        sessions: wsYesterday.slice(0, 6).map(sessionView),
      },
      current: latest === undefined ? null : {
        sessionId: latest.id,
        title: latest.title,
        statusLine: latest.statusLine,
        nextSteps: latest.nextSteps,
        when: latest.lastActiveAt || latest.startedAt,
      },
      recentSessions: wsSessions
        .slice()
        .sort((a, b) => (b.lastActiveAt || b.startedAt) - (a.lastActiveAt || a.startedAt))
        .slice(0, 8)
        .map(sessionView),
      notes: (Array.isArray(ws.notes) ? ws.notes : []).slice(-10).reverse(),
    })
  }
  workspaces.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
  const stats = options.stats ?? {
    sessions: sessions.length,
    workspaces: Object.keys(store.workspaces).length,
    notes: allNotes(store).length,
    summarized: sessions.filter(session => session.digest?.source === 'llm').length,
    pending: sessions.filter(session => session.digest?.pending).length,
    llmCalls: store.meta?.llmCalls ?? 0,
    llmFailures: store.meta?.llmFailures ?? 0,
    lastBackfillAt: store.meta?.lastBackfillAt ?? null,
  }
  return {
    version: 1,
    generatedAt: now,
    dataDir: options.dataDir ?? '',
    route: options.route ?? null,
    config: options.config ?? {},
    stats,
    aiBrief: buildAiBrief(workspaces, profile, stats, now),
    profile: {
      summary: profile.summary,
      communicationStyle: profile.communicationStyle,
      technicalLevel: profile.technicalLevel,
      preferences: profile.preferences.slice(0, 10),
      painPoints: profile.painPoints.slice(0, 10),
      goals: profile.goals.slice(0, 8),
      workHabits: profile.workHabits.slice(0, 8),
      confidence: profile.confidence,
      updatedAt: profile.updatedAt,
      generated: profile.generated,
    },
    aggregate: {
      sessions: sessions.length,
      workspaces: Object.keys(store.workspaces).length,
      topTools: topCounts(store.global?.aggregate?.tools ?? {}, 6),
      topTopics: topCounts(store.global?.aggregate?.topics ?? {}, 8),
      topPainPoints: topCounts(store.global?.aggregate?.painPoints ?? {}, 6),
      firstSeenAt: store.global?.aggregate?.firstSeenAt ?? null,
      lastActiveAt: store.global?.aggregate?.lastActiveAt ?? null,
    },
    global: {
      yesterday: {
        date: yKey,
        count: ySessions.length,
        sessions: ySessions.slice(0, 8).map(sessionView),
      },
      week: {
        weekStart: weekStartKey(now),
        count: weekSessions.length,
        sessions: weekSessions.slice(0, 10).map(sessionView),
      },
      notes: (Array.isArray(store.notes) ? store.notes : []).slice(-20).reverse(),
    },
    workspaces,
  }
}

/** @param {any} session */
function sessionView(session) {
  return {
    id: session.id,
    title: session.title,
    when: session.lastActiveAt || session.startedAt,
    summary: session.summary,
    statusLine: session.statusLine,
    progress: session.progress ?? [],
    nextSteps: session.nextSteps ?? [],
    topics: session.topics ?? [],
    painPoints: session.painPoints ?? [],
    preferences: session.preferences ?? [],
    digest: session.digest?.source ?? 'none',
    backfilled: session.backfilled === true,
  }
}
