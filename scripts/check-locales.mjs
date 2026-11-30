#!/usr/bin/env node
/**
 * Verify that the client locale dictionaries stay symmetric and cover every
 * key used by the page. Runs in CI without third-party dependencies.
 */
import fs from 'node:fs'

const clientUrl = new URL('../dsh-memory/client.js', import.meta.url)
const rootUrl = new URL('../dsh-memory/', import.meta.url)
const source = fs.readFileSync(clientUrl, 'utf8')
const used = new Set([...source.matchAll(/\bt\('([a-zA-Z0-9_.-]+)'/g)].map(match => match[1]))
const enStart = source.indexOf('const EN = {')
const zhStart = source.indexOf('const ZH = {')
const zhEnd = source.indexOf('function interpolate')
if (enStart < 0 || zhStart < 0 || zhEnd < 0) {
  console.error('locale dictionaries not found in client.js')
  process.exit(1)
}
const keysOf = (block) => new Set([...block.matchAll(/^\s{6}([a-zA-Z0-9_]+):/gm)].map(match => match[1]))
const en = keysOf(source.slice(enStart, zhStart))
const zh = keysOf(source.slice(zhStart, zhEnd))
const problems = []
for (const key of used) {
  if (!en.has(key)) problems.push(`used key missing from EN: ${key}`)
  if (!zh.has(key)) problems.push(`used key missing from ZH: ${key}`)
}
for (const key of en) if (!zh.has(key)) problems.push(`EN-only key: ${key}`)
for (const key of zh) if (!en.has(key)) problems.push(`ZH-only key: ${key}`)

// Display metadata must exist for both Plugin Manager locales.
for (const file of ['locale/en.json', 'locale/zh.json']) {
  const path = new URL(file, rootUrl)
  try {
    const meta = JSON.parse(fs.readFileSync(path, 'utf8')).meta
    if (typeof meta?.title !== 'string' || meta.title === '') problems.push(`${file}: missing meta.title`)
    if (typeof meta?.description !== 'string' || meta.description === '') problems.push(`${file}: missing meta.description`)
    if (typeof meta?.detail !== 'string' || meta.detail === '') problems.push(`${file}: missing meta.detail`)
  } catch (error) {
    problems.push(`${file}: ${error.message}`)
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`- ${problem}`)
  process.exit(1)
}
console.log(`locale check passed: ${used.size} used keys, ${en.size} EN keys, ${zh.size} ZH keys`)
