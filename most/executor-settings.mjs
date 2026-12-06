// Per-executor model and reasoning preferences. Stored locally; no model call.
import { TOKENATOR_RESERVE_DEFAULT } from './tokenator.mjs'
import { getAntigravityCatalog, splitAntigravityModel } from './antigravity-cli.mjs'
import { BASE_MODEL_OPTIONS, REASONING_OPTIONS, getModelOptions, getReasoningOptions, readCodexModelsFromCache } from './model-catalog.mjs'

export const EXECUTORS = ['codex', 'claude', 'deepseek', 'tokenator', 'antigravity']
const DEFAULT_MODEL = { tokenator: TOKENATOR_RESERVE_DEFAULT }
const RETIRED = ['opencode', 'qoder']
const CLAUDE_ALIAS = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' }
const unalias = (executor, model) => executor === 'claude' && CLAUDE_ALIAS[model] ? CLAUDE_ALIAS[model] : model
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,79}$/

export const MODEL_OPTIONS = BASE_MODEL_OPTIONS
export { REASONING_OPTIONS }

// Levels allowed for a concrete model; unknown or default model gets the network-wide list.
export function reasoningFor(executor, model) {
  const list = getModelOptions(executor, { includeInternal: true })
  const row = model ? list.find(item => item.value === model) : null
  if (row && Array.isArray(row.reasoning)) return row.reasoning
  return getReasoningOptions(executor)
}

export function defaultExecutorSettings() {
  return Object.fromEntries(EXECUTORS.map(executor => [executor,
    { model: DEFAULT_MODEL[executor] ?? null, reasoning: null }]))
}

function normalizeStoredPair(executor, entry) {
  const rawModel = unalias(executor, entry?.model) ?? DEFAULT_MODEL[executor] ?? null
  const rawReasoning = entry?.reasoning ?? null
  if (executor === 'antigravity' && rawModel) {
    return splitAntigravityModel(rawModel, rawReasoning, getAntigravityCatalog())
  }
  return { model: rawModel, reasoning: rawReasoning }
}

const clone = value => Object.fromEntries(EXECUTORS.map(executor => [executor, normalizeStoredPair(executor, value[executor])]))

export function normalizeExecutorSettings(value, previous = defaultExecutorSettings()) {
  if (value === undefined || value === null) return clone(previous)
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Повреждены настройки моделей')
  const next = clone(previous)
  for (const [executor, row] of Object.entries(value)) {
    if (RETIRED.includes(executor)) continue
    if (!EXECUTORS.includes(executor)) throw new Error('Неизвестная нейросеть в настройках: ' + executor)
    if (row === null) { next[executor] = { model: DEFAULT_MODEL[executor] ?? null, reasoning: null }; continue }
    if (typeof row !== 'object' || Array.isArray(row)) throw new Error('Повреждены настройки модели ' + executor)
    const model = row.model === undefined ? next[executor].model : row.model
    if (model !== null && typeof model !== 'string') throw new Error('Модель ' + executor + ': нужна строка')
    let text = unalias(executor, typeof model === 'string' ? model.trim() : null)
    let splitReasoning = null
    if (text && !MODEL.test(text)) throw new Error('Модель ' + executor + ': только имя без пробелов, до 80 символов')
    if (executor === 'deepseek' && text && !getModelOptions('deepseek').some(item => item.value === text))
      throw new Error('DeepSeek: неизвестная модель ' + text)
    if (executor === 'antigravity' && text) {
      const agyCatalog = getAntigravityCatalog()
      const known = agyCatalog.some(item => item.value === text || Object.values(item.variants || {}).includes(text))
      if (!known) throw new Error('Antigravity: неизвестная модель ' + text)
      const split = splitAntigravityModel(text, row.reasoning === undefined ? next[executor].reasoning : row.reasoning, agyCatalog)
      text = split.model
      splitReasoning = split.reasoning
    }
    const allowed = reasoningFor(executor, text)
    // An inherited level the new model lacks resets to default instead of rejecting the whole save.
    const inherited = next[executor].reasoning
    const reasoning = row.reasoning === undefined
      ? (executor === 'antigravity' ? splitReasoning : (allowed.includes(inherited) ? inherited : null))
      : row.reasoning
    if (reasoning !== null && reasoning !== '' && !allowed.includes(reasoning))
      throw new Error('Глубина ' + executor + (text ? ' для ' + text : '') + ': ' + (allowed.join(', ') || 'нет уровней'))
    if (executor === 'tokenator' && text && !text.startsWith('tokenator:')) throw new Error('Запасной: только модель агрегатора (OpenRouter) (tokenator:…)')
    next[executor] = { model: text || DEFAULT_MODEL[executor] || null, reasoning: reasoning || null }
  }
  return next
}

export function executorCatalog(settings, { codexEnv } = {}) {
  return EXECUTORS.map(id => {
    const { model, reasoning } = settings[id]
    let models = getModelOptions(id)
    // Native metadata can refresh between bridge polls. Verify the missing selection in the same account.
    if (id === 'codex' && codexEnv && model && !models.some(row => row.value === model)) {
      const profileModels = readCodexModelsFromCache(codexEnv)
      if (profileModels?.some(row => row.value === model)) models = profileModels
    }
    return { id, active: true, model, reasoning, models, reasoningOptions: getReasoningOptions(id) }
  })
}
