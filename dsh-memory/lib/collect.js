/**
 * Turn a session surface (or a live derived message list) into the compact
 * behavioral facts the memory store keeps. Pure: no I/O, no ctx.
 */
import { looksCjk, shortText, uniqueStrings } from './util.js'

const FILE_TOOL_HINTS = new Set([
  'read', 'write', 'edit', 'view', 'create', 'str_replace_editor', 'glob', 'grep', 'files', 'apply_patch',
])
const PATH_KEYS = ['path', 'file_path', 'filePath', 'file', 'target', 'paths', 'files']
const MAX_PROMPTS = 40
const MAX_ASSISTANT_TEXTS = 24
const MAX_TOOL_CALLS = 200

/**
 * @param {readonly unknown[]} content
 * @returns {string}
 */
export function textOfContent(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Parse a raw tool argument JSON string without throwing.
 * @param {unknown} raw
 * @returns {Record<string, unknown> | undefined}
 */
function parseArguments(raw) {
  if (raw === null || typeof raw !== 'object') {
    if (typeof raw !== 'string') return undefined
    try {
      const parsed = JSON.parse(raw)
      return parsed !== null && typeof parsed === 'object' ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return /** @type {Record<string, unknown>} */ (raw)
}

/**
 * Collect path-like strings from one tool call, so the memory can say which
 * files a session touched even though the model never repeats them.
 * @param {string} toolName
 * @param {Record<string, unknown> | undefined} args
 * @returns {string[]}
 */
function filePathsOfToolCall(toolName, args) {
  if (args === undefined) return []
  const out = []
  for (const key of PATH_KEYS) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '' && (key !== 'file' || FILE_TOOL_HINTS.has(toolName))) {
      out.push(value)
    } else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string' && item.trim() !== '') out.push(item)
    }
  }
  if (out.length === 0 && FILE_TOOL_HINTS.has(toolName)) {
    // Some file tools carry the path under a nested object.
    for (const value of Object.values(args)) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const key of PATH_KEYS) {
          const nested = /** @type {Record<string, unknown>} */ (value)[key]
          if (typeof nested === 'string' && nested.trim() !== '') out.push(nested)
        }
      }
    }
  }
  return out.slice(0, 6)
}

/**
 * Build the fact bundle for one session.
 * @param {Array<{type: string, time?: number, data?: any}>} events session surface events or pseudo-events
 * @param {{startedAt?: number, title?: string}} [meta]
 * @returns {{
 *   prompts: Array<{text: string, time: number}>,
 *   assistantTexts: Array<{text: string, time: number}>,
 *   toolNameCounts: Record<string, number>,
 *   toolCallCount: number,
 *   toolErrorCount: number,
 *   files: string[],
 *   turns: number,
 *   userMessageCount: number,
 *   lastPrompt: string,
 *   lastAssistantText: string,
 *   startedAt: number | null,
 *   lastActiveAt: number | null,
 *   language: 'zh' | 'en',
 *   eventCount: number,
 * }}
 */
export function collectSessionFacts(events, meta = {}) {
  const prompts = []
  const assistantTexts = []
  const toolNameCounts = {}
  /** Tool calls carried inside assistant messages (surface events omit `tool/call`). */
  const surfaceToolCounts = {}
  /** @type {string[]} */
  const surfaceFiles = []
  /** @type {string[]} */
  const files = []
  let toolCallCount = 0
  let toolErrorCount = 0
  let turns = 0
  let userMessageCount = 0
  let startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : null
  let lastActiveAt = null
  let lastPrompt = ''
  let lastAssistantText = ''
  let zhChars = 0
  let enChars = 0

  for (const event of Array.isArray(events) ? events : []) {
    if (event === null || typeof event !== 'object') continue
    const time = Number.isFinite(event.time) ? event.time : null
    if (time !== null) {
      if (startedAt === null || time < startedAt) startedAt = time
      if (lastActiveAt === null || time > lastActiveAt) lastActiveAt = time
    }
    const data = event.data
    switch (event.type) {
      case 'user/message': {
        const source = data?.source
        if (source === null || typeof source !== 'object' || source.kind !== 'user') break
        const text = textOfContent(data.content)
        if (text === '') break
        userMessageCount++
        lastPrompt = shortText(text, 800)
        prompts.push({ text: shortText(text, 4000), time: time ?? 0 })
        if (looksCjk(text)) zhChars += text.length
        else enChars += text.length
        break
      }
      case 'assistant/message': {
        const message = data?.message
        const text = textOfContent(message?.content)
        if (text !== '') {
          lastAssistantText = shortText(text, 1200)
          assistantTexts.push({ text: shortText(text, 2500), time: time ?? 0 })
        }
        for (const block of Array.isArray(message?.content) ? message.content : []) {
          if (block?.type !== 'tool-call' || typeof block.name !== 'string') continue
          surfaceToolCounts[block.name] = (surfaceToolCounts[block.name] ?? 0) + 1
          for (const path of filePathsOfToolCall(block.name, parseArguments(block.arguments))) {
            if (surfaceFiles.length < 24) surfaceFiles.push(path)
          }
        }
        break
      }
      case 'tool/call': {
        const name = typeof data?.name === 'string' ? data.name : ''
        if (name !== '') {
          toolNameCounts[name] = (toolNameCounts[name] ?? 0) + 1
          toolCallCount++
        }
        for (const path of filePathsOfToolCall(name, parseArguments(data?.arguments))) {
          if (files.length < 24) files.push(path)
        }
        break
      }
      case 'tool/result': {
        const failed = data?.message?.isError === true || data?.error !== undefined
        if (failed) toolErrorCount++
        break
      }
      case 'turn/end': {
        turns++
        break
      }
      case 'session/title': {
        if (typeof data?.title === 'string' && data.title.trim() !== '') meta.title = data.title
        break
      }
      default:
        break
    }
  }

  const language = zhChars === 0 && enChars === 0 ? 'zh' : zhChars >= enChars ? 'zh' : 'en'
  const sawToolCallEvents = toolCallCount > 0
  const effectiveToolCounts = sawToolCallEvents ? toolNameCounts : surfaceToolCounts
  const effectiveToolCallCount = sawToolCallEvents
    ? toolCallCount
    : Object.values(surfaceToolCounts).reduce((total, count) => total + count, 0)
  return {
    prompts: prompts.slice(-MAX_PROMPTS),
    assistantTexts: assistantTexts.slice(-MAX_ASSISTANT_TEXTS),
    toolNameCounts: effectiveToolCounts,
    toolCallCount: Math.min(effectiveToolCallCount, MAX_TOOL_CALLS),
    toolErrorCount,
    files: uniqueStrings(sawToolCallEvents ? files : [...files, ...surfaceFiles]).slice(0, 24),
    turns,
    userMessageCount,
    lastPrompt,
    lastAssistantText,
    startedAt,
    lastActiveAt,
    language,
    eventCount: Array.isArray(events) ? events.length : 0,
  }
}

/**
 * Build a model-readable transcript from facts, bounded by characters.
 * @param {ReturnType<typeof collectSessionFacts>} facts
 * @param {{workspace: string, title: string, maxChars: number, now: number}} options
 * @returns {string}
 */
export function buildTranscript(facts, options) {
  const maxChars = Math.max(2000, Number.isFinite(options.maxChars) ? options.maxChars : 20000)
  const parts = []
  parts.push(`Workspace: ${options.workspace}`)
  parts.push(`Session title: ${options.title || '(untitled)'}`)
  if (facts.startedAt !== null) {
    parts.push(`Started: ${new Date(facts.startedAt).toISOString()}`)
    parts.push(`Duration: ${Math.max(0, Math.round(((facts.lastActiveAt ?? options.now) - facts.startedAt) / 60000))} minutes`)
  }
  parts.push(`Turns: ${facts.turns}; human messages: ${facts.userMessageCount}; tool calls: ${facts.toolCallCount}; tool errors: ${facts.toolErrorCount}`)
  const tools = Object.entries(facts.toolNameCounts).sort((a, b) => b[1] - a[1]).slice(0, 12)
  if (tools.length > 0) parts.push(`Tools: ${tools.map(([name, count]) => `${name}×${count}`).join(', ')}`)
  if (facts.files.length > 0) parts.push(`Files referenced: ${facts.files.join(', ')}`)
  parts.push('')
  parts.push('Human messages (oldest to newest, truncated):')
  for (const [index, prompt] of facts.prompts.entries()) {
    parts.push(`[U${index + 1}] ${prompt.text.replace(/\n+/g, '\n').slice(0, 1200)}`)
  }
  if (facts.assistantTexts.length > 0) {
    parts.push('')
    parts.push('Assistant replies (oldest to newest, truncated):')
    for (const [index, reply] of facts.assistantTexts.entries()) {
      parts.push(`[A${index + 1}] ${reply.text.replace(/\n+/g, '\n').slice(0, 900)}`)
    }
  }
  let text = parts.join('\n')
  if (text.length > maxChars) {
    // Keep the beginning (task framing) and the newest third (current state).
    const head = text.slice(0, Math.floor(maxChars * 0.35))
    const tail = text.slice(text.length - Math.floor(maxChars * 0.6))
    text = `${head}\n\n… [older messages truncated] …\n\n${tail}`
  }
  return text
}

/**
 * Deterministic session summary used when the LLM is unavailable, still
 * queued, or failed.
 * @param {ReturnType<typeof collectSessionFacts>} facts
 * @param {{title: string}} options
 * @returns {{summary: string, progress: string[], nextSteps: string[], topics: string[], statusLine: string}}
 */
export function heuristicDigest(facts, options) {
  const prompt = facts.lastPrompt || facts.prompts.at(-1)?.text || ''
  const first = facts.prompts[0]?.text ?? ''
  const toolNames = Object.entries(facts.toolNameCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name)
  const subject = shortText(first || options.title || '一次会话', 120)
  const pieces = []
  pieces.push(`围绕「${subject}」进行了 ${facts.turns || 1} 轮对话`)
  if (facts.toolCallCount > 0) pieces.push(`调用了 ${facts.toolCallCount} 次工具${toolNames.length > 0 ? `（${toolNames.join('、')}）` : ''}`)
  if (facts.files.length > 0) pieces.push(`涉及 ${facts.files.length} 个文件`)
  if (facts.toolErrorCount > 0) pieces.push(`出现 ${facts.toolErrorCount} 次工具错误`)
  const summary = `${pieces.join('，')}。`
  const progress = prompt === '' ? [] : [`最后在处理：${shortText(prompt, 160)}`]
  return {
    summary: shortText(summary, 500),
    progress,
    nextSteps: [],
    topics: uniqueStrings([shortText(options.title, 40), shortText(first, 40)]).filter(item => item !== '').slice(0, 3),
    statusLine: shortText(facts.lastAssistantText || prompt, 200),
  }
}

/**
 * Convert a live `deriveMessages()` result into the pseudo-event shape the
 * fact collector understands, for sessions no query backend can read.
 * @param {ReadonlyArray<any>} messages
 * @param {{startedAt?: number}} [meta]
 * @returns {Array<{type: string, time?: number, data?: any}>}
 */
export function messagesAsEvents(messages, meta = {}) {
  const now = Date.now()
  const events = []
  const startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : now
  for (const [index, message] of (Array.isArray(messages) ? messages : []).entries()) {
    if (message === null || typeof message !== 'object') continue
    const time = startedAt + index
    if (message.role === 'user') {
      events.push({ type: 'user/message', time, data: { content: message.content, source: message.source } })
    } else if (message.role === 'assistant') {
      events.push({ type: 'assistant/message', time, data: { message } })
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type === 'tool-call' && typeof block.name === 'string') {
          events.push({ type: 'tool/call', time, data: { name: block.name, arguments: block.arguments } })
        }
      }
    } else if (message.role === 'tool') {
      events.push({ type: 'tool/result', time, data: { message } })
    }
  }
  return events
}
