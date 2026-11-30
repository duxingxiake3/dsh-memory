import assert from 'node:assert/strict'
import {
  emptyStore, normalizeStore, ensureWorkspace, ensureSession, addNote, rebuildAggregate,
  pruneStore, storeStats, groupByDay, sessionsSince, fallbackProfile, STORE_VERSION,
} from '../dsh-memory/lib/store.js'
import { collectSessionFacts, heuristicDigest, buildTranscript, messagesAsEvents } from '../dsh-memory/lib/collect.js'
import {
  renderMemoryContext, renderRecall, renderProfile, buildUiSnapshot, effectiveProfile,
  renderWorkspaceDigest,
} from '../dsh-memory/lib/render.js'

const now = Date.now()
const DAY = 24 * 60 * 60 * 1000

// --- collect facts from a realistic surface ---
const events = [
  { type: 'user/message', time: now - 3 * 60 * 60 * 1000, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '帮我把记忆插件的存储层实现一下，先写数据模型。' }] } },
  { type: 'assistant/message', time: now - 2.9 * 60 * 60 * 1000, data: { message: { role: 'assistant', content: [{ type: 'text', text: '好的，我先创建 lib/store.js。' }, { type: 'tool-call', id: 'call-1', name: 'write', arguments: '{"path":"/workspace/dsh-memory/lib/store.js","content":"..."}' }] } } },
  { type: 'tool/call', time: now - 2.8 * 60 * 60 * 1000, data: { turn: 1, step: 1, callId: 'call-1', name: 'write', arguments: '{"path":"/workspace/dsh-memory/lib/store.js"}' } },
  { type: 'tool/result', time: now - 2.7 * 60 * 60 * 1000, data: { turn: 1, step: 1, message: { role: 'tool', isError: false, content: [{ type: 'text', text: 'ok' }] } } },
  { type: 'tool/call', time: now - 2.6 * 60 * 60 * 1000, data: { turn: 1, step: 2, callId: 'call-2', name: 'pwsh', arguments: '{"command":"node --check lib/store.js"}' } },
  { type: 'tool/result', time: now - 2.5 * 60 * 60 * 1000, data: { turn: 1, step: 2, message: { role: 'tool', isError: true, content: [] }, error: { name: 'SyntaxError', code: 'E_SYNTAX' } } },
  { type: 'turn/end', time: now - 2.4 * 60 * 60 * 1000, data: { turn: 1, reason: { kind: 'completed' } } },
  { type: 'session/title', time: now - 2.3 * 60 * 60 * 1000, data: { title: '记忆插件存储层', messageSeqs: [0], source: { kind: 'user' } } },
  { type: 'user/message', time: now - 2 * 60 * 60 * 1000, data: { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'injected context should not count' }] } },
]
const facts = collectSessionFacts(events, { startedAt: now - 3 * 60 * 60 * 1000 })
assert.equal(facts.userMessageCount, 1, 'only human prompts count')
assert.equal(facts.turns, 1)
assert.equal(facts.toolCallCount, 2)
assert.equal(facts.toolErrorCount, 1)
assert.deepEqual(Object.keys(facts.toolNameCounts).sort(), ['pwsh', 'write'])
assert.ok(facts.files.some((file) => file.includes('store.js')), 'file path extracted from arguments')
assert.equal(facts.language, 'zh')
assert.match(facts.lastPrompt, /存储层/)
assert.match(buildTranscript(facts, { workspace: '/workspace/memory', title: '记忆插件', maxChars: 8000, now }), /Human messages/)
const heuristic = heuristicDigest(facts, { title: '记忆插件存储层' })
assert.ok(heuristic.summary.length > 5)
assert.ok(heuristic.progress.length >= 1)

// --- store roundtrip ---
let store = emptyStore()
assert.equal(store.version, STORE_VERSION)
const wsKey = '/workspace/memory'
const ws = ensureWorkspace(store, wsKey, { title: 'memory' })
assert.equal(ws.title, 'memory')
const today = new Date()
const yesterday = new Date(today.getTime() - DAY)
ensureSession(store, wsKey, 's1', { startedAt: yesterday.getTime() - 3600000, lastActiveAt: yesterday.getTime(), title: '昨日会话' })
ensureSession(store, wsKey, 's2', { startedAt: now - 3600000, lastActiveAt: now - 1800000, title: '今日会话' })
const s1 = store.workspaces[wsKey].sessions.s1
Object.assign(s1, {
  summary: '完成了数据模型和存储层。',
  statusLine: '存储层已经可用，等待测试。',
  progress: ['实现 store.js'],
  nextSteps: ['补单元测试'],
  topics: ['记忆插件', '存储'],
  painPoints: ['PowerShell 输出被截断'],
  preferences: ['希望用中文回复'],
  files: ['lib/store.js'],
  userMessageCount: 3,
  turnCount: 2,
  tools: { write: 2, pwsh: 1 },
})
store.workspaces[wsKey].sessions.s2.summary = '修复了一个语法错误。'
store.workspaces[wsKey].sessions.s2.topics = ['记忆插件']
addNote(store, { text: '用户喜欢先设计数据模型，再写实现。', kind: 'preference', scope: 'workspace', workspace: wsKey, source: 'agent' })
addNote(store, { text: '用户是中文用户。', kind: 'fact', scope: 'global', source: 'user' })
rebuildAggregate(store)

const roundtrip = normalizeStore(JSON.parse(JSON.stringify(store)))
assert.equal(roundtrip.workspaces[wsKey].sessions.s1.summary, '完成了数据模型和存储层。')
assert.equal(roundtrip.notes.length, 1)
assert.equal(roundtrip.workspaces[wsKey].notes.length, 1)
const stats = storeStats(roundtrip)
assert.equal(stats.sessions, 2)
assert.equal(stats.workspaces, 1)
assert.equal(storeStats(roundtrip).notes, 2)
assert.equal(roundtrip.global.aggregate.sessions, 2)
assert.ok(roundtrip.global.aggregate.topics)

const profile = effectiveProfile(store)
assert.ok(profile.summary.length > 0, 'fallback profile is populated')
assert.equal(fallbackProfile(store).confidence > 0, true)

const digest = renderWorkspaceDigest(store, wsKey, now)
assert.match(digest, /memory/)
assert.match(digest, /Last 7 days/)
assert.match(digest, /存储层|昨日会话/)

const context = renderMemoryContext(store, { workspaceKey: wsKey, now, maxChars: 6000 })
assert.match(context, /Long-term memory/)
assert.match(context, /dsh-memory/)
assert.match(context, /Known difficulties/)
assert.ok(context.length <= 6000)

const recall = renderRecall(store, { query: '存储层', workspaceKey: wsKey, days: 30, now })
assert.match(recall, /存储层/)
const recallAll = renderRecall(store, { query: '不存在的内容xyz', days: 30, now })
assert.match(recallAll, /No memory matched/)
const recallNotes = renderRecall(store, { query: '中文用户', days: 30, now })
assert.match(recallNotes, /Saved notes/)

const profileText = renderProfile(store)
assert.match(profileText, /User profile/)
assert.match(profileText, /Preferences/)

const snapshot = buildUiSnapshot(store, { now, dataDir: '/tmp/memory', route: { provider: 'deepseek-official', model: 'deepseek-flash' } })
assert.equal(snapshot.version, 1)
assert.equal(snapshot.workspaces.length, 1)
assert.equal(snapshot.workspaces[0].week.count, 2)
assert.equal(snapshot.workspaces[0].recentSessions.length, 2)
assert.ok(snapshot.profile.summary.length > 0)
assert.ok(snapshot.aiBrief, 'AI brief is present')
assert.equal(snapshot.aiBrief.sessionCount, 2)
assert.ok(snapshot.aiBrief.focus.length > 0)
assert.ok(Array.isArray(snapshot.aiBrief.nextSteps))
assert.ok(Array.isArray(snapshot.aiBrief.blockers))
assert.ok(Array.isArray(snapshot.aiBrief.topics))
assert.ok(Array.isArray(snapshot.global.notes))
assert.equal(snapshot.route.provider, 'deepseek-official')
assert.doesNotThrow(() => JSON.stringify(snapshot))

// day grouping + windowing
assert.equal(groupByDay(Object.values(store.workspaces[wsKey].sessions)).size >= 1, true)
assert.equal(sessionsSince(Object.values(store.workspaces[wsKey].sessions), now - 7 * DAY).length, 2)

// pruning drops old sessions but keeps recent
ensureSession(store, wsKey, 'old', { startedAt: now - 400 * DAY, lastActiveAt: now - 400 * DAY, title: 'old' })
const pruned = pruneStore(store, { retentionDays: 120, maxSessionsPerWorkspace: 250, maxWorkspaces: 40 }, now)
assert.equal(pruned.removedSessions, 1)
assert.equal(store.workspaces[wsKey].sessions.old, undefined)
assert.equal(store.workspaces[wsKey].sessions.s1 !== undefined, true)

// messagesAsEvents fallback path
const pseudo = messagesAsEvents([
  { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'hi' }, { type: 'tool-call', name: 'read', arguments: '{"path":"a.txt"}' }] },
], { startedAt: now })
const pseudoFacts = collectSessionFacts(pseudo)
assert.equal(pseudoFacts.userMessageCount, 1)
assert.equal(pseudoFacts.toolNameCounts.read, 1)

console.log('all memory unit checks passed')
