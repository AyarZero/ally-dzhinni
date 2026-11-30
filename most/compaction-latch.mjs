export const DEFAULT_MIN_REDUCTION_RATIO = 0.05
export const DEFAULT_REARM_GROWTH_TOKENS = 16000
export const DEFAULT_REARM_GROWTH_RATIO = 0.15
export const DEFAULT_COMPACT_DEADLINE_MS = 180000

const finiteOrNull = value => Number.isFinite(value) ? value : null

export function evaluateCompactionLatch({ latch, sessionId = null, currentTokens = null,
  policyCompactAt = null } = {}) {
  if (!latch || typeof latch !== 'object') return { blocked: false, cleared: false }
  if (sessionId && latch.sessionId && sessionId !== latch.sessionId)
    return { blocked: false, cleared: true, clearReason: 'session_changed' }
  if (policyCompactAt != null && latch.policyCompactAt != null &&
      Number(policyCompactAt) !== Number(latch.policyCompactAt))
    return { blocked: false, cleared: true, clearReason: 'policy_changed' }
  if (Number.isFinite(currentTokens) && currentTokens > 0 &&
      Number.isFinite(latch.tokensAtLatch) && latch.tokensAtLatch >= 0) {
    const requiredGrowth = Math.max(DEFAULT_REARM_GROWTH_TOKENS,
      Math.round(latch.tokensAtLatch * DEFAULT_REARM_GROWTH_RATIO))
    if (currentTokens >= latch.tokensAtLatch + requiredGrowth)
      return { blocked: false, cleared: true, clearReason: 'context_grew' }
  }
  return { blocked: true, reason: latch.reason || 'compaction_latched',
    kind: latch.kind || latch.reason || 'compaction_latched', since: latch.since || null,
    tokensAtLatch: latch.tokensAtLatch ?? null,
    summary: latch.summary || 'Повторное сжатие временно заблокировано до роста контекста или смены сессии.' }
}

export function recordCompactionOutcome({ sessionId = null, beforeTokens = null,
  afterTokens = null, noHistory = false, error = null, timedOut = false,
  policyCompactAt = null, minReductionRatio = DEFAULT_MIN_REDUCTION_RATIO,
  now = Date.now() } = {}) {
  const base = { sessionId, tokensAtLatch: finiteOrNull(beforeTokens),
    policyCompactAt: finiteOrNull(policyCompactAt), since: now }
  if (timedOut || error?.timedOut === true || error?.code === 'COMPACTION_TIMEOUT')
    return { effective: false, latch: { ...base,
      kind: 'compaction_timeout', reason: 'compaction_timeout',
      summary: 'Сжатие остановлено по тайм-ауту; повтор заблокирован до смены сессии или роста контекста.' } }
  if (error)
    return { effective: false, latch: { ...base,
      kind: 'compaction_failed', reason: 'compaction_failed',
      error: String(error?.message || error).slice(0, 180),
      summary: 'Предыдущее сжатие завершилось ошибкой; повтор заблокирован до смены сессии или роста контекста.' } }
  if (noHistory)
    return { effective: false, latch: { ...base,
      kind: 'no_compactable_history', reason: 'no_compactable_history',
      summary: 'История ещё слишком короткая для сжатия; повтор заблокирован до роста контекста.' } }
  if (Number.isFinite(beforeTokens) && beforeTokens > 0 &&
      Number.isFinite(afterTokens) && afterTokens >= 0) {
    const reduction = (beforeTokens - afterTokens) / beforeTokens
    if (reduction < minReductionRatio)
      return { effective: false, latch: { ...base,
        kind: 'no_size_reduction', reason: 'no_size_reduction', tokensAtLatch: afterTokens,
        reductionRatio: reduction,
        summary: 'Сжатие не уменьшило объём контекста; повтор заблокирован до дальнейшего роста.' } }
  }
  return { effective: true, latch: null }
}

export async function withCompactionDeadline(promiseFactory,
  { deadlineMs = DEFAULT_COMPACT_DEADLINE_MS, onTimeout = null } = {}) {
  const controller = new AbortController()
  const run = () => typeof promiseFactory === 'function'
    ? promiseFactory({ signal: controller.signal }) : promiseFactory
  if (!(Number.isFinite(deadlineMs) && deadlineMs > 0)) return run()
  let timer
  try {
    return await new Promise((resolve, reject) => {
      let settled = false
      timer = setTimeout(() => {
        if (settled) return
        settled = true
        controller.abort()
        try { onTimeout?.() } catch {}
        reject(Object.assign(new Error('Превышено время ожидания сжатия контекста'),
          { code: 'COMPACTION_TIMEOUT', timedOut: true }))
      }, deadlineMs)
      timer.unref?.()
      Promise.resolve().then(run).then(value => {
        if (settled) return
        settled = true
        resolve(value)
      }, error => {
        if (settled) return
        settled = true
        reject(error)
      })
    })
  } finally {
    clearTimeout(timer)
  }
}
