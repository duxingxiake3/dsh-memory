/**
 * Small time/text/path helpers shared by the memory plugin.
 * No third-party imports: the plugin only relies on Node builtins and the
 * Harness `ctx` API, so it stays loadable from any profile.
 */

/** @returns {number} current epoch milliseconds */
export function now() {
  return Date.now()
}

/** @param {number} ts @returns {string} ISO timestamp */
export function iso(ts) {
  return new Date(ts).toISOString()
}

/** @param {number} ts @returns {string} local calendar day `YYYY-MM-DD` */
export function dayKey(ts) {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** @param {number} ts @returns {string} local calendar day for the previous day */
export function previousDayKey(ts) {
  return dayKey(ts - 24 * 60 * 60 * 1000)
}

/** Monday-based local week start key, e.g. `2026-11-24`. @param {number} ts @returns {string} */
export function weekStartKey(ts) {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  const offset = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - offset)
  return dayKey(d.getTime())
}

/** @param {number} ts @returns {string} `YYYY-MM-DD HH:mm` in local time */
export function formatLocal(ts) {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${dayKey(ts)} ${hh}:${mm}`
}

/** @param {number} ts @returns {string} compact relative age such as `3 天前` / `5 小时前` */
export function relativeAge(ts, reference = Date.now()) {
  const delta = Math.max(0, reference - ts)
  const minutes = Math.floor(delta / 60000)
  if (minutes < 2) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  return `${days} 天前`
}

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {string} trimmed, whitespace-collapsed, length-bounded text
 */
export function shortText(value, max = 200) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

/**
 * Make a URL/filename-safe slug from an arbitrary workspace path.
 * @param {string} value
 * @returns {string}
 */
export function slug(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)
}

/** @param {unknown} value @returns {unknown[]} */
export function asArray(value) {
  return Array.isArray(value) ? value : []
}

/** @param {unknown} value @returns {string[]} */
export function stringArray(value) {
  return asArray(value).filter(item => typeof item === 'string')
}

/** Deduplicate strings, preserving order and ignoring case/width differences. @param {Iterable<string>} values @returns {string[]} */
export function uniqueStrings(values) {
  const seen = new Set()
  const out = []
  for (const value of values) {
    const text = shortText(value, 240)
    if (text === '') continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}

/**
 * Keep the last `max` items of an array.
 * @template T
 * @param {T[]} values
 * @param {number} max
 * @returns {T[]}
 */
export function tail(values, max) {
  return values.length <= max ? values : values.slice(values.length - max)
}

/**
 * Parse the first JSON object found in model output (handles ```json fences).
 * @param {string} text
 * @returns {Record<string, unknown> | undefined}
 */
export function extractJsonObject(text) {
  if (typeof text !== 'string') return undefined
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether the text is predominantly CJK, used to pick the reply language.
 * @param {string} text
 * @returns {boolean}
 */
export function looksCjk(text) {
  if (typeof text !== 'string' || text.length === 0) return false
  let cjk = 0
  let letters = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x4e00 && code <= 0x9fff) cjk++
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) letters++
  }
  return cjk > 0 && cjk >= letters * 0.25
}

/**
 * Canonical filesystem spelling for a workspace key: realpath when the
 * directory exists, otherwise the original absolute path. Windows drive
 * letter casing is normalized so it does not split one project into two.
 * @param {string} cwd
 * @param {(path: string) => string} [realpathSync]
 * @returns {string}
 */
export function normalizeWorkspacePath(cwd, realpathSync) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return ''
  let resolved = cwd
  if (typeof realpathSync === 'function') {
    try {
      resolved = realpathSync(cwd)
    } catch {
      resolved = cwd
    }
  }
  resolved = resolved.replace(/[\\/]+$/, '')
  if (process.platform === 'win32') {
    const lower = resolved.toLowerCase()
    if (lower.length > 1 && resolved[1] === ':') resolved = resolved[0].toUpperCase() + resolved.slice(1)
  }
  return resolved
}

/**
 * Directory title used when the workspace registry has no title.
 * @param {string} workspacePath
 * @returns {string}
 */
export function workspaceTitleOf(workspacePath) {
  const parts = String(workspacePath ?? '').split(/[\\/]+/).filter(Boolean)
  return parts.length === 0 ? 'workspace' : parts[parts.length - 1]
}

/**
 * Render a compact human duration for a session.
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const minutes = Math.round(ms / 60000)
  if (minutes < 1) return '<1 分钟'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}
