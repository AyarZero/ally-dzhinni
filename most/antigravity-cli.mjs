// Antigravity CLI: persistent subscription process, no API keys or automatic retries.
import { spawn, execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { antigravityLive } from './antigravity-live.mjs'
import { createTranscriptWatcher } from './antigravity-transcript.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'

const HERE = dirname(fileURLToPath(import.meta.url))
export const AGY_DEFAULT_MODEL = 'gemini-4-argon'
export const AGY_DEFAULT_REASONING = 'medium'
export const AGY_CONTEXT_LIMIT = 500000
const AGY_LEVEL_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
const AGY_LEVEL_SUFFIX_RE = /-(low|medium|high|xhigh|max)$/
const AGY_LABEL_SUFFIX_RE = /\s*\((Low|Medium|High|XHigh|Max)\)\s*$/i
const AGY_LEGACY_ALIASES = {
  'gemini-pro-orchestrator-g1-pro': 'gemini-pro-orchestrator-argon'
}
const AGY_BASE_ENTRIES = [
  ['gemini-4-neon-low', 'Gemini 4 Neon (Low)'],
  ['gemini-4-neon-medium', 'Gemini 4 Neon (Medium)'],
  ['gemini-4-neon-high', 'Gemini 4 Neon (High)'],
  ['gemini-4-neon-xhigh', 'Gemini 4 Neon (XHigh)'],
  ['gemini-4-carbon-low', 'Gemini 4 Carbon (Low)'],
  ['gemini-4-carbon-medium', 'Gemini 4 Carbon (Medium)'],
  ['gemini-4-carbon-high', 'Gemini 4 Carbon (High)'],
  ['gemini-4-argon-low', 'Gemini 4 Argon (Low)'],
  ['gemini-4-argon-medium', 'Gemini 4 Argon (Medium)'],
  ['gemini-4-argon-high', 'Gemini 4 Argon (High)'],
  ['gemini-4-hydrogen-low', 'Gemini 4 Hydrogen (Low)'],
  ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen (Medium)'],
  ['gemini-4-hydrogen-high', 'Gemini 4 Hydrogen (High)'],
  ['gemini-4-hydrogen-xhigh', 'Gemini 4 Hydrogen (XHigh)'],
  ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'],
  ['gemini-pro-orchestrator', 'Orchestrator (Carbon)'],
  ['gemini-pro-orchestrator-argon', 'Orchestrator (Argon)'],
  ['gemini-3.8-flash-low', 'Gemini 3.8 Flash (Low)'],
  ['gemini-3.8-flash-medium', 'Gemini 3.8 Flash (Medium)'],
  ['gemini-3.8-flash-high', 'Gemini 3.8 Flash (High)'],
  ['claude-opus-5-5-low', 'Claude Opus 5.5 (Low)'],
  ['claude-opus-5-5-medium', 'Claude Opus 5.5 (Medium)'],
  ['claude-opus-5-5-high', 'Claude Opus 5.5 (High)'],
  ['claude-sonnet-5-5-low', 'Claude Sonnet 5.5 (Low)'],
  ['claude-sonnet-5-5-medium', 'Claude Sonnet 5.5 (Medium)'],
  ['claude-sonnet-5-5-high', 'Claude Sonnet 5.5 (High)'],
  ['gpt-oss-120b-medium', 'GPT-OSS 120B (Medium)']
]

function formatAgyFamilyLabel(rawLabel) {
  const clean = String(rawLabel || '').replace(AGY_LABEL_SUFFIX_RE, '').trim()
  const orch = /^Orchestrator \((.+)\)$/.exec(clean)
  return orch ? `Orchestrator · ${orch[1]}` : clean
}

export function buildAntigravityCatalog(entries) {
  const groups = new Map()
  for (const [rawId, rawLabel] of entries || []) {
    const id = String(rawId || '').trim()
    if (!id) continue
    const suffix = AGY_LEVEL_SUFFIX_RE.exec(id)
    const familyId = suffix ? id.slice(0, -suffix[0].length) : id
    const level = suffix ? suffix[1] : null
    if (!groups.has(familyId)) {
      groups.set(familyId, {
        familyId,
        label: formatAgyFamilyLabel(rawLabel || familyId),
        items: []
      })
    }
    groups.get(familyId).items.push({ id, label: String(rawLabel || id).trim(), level })
  }
  const result = []
  for (const group of groups.values()) {
    const leveled = group.items.filter(item => item.level)
    if (group.items.length === 1 && (!leveled.length || group.items[0].level)) {
      const only = group.items[0]
      result.push({
        value: only.id,
        label: formatAgyFamilyLabel(only.label),
        reasoning: [],
        variants: { '': only.id }
      })
      continue
    }
    const levels = [...new Set(leveled.map(item => item.level))]
      .sort((a, b) => AGY_LEVEL_ORDER.indexOf(a) - AGY_LEVEL_ORDER.indexOf(b))
    const variants = {}
    for (const item of group.items) variants[item.level || ''] = item.id
    result.push({
      value: group.familyId,
      label: group.label,
      reasoning: levels,
      variants
    })
  }
  return result
}

export function parseAntigravityModelsOutput(raw = '') {
  const entries = []
  const seen = new Set()
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || !trimmed.includes('\t')) continue
    const [id, ...rest] = trimmed.split('\t')
    const modelId = id.trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(modelId) || seen.has(modelId)) continue
    seen.add(modelId)
    entries.push([modelId, rest.join(' ').trim() || modelId])
  }
  return entries.length ? buildAntigravityCatalog(entries) : null
}

export const AGY_MODELS = buildAntigravityCatalog(AGY_BASE_ENTRIES)
let activeAgyCatalog = AGY_MODELS
export function setAntigravityCatalog(list) {
  if (Array.isArray(list) && list.length) activeAgyCatalog = list
}
export function getAntigravityCatalog() {
  return activeAgyCatalog
}

function findAgyEntry(model, catalog = activeAgyCatalog) {
  const normalized = AGY_LEGACY_ALIASES[model] || model
  if (!normalized) return null
  return catalog.find(row => row.value === normalized || Object.values(row.variants || {}).includes(normalized)) || null
}

export function splitAntigravityModel(model, reasoning = null, catalog = activeAgyCatalog) {
  if (!model) return { model: null, reasoning: reasoning || null }
  const normalized = AGY_LEGACY_ALIASES[model] || model
  const row = findAgyEntry(normalized, catalog)
  if (!row) return { model: normalized, reasoning: reasoning || null }
  const levels = row.reasoning || []
  if (!levels.length) return { model: row.value, reasoning: null }
  if (row.value === normalized) {
    return { model: row.value, reasoning: reasoning && levels.includes(reasoning) ? reasoning : null }
  }
  const variant = Object.entries(row.variants || {}).find(([, id]) => id === normalized)
  const inferredLevel = variant?.[0] || null
  const chosenReasoning = reasoning && levels.includes(reasoning) ? reasoning : (inferredLevel && levels.includes(inferredLevel) ? inferredLevel : null)
  return { model: row.value, reasoning: chosenReasoning }
}

export function resolveAntigravityModel(model = AGY_DEFAULT_MODEL, reasoning = null, catalog = activeAgyCatalog) {
  const requested = AGY_LEGACY_ALIASES[model || AGY_DEFAULT_MODEL] || model || AGY_DEFAULT_MODEL
  const row = findAgyEntry(requested, catalog)
  if (!row) return requested
  const levels = row.reasoning || []
  if (!levels.length) return row.variants?.[''] || row.value
  if (Object.values(row.variants || {}).includes(requested) && !reasoning) return requested
  const level = reasoning && levels.includes(reasoning)
    ? reasoning
    : levels.includes(AGY_DEFAULT_REASONING) ? AGY_DEFAULT_REASONING : levels[0]
  return row.variants?.[level] || `${row.value}-${level}`
}

export function antigravityWindowTokens(model) {
  const id = typeof model === 'string' ? model : model?.id
  return id === 'gpt-oss-120b-medium' || id === 'gpt-oss-120b' ? 128000 : 1000000
}

function readVarint(buf, offset, end = buf.length) {
  let result = 0n, shift = 0n, i = offset
  while (i < end && shift <= 63n) {
    const byte = buf[i++]
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value: result, next: i }
    shift += 7n
  }
  return null
}

function skipProtoField(buf, offset, end, wireType) {
  if (wireType === 0) return readVarint(buf, offset, end)?.next ?? null
  if (wireType === 1) return offset + 8 <= end ? offset + 8 : null
  if (wireType === 2) {
    const len = readVarint(buf, offset, end)
    if (!len || len.value > BigInt(end - len.next)) return null
    return len.next + Number(len.value)
  }
  if (wireType === 5) return offset + 4 <= end ? offset + 4 : null
  return null
}

export function parseAntigravityGenMetadata(buf) {
  if (!buf || !ArrayBuffer.isView(buf) || buf.byteLength === 0) return null
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  let i = 0
  while (i < bytes.length) {
    const tag = readVarint(bytes, i, bytes.length)
    if (!tag) return null
    const fieldNumber = Number(tag.value >> 3n), wireType = Number(tag.value & 7n)
    if (fieldNumber <= 0) return null
    if (fieldNumber === 1 && wireType === 2) {
      const len = readVarint(bytes, tag.next, bytes.length)
      if (!len || len.value > BigInt(bytes.length - len.next)) return null
      const f1Start = len.next, f1End = f1Start + Number(len.value)
      let j = f1Start
      while (j < f1End) {
        const subTag = readVarint(bytes, j, f1End)
        if (!subTag) break
        const subField = Number(subTag.value >> 3n), subWire = Number(subTag.value & 7n)
        if (subField <= 0) break
        if (subField === 4 && subWire === 2) {
          const uLen = readVarint(bytes, subTag.next, f1End)
          if (!uLen || uLen.value > BigInt(f1End - uLen.next)) break
          const uStart = uLen.next, uEnd = uStart + Number(uLen.value)
          let k = uStart, inputTokens = 0, cacheReadTokens = 0
          while (k < uEnd) {
            const uTag = readVarint(bytes, k, uEnd)
            if (!uTag) break
            const uField = Number(uTag.value >> 3n), uWire = Number(uTag.value & 7n)
            if (uField <= 0) break
            if (uWire === 0 && (uField === 2 || uField === 5)) {
              const val = readVarint(bytes, uTag.next, uEnd)
              if (!val) break
              const num = Number(val.value)
              if (Number.isSafeInteger(num) && num >= 0) {
                if (uField === 2) inputTokens = num
                else cacheReadTokens = num
              }
              k = val.next
            } else {
              const next = skipProtoField(bytes, uTag.next, uEnd, uWire)
              if (next == null) break
              k = next
            }
          }
          const contextTokens = inputTokens + cacheReadTokens
          if (Number.isSafeInteger(contextTokens) && contextTokens > 0) {
            return { inputTokens, cacheReadTokens, contextTokens }
          }
          j = uEnd
        } else {
          const next = skipProtoField(bytes, subTag.next, f1End, subWire)
          if (next == null) break
          j = next
        }
      }
      i = f1End
    } else {
      const next = skipProtoField(bytes, tag.next, bytes.length, wireType)
      if (next == null) return null
      i = next
    }
  }
  return null
}

export function antigravitySessionSaved(sessionId, { env = process.env, dataDir = null } = {}) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{4,128}$/.test(sessionId)) return false
  const baseDir = dataDir || env.AGY_DATA_DIR || join(env.USERPROFILE || homedir(), '.gemini', 'antigravity-cli')
  return existsSync(join(baseDir, 'conversations', sessionId + '.db'))
}

export function readAntigravitySessionContext(sessionId, { env = process.env, dataDir = null, model = AGY_DEFAULT_MODEL } = {}) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{4,128}$/.test(sessionId)) return null
  const baseDir = dataDir || env.AGY_DATA_DIR || join(env.USERPROFILE || homedir(), '.gemini', 'antigravity-cli')
  const dbPath = join(baseDir, 'conversations', sessionId + '.db')
  if (!existsSync(dbPath)) return null
  let db = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx DESC LIMIT 32').all()
    for (const row of rows) {
      if (!row?.data) continue
      const parsed = parseAntigravityGenMetadata(row.data)
      if (!parsed || parsed.contextTokens <= 0 || parsed.contextTokens > antigravityWindowTokens(model)) continue
      return { ...parsed, genIndex: Number(row.idx) }
    }
    return null
  } catch {
    return null
  } finally {
    try { db?.close() } catch {}
  }
}

// По образцу .claude/settings.json: ведущему ходу разрешены все рабочие инструменты без остановок
// в print-режиме, а разрушительные команды заблокированы. Слот permissions позволяет передавать
// дополнительные правила allow/deny/ask напрямую из кода и настроек интерфейса AllY.
export const AGY_READ_ONLY_PERMISSIONS = {
  allow: ['read_file(*)'],
  deny: ['write_file(*)','command(*)','mcp(*)','read_url(*)','execute_url(*)']
}
export const AGY_FULL_PERMISSIONS = {
  allow: ['command(*)','read_file(*)','write_file(*)','mcp(*)','read_url(*)','execute_url(*)'],
  deny: [
    'command(format *)','command(mkfs*)','command(dd *)',
    'command(shutdown *)','command(reboot*)',
    'command(reg delete*)','command(reg add*)',
    'command(git push --force*)','command(git push -f*)',
    'command(git reset --hard*)','command(git clean*)','command(git checkout -- *)'
  ]
}
export function antigravityPermissions({ readOnly = false, permissions = null, env = process.env } = {}) {
  let stored = null
  const file = join(env.DZHINNI_ENGINE_DATA || join(HERE,'.ally-data'),'antigravity-permissions.json')
  if (existsSync(file)) { try { stored = JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/, '')) } catch {} }
  const custom = permissions || stored
  if (readOnly) {
    const extraAllow = Array.isArray(custom?.allow) ? custom.allow.filter(r => String(r).startsWith('read_file(')) : []
    return { allow: [...new Set([...AGY_READ_ONLY_PERMISSIONS.allow, ...extraAllow])], deny: [...AGY_READ_ONLY_PERMISSIONS.deny] }
  }
  const allow = [...new Set([...AGY_FULL_PERMISSIONS.allow, ...(Array.isArray(custom?.allow) ? custom.allow : [])])]
  const deny = [...new Set([...AGY_FULL_PERMISSIONS.deny, ...(Array.isArray(custom?.deny) ? custom.deny : [])])]
  const ask = Array.isArray(custom?.ask) && custom.ask.length ? [...new Set(custom.ask)] : undefined
  return ask ? { allow, deny, ask } : { allow, deny }
}

export function antigravityCommand(env = process.env) {
  const candidates = [env.DZHINNI_AGY_CLI,
    join(env.LOCALAPPDATA || join(env.USERPROFILE || homedir(), 'AppData','Local'), 'agy','bin','agy.exe'),
    ...(env.PATH || env.Path || '').split(delimiter).filter(Boolean).map(folder => join(folder, process.platform === 'win32' ? 'agy.exe' : 'agy'))]
  const exe = candidates.find(value => value && existsSync(value))
  if (!exe) throw new Error('Antigravity CLI не найдена: настрой DZHINNI_AGY_CLI')
  return exe
}

export function antigravityNetwork(env = process.env) {
  let proxy = env.DZHINNI_AGY_PROXY, required = env.DZHINNI_AGY_PROXY_REQUIRED === '1'
  if (proxy === undefined) {
    const file = join(env.DZHINNI_ENGINE_DATA || join(HERE,'.ally-data'),'antigravity-network.json')
    if (existsSync(file)) {
      const config = JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/, ''))
      proxy = config.proxy; required ||= config.required === true
    }
  }
  return { proxy: proxy || '', required: Boolean(required) }
}

export function antigravityEnv(env = process.env) {
  const out = { ...env, DZHINNI_TURN: '1', ALLY_BRIDGE_HOOKS: '1', PYTHONUTF8: '1' }
  // On Windows the CLI updater starts a console of its own, outside our hidden launch.
  if (process.platform === 'win32') out.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
  for (const key of ['OPENAI_API_KEY','CODEX_API_KEY','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','GEMINI_API_KEY','GOOGLE_API_KEY']) delete out[key]
  const { proxy, required } = antigravityNetwork(env)
  if (required && !proxy) throw new Error('Antigravity: обязательный прокси не настроен; прямой выход запрещён')
  if (proxy) {
    const parsed = new URL(proxy)
    if (!['http:','https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Antigravity: нужен HTTP-прокси без пароля в адресе')
    out.HTTPS_PROXY = out.HTTP_PROXY = parsed.href
    out.NO_PROXY = 'localhost,127.0.0.1,::1'
    delete out.ALL_PROXY; delete out.all_proxy; delete out.http_proxy; delete out.https_proxy
  }
  return out
}

export function antigravityArgs({ thread = null, model = AGY_DEFAULT_MODEL, reasoning, readOnly = false, permissions = null, env = process.env, catalog = activeAgyCatalog } = {}) {
  const requested = model || AGY_DEFAULT_MODEL
  if (!findAgyEntry(requested, catalog)) throw new Error('Antigravity: неизвестная модель ' + model)
  const cliModel = resolveAntigravityModel(requested, reasoning, catalog)
  const resolvedPermissions = antigravityPermissions({ readOnly, permissions, env })
  const hasLevelSuffix = AGY_LEVEL_SUFFIX_RE.test(cliModel)
  return ['--input-format','stream-json','--output-format','stream-json','--mode','accept-edits',
    '--settings',JSON.stringify({ permissions: resolvedPermissions }), '--model', cliModel,
    ...(!hasLevelSuffix && reasoning ? ['--effort',reasoning] : []), ...(thread ? ['--conversation',thread] : [])]
}

// Квоты и auth не выводятся из произвольного текста модели.
export function antigravityFailure({ status, error_code, short_error = '' } = {}, now = Date.now()) {
  if (status === 'UNAUTHENTICATED' || error_code === 401) return { kind: 'authentication', status: 401 }
  if (status === 'RESOURCE_EXHAUSTED' || error_code === 429) {
    if (!/\bIndividual quota reached\b/i.test(short_error)) return { kind: 'rate_limited', status: 429 }
    const duration = /\bResets in\s+(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s\b)?/i.exec(short_error)
    const seconds = duration ? [86400, 3600, 60, 1].reduce((sum, unit, index) => sum + Number(duration[index + 1] || 0) * unit, 0) : 0
    const at = now + seconds * 1000
    return { kind: 'quota_exhausted', status: 429, resetAt: seconds > 0 && Number.isSafeInteger(at) && at <= 8.64e15 ? at : null }
  }
  return { kind: 'transport_unknown' }
}

function withAttachments(prompt, images) {
  if (!images?.length) return prompt
  return prompt + '\n\n[Вложения владельца — открой каждое инструментом read_file]\n' + images.map(path => '- ' + path).join('\n')
}

function liveSpec({ cwd, thread = null, env = process.env, ...settings }) {
  const command = antigravityCommand(env), childEnv = antigravityEnv(env)
  const args = antigravityArgs({ ...settings, thread, env })
  const fresh = antigravityArgs({ ...settings, env })
  const key = createHash('sha256').update(JSON.stringify([command, cwd, childEnv, fresh])).digest('hex')
  return { command, args, cwd, env: childEnv, key, thread }
}

export function warmAntigravity(options) { return antigravityLive.warm(liveSpec(options)) }
export function closeAntigravity() { antigravityLive.closeAll() }

export async function antigravityTurn({ prompt, cwd, thread = null, images = [], readOnly = false, model, reasoning, permissions = null,
  onEvent = () => {}, onChild = () => {}, timeout = null, env = process.env, start = spawn, live = true,
  pool = live !== false && start === spawn ? antigravityLive : null,
  dataDir = null, transcriptPollMs = null, transcriptIdleMs = null }) {
  if (!Array.isArray(images) || images.length > 20 || images.some(path => typeof path !== 'string' || !existsSync(path))) {
    return Promise.reject(new Error('Antigravity: вложение не найдено или неверен список изображений'))
  }
  const fullPrompt = withAttachments(prompt, images)
  const acquired = pool ? await pool.acquire(liveSpec({ cwd, thread, env, model, reasoning, readOnly, permissions })) : null
  return new Promise((resolve, reject) => {
    let child, result = null, terminalError = null, stderr = '', timer, closeGuard = null, drainTimer = null, settled = false
    let sent = 1, results = 0, promptWritten = false, stdinClosing = false, lastEnrichedUsage = {}
    const steerDrainMs = Number(env.DZHINNI_AGY_STEER_DRAIN_MS ?? process.env.DZHINNI_AGY_STEER_DRAIN_MS) || 3500
    let conversationId = thread || null, lastContextPollAt = 0, lastMeasuredContext = null
    const steps = new Map(), tools = new Map(), completedSteps = new Set(), transcriptTexts = new Set(), responses = []
    const transcriptTools = new Set()
    const actualModel = { providerID: 'antigravity', id: resolveAntigravityModel(model || AGY_DEFAULT_MODEL, reasoning) }
    const emit = value => { try { onEvent(value) } catch {} }
    let lastStdoutAt = Date.now()
    const pollMs = transcriptPollMs ?? Number(env.DZHINNI_AGY_TRANSCRIPT_POLL_MS ?? 1000)
    const idleMs = transcriptIdleMs ?? Number(env.DZHINNI_AGY_TRANSCRIPT_IDLE_MS ?? 1200)
    const transcriptWatcher = pollMs > 0 && (dataDir != null || start === spawn)
      ? createTranscriptWatcher({
          sessionId: acquired?.entry.session || conversationId,
          env,
          dataDir,
          pollMs,
          idleMs,
          isIdle: () => Date.now() - lastStdoutAt >= idleMs,
          onToolCall({ stepIndex, toolIndex, name, input }) {
            if (settled) return
            const key = `${stepIndex}:${toolIndex}`
            if (transcriptTools.has(key)) return
            transcriptTools.add(key)
            emit({ type: 'item.started', item: { id: 'agy-tr-' + stepIndex + '-' + toolIndex, type: 'tool_call', name, input } })
          },
          onReply({ stepIndex, text }) {
            const id = 'agy-' + stepIndex
            if (settled || completedSteps.has(id)) return
            completedSteps.add(id)
            transcriptTexts.add(text)
            const itemId = results > 0 ? `agy-${results}-${stepIndex}` : id
            emit({ type: 'item.completed', item: { id: itemId, type: 'agent_message', text, phase: 'commentary' } })
          }
        })
      : null
    const pollSessionContext = (force = false) => {
      if (!conversationId) return null
      const now = Date.now()
      if (!force && now - lastContextPollAt < 3000) return null
      lastContextPollAt = now
      const measured = readAntigravitySessionContext(conversationId, { env, model: actualModel.id })
      if (measured?.contextTokens > 0 && measured.contextTokens !== lastMeasuredContext) {
        lastMeasuredContext = measured.contextTokens
        emit({ type: 'antigravity.context', contextTokens: measured.contextTokens, sessionId: conversationId, actualModel })
      }
      return measured?.contextTokens || null
    }
    const fail = (message, detail = {}) => Object.assign(new Error(message), { antigravity: { ...detail, failure: antigravityFailure(detail) } })
    const stderrFailure = () => {
      for (const line of String(acquired?.entry.stderr || stderr).split('\n')) if (line.startsWith('AGY_ERROR: ')) {
        try { terminalError = JSON.parse(line.slice(11)) } catch {}
      }
      return terminalError
    }
    const finish = (error, text) => {
      if (settled) return
      settled = true; clearTimeout(timer); clearTimeout(closeGuard); clearTimeout(drainTimer); drainTimer = null
      transcriptWatcher?.stop()
      if (error && child) {
        const rejectAfterClose = () => {
          clearTimeout(closeGuard)
          const detail = stderrFailure()
          if (detail) error.antigravity = { ...detail, failure: antigravityFailure(detail) }
          reject(error)
        }
        if (child.exitCode != null || child.signalCode != null) { if (acquired) pool.drop(acquired.entry); rejectAfterClose(); return }
        child.once('close', rejectAfterClose)
        closeGuard = setTimeout(() => {
          child.removeListener('close', rejectAfterClose)
          error.stopUnconfirmed = true
          error.message += '; остановка процесса не подтверждена'
          rejectAfterClose()
        }, 15000)
        closeGuard.unref?.()
        if (acquired) pool.drop(acquired.entry)
        else try { child.kill() } catch {}
        return
      }
      if (acquired) pool.release(acquired.entry, conversationId)
      if (error) reject(error)
      else resolve(text)
    }
    try {
      child = acquired?.entry.child || start(antigravityCommand(env), antigravityArgs({ thread, model, reasoning, readOnly, permissions, env }), {
        cwd, env: antigravityEnv(env), windowsHide: true, shell: false, stdio: ['pipe','pipe','pipe'] })
      Object.defineProperty(child, 'canSteer', {
        configurable: true,
        get: () => promptWritten && !settled && !stdinClosing && !drainTimer && child.exitCode === null && child.signalCode === null
      })
      child.steer = async ({ content, images: attachments = [], id } = {}) => {
        if (!child.canSteer) return { accepted: false }
        if (!Array.isArray(attachments) || attachments.length > 20 || attachments.some(p => typeof p !== 'string' || !existsSync(p))) {
          return { accepted: false }
        }
        const steeredPrompt = '[Новое сообщение пользователя во время хода]\n\n' + withAttachments(String(content || ''), attachments)
        sent++
        child.stdin.write(JSON.stringify({ event: 'user', message: { content: steeredPrompt } }) + '\n', 'utf8')
        emit({ type: 'antigravity.steered', id })
        return { accepted: true }
      }
      onChild(child)
    } catch (error) { finish(error); return }
    const line = line => {
      if (settled) return
      lastStdoutAt = Date.now()
      let raw
      try { raw = JSON.parse(line.replace(/^\uFEFF/,'')) } catch { return }
      if (raw.event === 'init') {
        if (raw.conversation_id) {
          conversationId = raw.conversation_id
          transcriptWatcher?.setSession(raw.conversation_id)
          emit({ type: 'thread.started', thread_id: raw.conversation_id, actualModel })
        }
        if (!acquired) emit({ type: 'local.latency', stage: 'process_acquired', reused: false })
      }
      if (raw.event === 'step_update') {
        if (drainTimer) { clearTimeout(drainTimer); drainTimer = null }
        const step = raw.step_update || {}, id = 'agy-' + step.step_index
        if (step.step_type === 'user_input' && ['ACTIVE', 'DONE'].includes(step.state)) emit({ type: 'local.input_ready' })
        if (step.step_type === 'agent_response') {
          if (!completedSteps.has(id)) {
            if (typeof step.text_delta === 'string') {
              steps.set(id, (steps.get(id) || '') + step.text_delta)
              emit({ type: 'antigravity.draft', text: steps.get(id) })
            } else if (!steps.get(id) && typeof step.text === 'string' && step.text) {
              steps.set(id, step.text)
              emit({ type: 'antigravity.draft', text: steps.get(id) })
            }
            if (step.state === 'DONE' && steps.get(id)) {
              completedSteps.add(id)
              transcriptWatcher?.markSeen(step.step_index)
              const stepText = steps.get(id).trim()
              if (stepText && !transcriptTexts.has(stepText)) {
                const itemId = results > 0 ? `agy-${results}-${step.step_index}` : id
                emit({ type: 'item.completed', item: { id: itemId, type: 'agent_message', text: steps.get(id), phase: 'commentary' } })
              }
            }
          }
        }
        if (step.step_type === 'tool') {
          transcriptWatcher?.markToolSeen?.(step.step_index)
          const toolName = step.tool_name || step.tool_info?.name || ''
          const toolInput = step.tool_info?.parameters || step.tool_info?.arguments || step.parameters || {}
          const sig = toolName + ':' + JSON.stringify(toolInput)
          if (toolName && tools.get(id) !== sig) { tools.set(id, sig); emit({ type: 'item.started', item: { id, type: 'tool_call', name: toolName, input: toolInput } }) }
          if (step.state === 'DONE' || step.state === 'ERROR') {
            const rawErr = step.tool_info?.error
            const errMsg = typeof rawErr === 'string' ? rawErr : rawErr?.message || (step.state === 'ERROR' ? 'tool error' : undefined)
            emit({ type: 'item.completed', item: { id, type: 'tool_result', status: rawErr || step.state === 'ERROR' ? 'failed' : 'completed', ...(errMsg ? { error: errMsg } : {}) } })
          }
        }
        if ((step.step_type === 'agent_response' || step.step_type === 'tool') && (step.state === 'DONE' || step.state === 'ERROR')) {
          pollSessionContext(false)
        }
      }
      if (raw.event === 'result') {
        if (drainTimer) { clearTimeout(drainTimer); drainTimer = null }
        result = raw.result
        results++
        const rawUsage = result?.usage || {}
        const explicitContext = Number(rawUsage.context_tokens)
        const validContext = Number.isSafeInteger(explicitContext) && explicitContext > 0 && explicitContext <= antigravityWindowTokens(actualModel.id)
        const dbContext = validContext ? explicitContext : (pollSessionContext(true) || lastMeasuredContext || 0)
        const contextTokens = dbContext > 0 ? dbContext : null
        const enrichedUsage = { ...rawUsage }
        delete enrichedUsage.context_tokens
        if (contextTokens) enrichedUsage.context_tokens = contextTokens
        // CLI usage is cumulative for the session; only context_tokens is a per-call measurement.
        lastEnrichedUsage = enrichedUsage
        const text = result?.response?.trim()
        if (text) responses.push(text)
        emit({ type: 'local.usage', usage: enrichedUsage, actualModel })
        emit({ type: 'local.subturn_done', text: text || '' })
        steps.clear(); tools.clear(); completedSteps.clear(); transcriptTexts.clear(); transcriptTools.clear()
        if (acquired && (result?.status !== 'SUCCESS' || results >= sent)) {
          const finalText = responses.join('\n\n').trim()
          if (result?.status !== 'SUCCESS' || !finalText) {
            finish(fail('Antigravity: ' + (result?.error || 'нет подтверждённого ответа'), result || {})); return
          }
          emit({ type: 'turn.completed', usage: lastEnrichedUsage })
          finish(null, finalText); return
        }
        if (result?.status !== 'SUCCESS' || results >= sent) {
          stdinClosing = true
          try { child.stdin.end() } catch {}
          closeGuard = setTimeout(() => { try { child.kill() } catch {} }, 5000)
          closeGuard.unref?.()
        } else {
          drainTimer = setTimeout(() => {
            drainTimer = null
            if (settled) return
            const finalText = responses.join('\n\n').trim()
            if (acquired) {
              if (!finalText) { finish(fail('Antigravity: нет подтверждённого ответа', result || {})); return }
              emit({ type: 'turn.completed', usage: lastEnrichedUsage })
              finish(null, finalText)
            } else {
              stdinClosing = true
              try { child.stdin.end() } catch {}
              closeGuard = setTimeout(() => { try { child.kill() } catch {} }, 5000)
              closeGuard.unref?.()
            }
          }, steerDrainMs)
          drainTimer.unref?.()
        }
      }
    }
    if (!acquired) createInterface({ input: child.stdout }).on('line', line)
    const onStderr = chunk => {
      if (settled) return
      stderr = (stderr + chunk.toString()).slice(-8000)
      for (const line of stderr.split('\n')) {
        let detail = null
        if (line.startsWith('AGY_ERROR: ')) {
          try { detail = JSON.parse(line.slice(11)) } catch {}
        } else if (/^E\d{4}\s/.test(line) && /transport error \(ResourceExhausted, HTTP 429\)/.test(line)) {
          detail = { status: 'RESOURCE_EXHAUSTED', error_code: 429, short_error: line.slice(-1500) }
        }
        if (!detail || antigravityFailure(detail).kind === 'transport_unknown') continue
        terminalError = detail
        finish(fail('Antigravity: ' + (detail.short_error || detail.status), detail))
        return
      }
    }
    if (!acquired) child.stderr.on('data', onStderr)
    const onError = error => finish(fail('Antigravity: ' + error.message))
    const onClose = code => {
      stderrFailure()
      const finalText = responses.join('\n\n').trim() || result?.response?.trim() || ''
      if (code !== 0 || result?.status !== 'SUCCESS' || (!stdinClosing && results < sent) || !finalText) {
        finish(fail('Antigravity: ' + (result?.error || terminalError?.short_error || 'нет подтверждённого ответа') + ` (код ${code})`, terminalError || {})); return
      }
      emit({ type: 'turn.completed', usage: lastEnrichedUsage })
      finish(null, finalText)
    }
    if (acquired) {
      acquired.entry.listener = { line, error: onError, close: onClose, stderr: onStderr }
      if (acquired.entry.stderr) onStderr(acquired.entry.stderr)
      if (settled) return
      conversationId = acquired.entry.session || conversationId
      if (conversationId) {
        transcriptWatcher?.setSession(conversationId)
        emit({ type: 'thread.started', thread_id: conversationId, actualModel })
      }
      emit({ type: 'local.latency', stage: 'process_acquired', reused: acquired.reused })
    } else {
      child.once('error', onError); child.once('close', onClose)
      child.stdin.on('error', onError)
    }
    if (!child.stdin || child.stdin.destroyed || child.stdin.writableEnded) {
      finish(fail('Antigravity: канал ввода процесса закрыт')); return
    }
    // stdin обходит лимит Windows на длину командной строки и не светит промпт в списке процессов.
    child.stdin.write(JSON.stringify({ event: 'user', message: { content: fullPrompt } }) + '\n', 'utf8')
    promptWritten = true
    transcriptWatcher?.start()
    if (timeout) timer = setTimeout(() => {
      finish(fail('Antigravity: время ожидания истекло; исход требует сверки'))
    }, timeout)
  })
}

export function parseAntigravityQuota(raw = '', model = AGY_DEFAULT_MODEL) {
  let groups = null
  for (const line of String(raw || '').split('\n')) {
    if (!line.trim()) continue
    try {
      const ev = JSON.parse(line.replace(/^\uFEFF/, ''))
      if (ev?.event === 'command_result' && Array.isArray(ev?.command?.data?.groups)) groups = ev.command.data.groups
    } catch {}
  }
  if (!groups?.length) return null
  const buckets = new Map()
  const cleanGroups = groups.map(g => ({
    name: String(g.name || g.label || g.id || ''),
    buckets: (g.buckets || []).map(b => {
      const rem = b.remaining_fraction == null || b.remaining_fraction === '' ? NaN : Number(b.remaining_fraction)
      const usedPercent = Number.isFinite(rem) && rem >= 0 && rem <= 1 ? Math.round((1 - rem) * 1000) / 10 : null
      const parsedReset = b.reset_time ? Date.parse(b.reset_time) : NaN
      const resetAt = Number.isFinite(parsedReset) && parsedReset > 0 ? parsedReset : null
      const period = String(b.window || '').toLowerCase()
      const window = ['5h','5-hour'].includes(period) || /-5h$/.test(b.id) ? 'primary' : ['weekly','7d'].includes(period) || /-weekly$/.test(b.id) ? 'secondary' : null
      const row = { id: String(b.id || ''), window, usedPercent, resetAt }
      if (row.id) buckets.set(row.id, row)
      return row
    })
  }))
  const id = String(model || AGY_DEFAULT_MODEL)
  const is3p = /^(claude-|gpt-oss-)/.test(id)
  const isArgon = /argon|g1-pro/.test(id)
  const primary = is3p ? buckets.get('3p-5h') : buckets.get('gemini-5h')
  const secondary = is3p ? buckets.get('3p-weekly') : isArgon ? (buckets.get('gemini-argon-wtu-weekly') || buckets.get('gemini-weekly')) : buckets.get('gemini-weekly')
  const windows = [
    ...(primary && Number.isFinite(primary.usedPercent) ? [{ id: 'primary', usedPercent: primary.usedPercent, resetAt: primary.resetAt }] : []),
    ...(secondary && Number.isFinite(secondary.usedPercent) ? [{ id: 'secondary', usedPercent: secondary.usedPercent, resetAt: secondary.resetAt }] : [])
  ]
  const exhausted = windows.some(w => w.usedPercent >= 100)
  return { quota: { state: exhausted ? 'exhausted' : windows.length ? 'available' : 'unknown', windows }, groups: cleanGroups }
}

let metadata = null
const statusPending = new Map()
export function antigravityStatus({ model = AGY_DEFAULT_MODEL, env = process.env, clock = Date.now, run = execFile, fresh = false } = {}) {
  const key = createHash('sha256').update(JSON.stringify([model, env])).digest('hex')
  if (!fresh && metadata && clock() - metadata.at < 45000 && metadata.key === key) return Promise.resolve(metadata.value)
  if (statusPending.has(key)) return statusPending.get(key)
  const pending = new Promise(resolve => {
    let exe, childEnv
    try { exe = antigravityCommand(env); childEnv = antigravityEnv(env) }
    catch { resolve({ installed: false, authenticated: false, quota: { state: 'unknown', windows: [] }, quotaGroups: [] }); return }
    run(exe,['-p','/quota','--output-format','stream-json'],{ env:childEnv, windowsHide:true, timeout:20000, maxBuffer:128000 },(qErr,qOut,qStderr) => {
      const regionDenied = [qOut, qStderr, qErr?.message].some(output =>
        /eligibility check failed[^\r\n]*not (?:currently )?available in your location/i.test(output || ''))
      if (regionDenied) {
        if (metadata?.key === key) metadata = null
        resolve({ installed: true, authenticated: false, accessConfirmed: false,
          quota: { state: 'unknown', windows: [] }, quotaGroups: [], reason: 'agy_region_ineligible' })
        return
      }
      const parsed = !qErr && parseAntigravityQuota(qOut, model)
      if (parsed) {
        const value = { installed: true, authenticated: true, accessConfirmed: true, quota: parsed.quota, quotaGroups: parsed.groups }
        metadata = { at: clock(), key, value }; resolve(value); return
      }
      if (metadata?.key === key) metadata = null
      run(exe,['models'],{ env:childEnv, windowsHide:true, timeout:20000, maxBuffer:64000 },(error,out) => {
        const value = { installed:true, authenticated:!error && /^gemini-[^\t\r\n]+\t/m.test(out || ''),
          accessConfirmed:false, quota:{ state:'unknown', windows:[] }, quotaGroups:[] }
        if (value.authenticated) metadata = { at:clock(), key, value }
        resolve(value)
      })
    })
  }).finally(() => statusPending.delete(key))
  statusPending.set(key, pending)
  return pending
}
