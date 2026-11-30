/**
 * Background model calls used to turn session behavior into durable memory.
 * The plugin never imports a provider adapter: it goes through the Harness
 * `ctx.llm` service and the configured default route, so it works with any
 * provider the user has mounted.
 */
import { extractJsonObject, shortText, stringArray, uniqueStrings } from './util.js'

const DIGEST_SYSTEM = `You are the memory curator for a coding assistant (DeepSeek Harness).
You receive a transcript excerpt of one work session in one workspace.
Extract durable, factual memory about what the user did and what the assistant should remember next time.
Return ONLY one JSON object with exactly these keys:
{
  "summary": "1-2 sentences (max 120 characters): what the user worked on, what was achieved, and the outcome",
  "status_line": "one short sentence (max 60 characters): where the work stands right now",
  "progress": ["concrete completed step (max 60 characters)", "..."],
  "next_steps": ["unfinished work or next action (max 60 characters)", "..."],
  "topics": ["short topic label", "..."],
  "pain_points": ["a difficulty, friction, or repeated mistake the user hit (max 60 characters)", "..."],
  "preferences": ["a lasting user preference, style choice, or correction observed (max 60 characters)", "..."]
}
Rules:
- Use the same natural language as the user messages (Chinese if the user wrote Chinese, otherwise the same language as the user).
- Be specific: name files, features, commands and goals when they appear. Do not invent facts.
- pain_points and preferences must be supported by evidence in the transcript; return [] when unsure.
- At most 4 items per array. Keep every value compact because these become UI labels, not prose. No markdown, no code fences, no extra keys.`

const BRIEF_SYSTEM = `You write the one-screen "AI summary" shown at the top of a memory page for a coding assistant (DeepSeek Harness).
You receive the learned user profile, recent session memories, and explicit notes.
Return ONLY one JSON object with exactly these keys:
{
  "headline": "one short line (max 30 characters) naming what the user is mainly doing now",
  "focus": "1-2 sentences (max 140 characters): the newest concrete work and where it stands",
  "nextSteps": ["at most 2 concrete next actions for that work"],
  "blockers": ["at most 2 obstacles blocking the work in focus; [] when there is none"],
  "topics": ["3-6 short topic labels"]
}
Rules:
- Synthesize across sessions; do not merely copy one session summary.
- Put the newest work first and prefer concrete facts (features, files, results) over generalities. Mention older work only when it directly affects the newest work.
- Blockers must belong to the work described in focus and must still be unresolved as of the newest session. Never list a problem that was already fixed, a historical bug, or a long-term difficulty from another project; return [] when the current work is not blocked.
- Keep every value compact: this is a one-screen briefing, not a report.
- Write in the same natural language as the user's memories (Chinese when they are Chinese).
- No markdown, no code fences, no extra keys.`

const PROFILE_SYSTEM = `You maintain the long-term user profile for a coding assistant (DeepSeek Harness).
You receive the existing profile, deterministic aggregate statistics, user-written notes, and recent per-session memory digests.
Return ONLY one JSON object with exactly these keys:
{
  "summary": "3-6 sentences describing who this user is, what they build, and how they work",
  "communication_style": "how this user prefers to communicate and receive answers",
  "technical_level": "one sentence on their apparent technical level and stack",
  "preferences": [{"text": "lasting preference", "confidence": 0.0}],
  "pain_points": [{"text": "recurring difficulty or friction", "confidence": 0.0}],
  "goals": [{"text": "active goal or ongoing project theme", "confidence": 0.0}],
  "work_habits": [{"text": "observable working habit", "confidence": 0.0}]
}
Rules:
- Merge evidence with the existing profile; keep well-supported older facts, update or drop contradicted ones.
- Never invent traits without evidence. Prefer stable preferences and recurring pain points over one-off events.
- Items must be specific and actionable for a future assistant. At most 8 items per array, each at most 100 characters.
- Write in the same natural language as the session digests (Chinese when the user writes Chinese).
- confidence is a number from 0 to 1. No markdown, no code fences, no extra keys.`

/**
 * Resolve the model route used for background memory work.
 * @param {{get(name: string): any}} ctx
 * @param {Record<string, any>} config
 * @returns {{provider: string, model: string} | undefined}
 */
export function resolveRoute(ctx, config) {
  if (typeof config.provider === 'string' && config.provider !== ''
    && typeof config.model === 'string' && config.model !== '') {
    return { provider: config.provider, model: config.model }
  }
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (selection !== null && typeof selection === 'object'
      && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    // Optional service: absence just disables model-backed memory.
  }
  return undefined
}

/**
 * Abortable deadline that also follows an outer signal.
 * @param {AbortSignal | undefined} outer
 * @param {number} ms
 * @returns {{signal: AbortSignal, dispose: () => void}}
 */
function deadline(outer, ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('memory: model call timed out')), Math.max(1000, ms))
  const onAbort = () => controller.abort(outer?.reason)
  if (outer !== undefined) {
    if (outer.aborted) controller.abort(outer.reason)
    else outer.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * Background LLM client bound to one plugin instance.
 */
export class MemoryLlm {
  /**
   * @param {{get(name: string): any, logger?: Function}} ctx
   * @param {Record<string, any>} config
   * @param {(level: string, message: string) => void} log
   */
  constructor(ctx, config, log) {
    this.ctx = ctx
    this.config = config
    this.log = log
    this.route = undefined
    this.routeResolved = false
    this.lastError = null
  }

  /** @returns {{provider: string, model: string} | undefined} */
  currentRoute() {
    if (!this.routeResolved) {
      this.route = resolveRoute(this.ctx, this.config)
      this.routeResolved = true
      if (this.route === undefined) {
        this.log('warn', 'no LLM route available; memory summarization runs in heuristic mode')
      }
    }
    return this.route
  }

  /** @returns {boolean} */
  get available() {
    const llm = this.ctx.get('llm')
    return llm !== undefined && llm !== null && typeof llm.stream === 'function' && this.currentRoute() !== undefined
  }

  /**
   * One JSON-mode completion. Returns parsed JSON or undefined on any failure.
   * @param {{system: string, user: string, maxTokens?: number, signal?: AbortSignal, sessionId?: string}} request
   * @returns {Promise<Record<string, unknown> | undefined>}
   */
  async json(request) {
    this.lastError = null
    const route = this.currentRoute()
    const llm = this.ctx.get('llm')
    if (route === undefined) {
      this.lastError = 'no LLM route is configured'
      return undefined
    }
    if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
      this.lastError = 'the llm service is unavailable'
      return undefined
    }
    const maxTokens = Number.isFinite(request.maxTokens) ? request.maxTokens : 1100
    const callDeadline = deadline(request.signal, Number.isFinite(this.config.llmTimeoutMs) ? this.config.llmTimeoutMs : 120000)
    try {
      const messages = [{ role: 'user', content: [{ type: 'text', text: request.user }] }]
      let call
      if (typeof llm.prepareCall === 'function') {
        call = await llm.prepareCall({ provider: route.provider, model: route.model }, callDeadline.signal, (controls, model) => {
          const effort = model?.reasoning?.efforts?.[0]?.id
          return {
            ...controls,
            maxTokens,
            ...typeof effort === 'string' ? { reasoningEffort: effort } : {},
          }
        })
      }
      const options = {
        provider: route.provider,
        model: route.model,
        messages,
        system: request.system,
        maxTokens,
        signal: callDeadline.signal,
        ...request.sessionId === undefined ? {} : { sessionId: request.sessionId },
      }
      // A prepared call must be dispatched with exactly its resolved config;
      // adding controls here (temperature, stop, …) would fail validation.
      const stream = call === undefined ? llm.stream(options) : call.stream({ ...call.config, messages, system: request.system, signal: callDeadline.signal })
      let text = ''
      /** @type {Map<number, string>} */
      const blocks = new Map()
      let failure
      for await (const chunk of stream) {
        if (callDeadline.signal.aborted) break
        if (chunk?.type === 'text-delta') text += chunk.text
        else if (chunk?.type === 'block-end') {
          const block = chunk.block
          if (block?.type === 'text' && typeof block.text === 'string') blocks.set(chunk.index, block.text)
        } else if (chunk?.type === 'finish') {
          const reason = chunk.reason
          if (reason?.kind === 'error' || reason?.kind === 'aborted') {
            failure = reason.failure?.message ?? reason.kind
          }
        }
      }
      if (failure !== undefined) {
        this.lastError = String(failure).slice(0, 300)
        this.log('warn', `memory model call failed: ${this.lastError}`)
        return undefined
      }
      const assembled = text.trim() !== '' ? text : [...blocks.keys()].sort((a, b) => a - b).map(key => blocks.get(key)).join('')
      const parsed = extractJsonObject(assembled)
      if (parsed === undefined) {
        this.lastError = `unparseable model output (${assembled.length} chars)`
        this.log('warn', `memory model returned unparseable output (${assembled.length} chars)`)
        return undefined
      }
      return parsed
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.log('warn', `memory model call error: ${this.lastError}`)
      return undefined
    } finally {
      callDeadline.dispose()
    }
  }

  /**
   * Summarize one session transcript.
   * @param {{transcript: string, title: string, workspace: string, language: 'zh' | 'en', signal?: AbortSignal, sessionId?: string}} request
   * @returns {Promise<{summary: string, statusLine: string, progress: string[], nextSteps: string[], topics: string[], painPoints: string[], preferences: string[]} | undefined>}
   */
  async digestSession(request) {
    const languageLine = request.language === 'zh' ? 'The user writes Chinese; write every value in Chinese.' : 'Write every value in the user\'s language.'
    const parsed = await this.json({
      system: [DIGEST_SYSTEM, languageLine].filter(Boolean).join('\n'),
      user: [
        `Workspace: ${request.workspace}`,
        `Session title: ${request.title || '(untitled)'}`,
        'Transcript:',
        request.transcript,
      ].join('\n'),
      maxTokens: 1200,
      signal: request.signal,
      sessionId: request.sessionId,
    })
    if (parsed === undefined) return undefined
    const summary = shortText(parsed.summary, 1200)
    if (summary === '') return undefined
    return {
      summary,
      statusLine: shortText(parsed.status_line ?? parsed.statusLine, 400),
      progress: stringArray(parsed.progress).map(item => shortText(item, 240)).filter(Boolean).slice(0, 6),
      nextSteps: stringArray(parsed.next_steps ?? parsed.nextSteps).map(item => shortText(item, 240)).filter(Boolean).slice(0, 6),
      topics: uniqueStrings(stringArray(parsed.topics).map(item => shortText(item, 100))).slice(0, 6),
      painPoints: uniqueStrings(stringArray(parsed.pain_points ?? parsed.painPoints).map(item => shortText(item, 240))).slice(0, 6),
      preferences: uniqueStrings(stringArray(parsed.preferences).map(item => shortText(item, 240))).slice(0, 6),
    }
  }

  /**
   * Refresh the global user profile from aggregates and recent digests.
   * @param {{existing: object, aggregate: object, notes: string[], digests: string, language: 'zh' | 'en', signal?: AbortSignal, sessionId?: string}} request
   * @returns {Promise<{summary: string, communicationStyle: string, technicalLevel: string, preferences: Array<{text: string, confidence: number}>, painPoints: Array<{text: string, confidence: number}>, goals: Array<{text: string, confidence: number}>, workHabits: Array<{text: string, confidence: number}>, confidence: number} | undefined>}
   */
  async refreshProfile(request) {
    const languageLine = request.language === 'zh' ? 'The user writes Chinese; write every value in Chinese.' : 'Write every value in the user\'s language.'
    const parsed = await this.json({
      system: [PROFILE_SYSTEM, languageLine].filter(Boolean).join('\n'),
      user: [
        'Existing profile JSON:',
        JSON.stringify(request.existing),
        'Aggregate statistics JSON:',
        JSON.stringify(request.aggregate),
        'User-written notes:',
        request.notes.length > 0 ? request.notes.map(note => `- ${note}`).join('\n') : '(none)',
        'Recent session memory digests:',
        request.digests,
      ].join('\n'),
      maxTokens: 1600,
      signal: request.signal,
      sessionId: request.sessionId,
    })
    if (parsed === undefined) return undefined
    const summary = shortText(parsed.summary, 2000)
    if (summary === '') return undefined
    return {
      summary,
      communicationStyle: shortText(parsed.communication_style ?? parsed.communicationStyle, 500),
      technicalLevel: shortText(parsed.technical_level ?? parsed.technicalLevel, 500),
      preferences: factList(parsed.preferences),
      painPoints: factList(parsed.pain_points ?? parsed.painPoints),
      goals: factList(parsed.goals),
      workHabits: factList(parsed.work_habits ?? parsed.workHabits),
      confidence: Number.isFinite(parsed.confidence) ? Math.max(0, Math.min(1, parsed.confidence)) : 0.6,
    }
  }

  /**
   * Synthesize the page-level "AI summary" from the profile, recent session
   * memories, and notes. Cached by the caller; this is one extra call per few
   * sessions, not one per page view.
   * @param {{profile: object, sessions: string, notes: string[], language: 'zh' | 'en', signal?: AbortSignal, sessionId?: string}} request
   * @returns {Promise<{headline: string, focus: string, nextSteps: string[], blockers: string[], topics: string[]} | undefined>}
   */
  async summarizeBrief(request) {
    const languageLine = request.language === 'zh' ? 'The user writes Chinese; write every value in Chinese.' : 'Write every value in the user\'s language.'
    const parsed = await this.json({
      system: `${BRIEF_SYSTEM}\n${languageLine}`,
      user: [
        'Learned user profile JSON:',
        JSON.stringify(request.profile ?? {}),
        'Recent session memories:',
        request.sessions ?? '',
        'Explicit notes:',
        (request.notes ?? []).length > 0 ? request.notes.map(note => `- ${note}`).join('\n') : '(none)',
      ].join('\n'),
      maxTokens: 900,
      signal: request.signal,
      sessionId: request.sessionId,
    })
    if (parsed === undefined) return undefined
    const focus = shortText(parsed.focus, 700)
    if (focus === '') return undefined
    return {
      headline: shortText(parsed.headline, 160),
      focus,
      nextSteps: uniqueStrings(stringArray(parsed.next_steps ?? parsed.nextSteps).map(item => shortText(item, 240))).slice(0, 3),
      blockers: uniqueStrings(stringArray(parsed.blockers).map(item => shortText(item, 240))).slice(0, 3),
      topics: uniqueStrings(stringArray(parsed.topics).map(item => shortText(item, 100))).slice(0, 6),
    }
  }
}

/**
 * Normalize a fact list that may hold strings or {text, confidence} objects.
 * @param {unknown} value
 * @returns {Array<{text: string, confidence: number}>}
 */
function factList(value) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(value) ? value : []) {
    const raw = typeof item === 'string' ? item : item !== null && typeof item === 'object' ? item.text : ''
    const text = shortText(raw, 240)
    if (text === '') continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const confidence = item !== null && typeof item === 'object' && Number.isFinite(item.confidence)
      ? Math.max(0, Math.min(1, item.confidence))
      : 0.6
    out.push({ text, confidence })
    if (out.length >= 8) break
  }
  return out
}
