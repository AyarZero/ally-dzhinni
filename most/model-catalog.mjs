// Live model discovery from local CLI tools and read-only config files; no paid API calls.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  AGY_MODELS,
  antigravityCommand,
  antigravityEnv,
  parseAntigravityModelsOutput,
  setAntigravityCatalog
} from './antigravity-cli.mjs'
import { codexCommand } from './codex-cli.mjs'
import { DSH_MODELS, profileModel, setDshModels } from './dsh-model.mjs'
import { TOKENATOR_MODELS, readAggregatorConfig } from './tokenator.mjs'

const CODEX_FULL = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
const CODEX_NO_ULTRA = ['low', 'medium', 'high', 'xhigh', 'max']

const BASE_CLAUDE_MODELS = [
  ['claude-opus-5-5', 'Opus 5.5'],
  ['claude-sonnet-5-5', 'Sonnet 5.5'],
  ['claude-haiku-5-5', 'Haiku 5.5'],
  ['claude-fable-5-2', 'Fable 5.2']
].map(([value, label]) => ({ value, label }))

export const BASE_MODEL_OPTIONS = {
  codex: [
    ['gpt-6.1-sol', 'GPT-6.1-Sol'], ['gpt-6.1-terra', 'GPT-6.1 Terra'], ['gpt-6-astra', 'GPT-6-Astra'],
    ['gpt-6-sol', 'GPT-6-Sol'], ['gpt-6-luna', 'GPT-6-Luna', CODEX_NO_ULTRA],
    ['gpt-6-chat-thinking', 'GPT-6 Chat Thinking', CODEX_NO_ULTRA],
    ['gpt-5.6-sol', 'GPT-5.6-Sol'], ['gpt-5.6-terra', 'GPT-5.6 Terra'], ['gpt-5.6-luna', 'GPT-5.6-Luna', CODEX_NO_ULTRA],
    ['gpt-reserve', 'GPT-Reserve', CODEX_NO_ULTRA]
  ].map(([value, label, reasoning = CODEX_FULL]) => ({ value, label, reasoning })),
  claude: BASE_CLAUDE_MODELS.concat(TOKENATOR_MODELS),
  deepseek: [['deepseek-flash', 'DeepSeek Flash'], ['deepseek-v4-pro', 'DeepSeek V4 Pro']].map(([value, label]) => ({ value, label })),
  tokenator: TOKENATOR_MODELS,
  antigravity: AGY_MODELS
}

export const REASONING_OPTIONS = {
  codex: CODEX_FULL,
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  deepseek: [],
  tokenator: [],
  antigravity: ['low', 'medium', 'high', 'xhigh']
}

const liveCatalog = {}

function execFileText(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout) => {
      if (error) reject(error)
      else resolve(String(stdout || ''))
    })
  })
}

function cleanPublicModelRow(row) {
  const out = { value: row.value, label: row.label }
  if (Array.isArray(row.reasoning)) out.reasoning = [...row.reasoning]
  return out
}

export function parseCodexModelsOutput(raw = '') {
  try {
    const data = JSON.parse(String(raw || ''))
    const models = Array.isArray(data?.models) ? data.models : []
    const listed = models
      .filter(m => m && typeof m.slug === 'string' && m.slug.trim() && m.visibility !== 'hide')
      .sort((a, b) => (Number(a.priority) || 999) - (Number(b.priority) || 999))
      .map(m => ({
        value: m.slug.trim(),
        label: String(m.display_name || m.slug).trim(),
        reasoning: Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map(item => item?.effort).filter(Boolean)
          : [...CODEX_FULL]
      }))
    return listed.length ? listed : null
  } catch {
    return null
  }
}

function formatClaudeLabel(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)$/i.exec(id)
  if (!m) return id
  const name = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()
  return `${name} ${m[2]}.${m[3]}`
}

export function readCodexModelsFromCache(env = process.env, now = Date.now()) {
  const home = env.CODEX_HOME || join(env.USERPROFILE || homedir(), '.codex')
  try {
    const raw = readFileSync(join(home, 'models_cache.json'), 'utf8')
    const fetched = Date.parse(JSON.parse(raw).fetched_at)
    if (!Number.isFinite(fetched) || fetched > now + 60000 || now - fetched > 24 * 60 * 60 * 1000) return null
    return parseCodexModelsOutput(raw)
  } catch { return null }
}

export function readClaudeModelsFromSettings(env = process.env) {
  const file = join(env.USERPROFILE || homedir(), '.claude', 'settings.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const ids = new Set()
    const normalize = value => String(value || '').replace(/\[.*\]$/, '').trim()
    if (typeof parsed.model === 'string') {
      const id = normalize(parsed.model)
      if (/^claude-[a-z0-9-]+$/i.test(id)) ids.add(id)
    }
    if (parsed.modelSettings && typeof parsed.modelSettings === 'object') {
      for (const key of Object.keys(parsed.modelSettings)) {
        const id = normalize(key)
        if (/^claude-[a-z0-9-]+$/i.test(id)) ids.add(id)
      }
    }
    const merged = [...BASE_CLAUDE_MODELS]
    for (const id of ids) {
      if (!merged.some(row => row.value === id)) {
        merged.push({ value: id, label: formatClaudeLabel(id) })
      }
    }
    return merged.concat(TOKENATOR_MODELS)
  } catch {
    return null
  }
}

function formatDeepseekLabel(id) {
  if (id === 'deepseek-flash') return 'DeepSeek Flash'
  if (id === 'deepseek-v4-pro') return 'DeepSeek V4 Pro'
  return id.split('-').map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(' ')
}

export function readDeepseekModels(env = process.env) {
  const current = profileModel(env)
  const list = [...DSH_MODELS]
  if (current && !list.includes(current) && /^deepseek-[A-Za-z0-9._-]+$/.test(current)) {
    list.push(current)
  }
  return list.map(value => ({ value, label: formatDeepseekLabel(value) }))
}

export function readTokenatorModels(env = process.env) {
  const list = [...TOKENATOR_MODELS]
  try {
    const cfg = readAggregatorConfig({ env })
    const custom = String(cfg?.defaultModel || '').trim()
    if (custom) {
      const value = custom.startsWith('tokenator:') ? custom : 'tokenator:' + custom
      if (!list.some(row => row.value === value)) {
        list.unshift({ value, label: `Агрегатор · ${custom.replace(/^tokenator:/, '')}` })
      }
    }
  } catch {}
  return list
}

export function setLiveModelCatalog(partial = {}) {
  for (const executor of Object.keys(BASE_MODEL_OPTIONS)) {
    if (partial[executor] === null) {
      delete liveCatalog[executor]
      if (executor === 'antigravity') setAntigravityCatalog(AGY_MODELS)
      if (executor === 'deepseek') setDshModels(DSH_MODELS)
      continue
    }
    const rows = partial[executor]
    if (!Array.isArray(rows) || !rows.length) continue
    liveCatalog[executor] = rows
    if (executor === 'antigravity') setAntigravityCatalog(rows)
    if (executor === 'deepseek') setDshModels(rows.map(row => row.value))
  }
}

export function getModelOptions(executor, { includeInternal = false } = {}) {
  const source = liveCatalog[executor]?.length ? liveCatalog[executor] : (BASE_MODEL_OPTIONS[executor] || [])
  return includeInternal ? source : source.map(cleanPublicModelRow)
}

export function getReasoningOptions(executor) {
  const models = liveCatalog[executor]
  if (executor === 'codex' && Array.isArray(models) && models.length) {
    const levels = [...new Set(models.flatMap(m => Array.isArray(m.reasoning) ? m.reasoning : []))]
    if (levels.length) return levels
  }
  return REASONING_OPTIONS[executor] || []
}

export function loadCachedModelCatalog(storage) {
  if (!storage) return null
  const file = join(storage, 'model-catalog.json')
  if (!existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data && typeof data === 'object' && data.executors && typeof data.executors === 'object') {
      setLiveModelCatalog(data.executors)
      return data
    }
  } catch {}
  return null
}

export async function refreshModelCatalog({ env = process.env, storage = null, onUpdate = null, run = execFileText, isCurrent = () => true } = {}) {
  const prevSnapshot = JSON.stringify(liveCatalog)
  const next = {}

  const agyTask = (async () => {
    const exe = antigravityCommand(env)
    const childEnv = antigravityEnv(env)
    const out = await run(exe, ['models'], { env: childEnv, windowsHide: true, timeout: 15000, maxBuffer: 256000 })
    const parsed = parseAntigravityModelsOutput(out)
    if (parsed?.length) next.antigravity = parsed
  })()

  const codexTask = (async () => {
    let parsed = null
    try {
      const [command, prefix] = codexCommand(env)
      const out = await run(command, [...prefix, 'debug', 'models'], { env, windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 })
      parsed = parseCodexModelsOutput(out)
    } catch {}
    parsed ||= readCodexModelsFromCache(env)
    if (parsed?.length) next.codex = parsed
  })()

  const claudeModels = readClaudeModelsFromSettings(env)
  if (claudeModels?.length) next.claude = claudeModels

  const dshModels = readDeepseekModels(env)
  if (dshModels?.length) next.deepseek = dshModels

  const tokModels = readTokenatorModels(env)
  if (tokModels?.length) next.tokenator = tokModels

  await Promise.allSettled([agyTask, codexTask])
  if (!isCurrent()) return liveCatalog
  if (!Object.keys(next).length) return liveCatalog

  setLiveModelCatalog(next)
  const changed = JSON.stringify(liveCatalog) !== prevSnapshot
  if (storage && changed) {
    try {
      await mkdir(storage, { recursive: true })
      const file = join(storage, 'model-catalog.json')
      await writeFile(file + '.tmp', JSON.stringify({ updatedAt: Date.now(), executors: liveCatalog }, null, 2))
      await rename(file + '.tmp', file)
    } catch {}
  }
  if (changed && typeof onUpdate === 'function') {
    try { onUpdate(liveCatalog) } catch {}
  }
  return liveCatalog
}

// Metadata discovery only: never starts a model turn. One refresh at a time.
export function watchModelCatalog({ refresh, everyMs = 300000, timers = globalThis }) {
  let pending = null, closed = false
  const update = ({ afterPending = false } = {}) => {
    if (closed) return Promise.resolve()
    if (pending && afterPending) return pending.then(() => update())
    if (!pending) pending = Promise.resolve().then(refresh).catch(() => {}).finally(() => { pending = null })
    return pending
  }
  const timer = timers.setInterval(update, everyMs)
  timer.unref?.()
  void update()
  return { refresh: update, close: () => { closed = true; timers.clearInterval(timer) } }
}
