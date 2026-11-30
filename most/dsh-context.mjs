// Расчёт порога автосжатия, процента контекста, процента кэша и стоимости хода DeepSeek.
// Единый источник правды для сервера, окна компьютера (resurs.js) и телефона (UsageViews.java).

export const DEEPSEEK_DEFAULT_OUTPUT_RESERVE = 256000
export const DEEPSEEK_DEFAULT_HEADROOM = 65536
export const DEEPSEEK_DEFAULT_THRESHOLD_RATIO = 0.8

export const DEEPSEEK_MODELS = {
  'deepseek-flash': {
    windowTokens: 1048576,
    maxOutputTokens: 256000,
    headroomTokens: 65536,
    pricingCnyPer1M: { hit: 0.02, miss: 1.0, out: 4.0, peakMultiplier: 2 },
  },
  'deepseek-v4-pro': {
    windowTokens: 1048576,
    maxOutputTokens: 256000,
    headroomTokens: 65536,
    pricingCnyPer1M: { hit: 0.15, miss: 4.5, out: 13.5, peakMultiplier: 2 },
  },
}

const finitePositiveInt = value => Number.isSafeInteger(value) && value > 0
const finiteNonNegInt = value => Number.isSafeInteger(value) && value >= 0

export function deepseekModelSpec(model) {
  if (typeof model !== 'string' || !model.trim()) return null
  return DEEPSEEK_MODELS[model.trim().toLowerCase()] || null
}

// Пиковые часы DeepSeek (UTC+8, Пекин): Пн–Пт 09:00–12:00 и 14:00–18:00.
export function isDeepseekPeakBeijing(atMs = Date.now()) {
  if (!Number.isFinite(atMs)) return false
  const bj = new Date(atMs + 8 * 3600e3)
  const day = bj.getUTCDay()
  if (day < 1 || day > 5) return false
  const hour = bj.getUTCHours()
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

export function deepseekCompactThreshold({
  windowTokens,
  maxOutputTokens = DEEPSEEK_DEFAULT_OUTPUT_RESERVE,
  headroomTokens = DEEPSEEK_DEFAULT_HEADROOM,
  thresholdRatio = DEEPSEEK_DEFAULT_THRESHOLD_RATIO,
} = {}) {
  if (!finitePositiveInt(windowTokens) || !finiteNonNegInt(maxOutputTokens) || !finiteNonNegInt(headroomTokens)) return null
  if (typeof thresholdRatio !== 'number' || !Number.isFinite(thresholdRatio) || thresholdRatio <= 0 || thresholdRatio > 1) return null
  const threshold = Math.floor(Math.min(windowTokens * thresholdRatio, windowTokens - maxOutputTokens - headroomTokens))
  return threshold > 0 ? threshold : null
}

export function deepseekTurnCostCny({ model, input_tokens, cache_read_input_tokens, output_tokens, at } = {}) {
  const spec = deepseekModelSpec(model)
  if (!spec) return null
  if (!finiteNonNegInt(input_tokens) || !finiteNonNegInt(cache_read_input_tokens) || !finiteNonNegInt(output_tokens)) return null
  const { hit, miss, out, peakMultiplier } = spec.pricingCnyPer1M
  const base = (cache_read_input_tokens * hit + input_tokens * miss + output_tokens * out) / 1e6
  const multiplier = isDeepseekPeakBeijing(Number.isFinite(at) ? at : Date.now()) ? peakMultiplier : 1
  return base * multiplier
}

export function deepseekCachePercent(lastRequest) {
  if (!lastRequest || typeof lastRequest !== 'object') return null
  const miss = lastRequest.input_tokens
  const hit = lastRequest.cache_read_input_tokens
  if (!finiteNonNegInt(miss) || !finiteNonNegInt(hit)) return null
  const total = miss + hit
  if (total <= 0) return null
  if (miss === 0) return 100
  return Math.min(99, Math.round((hit * 100) / total))
}

export function enrichDeepseekUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const spec = deepseekModelSpec(usage.model)
  const windowTokens = finitePositiveInt(usage.window_tokens) ? usage.window_tokens : (spec?.windowTokens ?? null)
  const thresholdTokens = finitePositiveInt(usage.compact_threshold_tokens)
    ? usage.compact_threshold_tokens
    : deepseekCompactThreshold({
        windowTokens,
        maxOutputTokens: spec?.maxOutputTokens ?? DEEPSEEK_DEFAULT_OUTPUT_RESERVE,
        headroomTokens: spec?.headroomTokens ?? DEEPSEEK_DEFAULT_HEADROOM,
      })
  const contextTokens = finitePositiveInt(usage.context_tokens) ? usage.context_tokens : null
  const percent = contextTokens && thresholdTokens
    ? Math.max(0, Math.min(100, (contextTokens / thresholdTokens) * 100))
    : null
  const cachePercent = contextTokens ? deepseekCachePercent(usage.last_request) : null
  const steps = finitePositiveInt(usage.steps) ? usage.steps : (usage.steps === 0 ? 0 : null)
  const turnCostCny = steps && steps > 0
    ? deepseekTurnCostCny({
        model: usage.model,
        input_tokens: usage.input_tokens,
        cache_read_input_tokens: usage.cache_read_input_tokens,
        output_tokens: usage.output_tokens,
        at: usage.at,
      })
    : null

  return {
    ...usage,
    context_tokens: contextTokens,
    window_tokens: windowTokens,
    compact_threshold_tokens: thresholdTokens,
    percent,
    cache_percent: cachePercent,
    turn_cost_cny: turnCostCny,
    steps,
    in_progress: usage.in_progress === true,
    compacted_at: Number.isFinite(usage.compacted_at) && usage.compacted_at > 0 ? usage.compacted_at : null,
    compacted_from_tokens: finitePositiveInt(usage.compacted_from_tokens) ? usage.compacted_from_tokens : null,
  }
}
