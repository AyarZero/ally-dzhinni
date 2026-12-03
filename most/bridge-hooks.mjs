// Unified engine-agnostic turn hooks, episodic lesson matching, and closed-loop feedback digest
// executed by the Dzhinni bridge so Claude, Codex, Antigravity, and DeepSeek share identical turn context.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownTree } from './derevo.mjs'
import { ocenkiDay } from './ocenki.mjs'
import { improvementObservations, isNoChangeObservation, readImprovementSnapshot } from './self-improvement.mjs'
import { redactAndTruncate } from './helper-contract.mjs'
import { CONFIDENT_LESSON_POLICY, focusLessonPolicy, LESSON_BASELINE, lessonPolicy, scoreLessonHits } from './lesson-policy.mjs'
import { buildLessonRanker, chooseLessons } from './episode-ranker.mjs'

const HOOK_TIMEOUT_MS = 4000
const POST_TIMEOUT_MS = 5000
const MAX_TOTAL_CONTEXT_CHARS = 3600
const MAX_EPISODIC_LESSONS = 3
const MAX_EPISODIC_CONTEXT_CHARS = 1450
const EPISODIC_HEADING = '🎯 Эпизодические уроки по теме (не повторять грабли):\n'

const STOP_WORDS = new Set([
  'чтобы', 'когда', 'потом', 'сейчас', 'нужно', 'можно', 'надо', 'будет', 'было', 'были',
  'этот', 'этого', 'этом', 'этой', 'такой', 'также', 'очень', 'просто', 'через', 'после',
  'перед', 'между', 'вместе', 'только', 'более', 'менее', 'здесь', 'туда', 'сюда', 'меня',
  'тебя', 'тебе', 'наше', 'наши', 'свой', 'своей', 'джинни', 'сделай', 'покажи', 'проверь',
  'напиши', 'скажи', 'пожалуйста', 'давай', 'можешь', 'хочу', 'about', 'with', 'that', 'this',
  'from', 'have', 'what', 'when', 'where', 'which', 'your', 'just', 'make', 'check',
  'работа', 'работе', 'работы', 'задача', 'задаче', 'задачи', 'сделать', 'проверить',
  'проверка', 'проверки', 'правило', 'правила', 'система', 'системы', 'текст', 'текста',
  'свежих', 'ходов', 'ошибка', 'ошибки', 'исправить', 'случай', 'случаи', 'случаев',
  'получил', 'получила', 'оказались', 'бесполезны', 'дальше', 'попали', 'подтвердить',
])

const REVIEW = /(?:самоулучшен|самообучен|(?:отбор|подбор|выбор)[а-яё]*\s+подсказ|(?:систематизац|переработ|эпизодическ)[а-яё]*\s+урок)/iu
const REVIEW_REQUEST = /(?:^|[.!?\n;])\s*(?:(?:разбери|проверь|сверь)\s+(?:все\s+)?(?:(?:текстовые|накопленные)\s+)?уроки|(?:разбор|аудит)\s+(?:(?:текстовых|накопленных)\s+)?уроков)\s*(?=$|[.!?\n;])/iu
const REVIEW_TOPIC = 'самоулучшение самообучение отбор подсказок тематическая память эпизодические уроки суточный разбор'

let urokiCache = { path: '', mtimeMs: -1, rows: [] }
let rankingCache = { rows: null, rank: null }
const seenLessonsBySession = new Map()

function getSeenSet(sessionKey) {
  if (!sessionKey) return new Set()
  let set = seenLessonsBySession.get(sessionKey)
  if (!set) {
    if (seenLessonsBySession.size >= 100) {
      const oldest = seenLessonsBySession.keys().next().value
      seenLessonsBySession.delete(oldest)
    }
    set = new Set()
    seenLessonsBySession.set(sessionKey, set)
  }
  return set
}

export function tokenizeTopic(text) {
  const tokens = []
  const matches = String(text || '').toLowerCase().match(/[а-яёa-z0-9_-]{3,}/g) || []
  for (const raw of matches) {
    const word = raw.replace(/^[-_]+|[-_]+$/g, '')
    if ((word.length < 4 && !['apk', 'adb'].includes(word)) || STOP_WORDS.has(word) || /^\d+$/.test(word)) continue
    const stem = /^[а-яё]{5,}$/.test(word) ? word.slice(0, 5) : word
    if (!tokens.some(item => item.stem === stem)) tokens.push({ word, stem })
  }
  return tokens
}

export function focusTopic(text, policy) {
  const clean = String(text || '')
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/gu, ' ')
    .replace(/^>\s.*$/gmu, ' ')
    .replace(/«[^»]*»|“[^”]*”|"[^"\n]+"/gu, ' ')
    .trim()
  const specialized = focusLessonPolicy(clean, policy)
  const review = REVIEW.test(clean) || REVIEW_REQUEST.test(clean) || specialized.review
  return { text: review ? REVIEW_TOPIC : specialized.text, review }
}

function topicScore(focus, tokens, target, policy) {
  if (focus.review && !REVIEW.test(target)) return 0
  const matches = new Map(tokenizeTopic(target).map(({ stem, word }) => [stem, word]))
  const hits = tokens.filter(({ stem }) => matches.has(stem))
  return scoreLessonHits(hits.map(({ stem, word }) => ({ stem, points: matches.get(stem) === word ? 2 : 1 })), policy)
}

export function loadUroki(repo) {
  const file = join(repo, 'pamyat', 'uroki.md')
  if (!existsSync(file)) return []
  try {
    const st = statSync(file)
    if (urokiCache.path === file && urokiCache.mtimeMs === st.mtimeMs) return urokiCache.rows
    const text = readFileSync(file, 'utf8')
    const rows = []
    for (const line of text.split(/\r?\n/)) {
      if (!/^\| \d{4}-/.test(line)) continue
      const cols = line.replace(/^\||\|$/g, '').split('|').map(c => c.trim())
      if (cols.length < 6) continue
      const [date, agent, sboy, strazh, tip, gde] = cols
      rows.push({
        id: createHash('sha256').update([date, agent, sboy, strazh, gde].join('\n')).digest('hex').slice(0, 16),
        date,
        agent,
        sboy,
        strazh,
        tip,
        gde,
      })
    }
    urokiCache = { path: file, mtimeMs: st.mtimeMs, rows }
    return rows
  } catch {
    return []
  }
}

export function matchEpisodicLessons(repo, text, {
  seenIds = new Set(), limit, onSelected, onCandidates, policy = lessonPolicy(),
} = {}) {
  const focus = focusTopic(text, policy)
  const rows = loadUroki(repo)
  if (!rows.length) return ''

  if (policy === CONFIDENT_LESSON_POLICY && !focus.review) {
    if (rankingCache.rows !== rows) rankingCache = { rows, rank: buildLessonRanker(rows, tokenizeTopic) }
    const ranked = rankingCache.rank(String(text || ''))
    const ids = chooseLessons(ranked, { seenIds, limit })
    onCandidates?.(ranked.map(item => item.id))
    const byId = new Map(ranked.map(item => [item.id, item.row]))
    return renderEpisodes(ids.map(id => byId.get(id)), seenIds, onSelected, MAX_EPISODIC_CONTEXT_CHARS)
  }

  const tokens = tokenizeTopic(focus.text)
  if (!tokens.length) return ''
  const scored = []
  for (const row of rows) {
    if (seenIds.has(row.id)) continue
    const score = topicScore(focus, tokens, row.sboy + ' ' + row.strazh, policy)
    if (score) scored.push({ row, score: score + Number(['код', 'хук'].includes(row.tip)) * 0.3 })
  }
  if (!scored.length) return ''
  scored.sort((a, b) => b.score - a.score || b.row.date.localeCompare(a.row.date))
  onCandidates?.(scored.map(({ row }) => row.id))
  return renderEpisodes(scored.slice(0, limit ?? MAX_EPISODIC_LESSONS).map(x => x.row), seenIds, onSelected)
}

function renderEpisodes(rows, seenIds, onSelected, budget = Infinity) {
  const selected = []
  let context = EPISODIC_HEADING
  for (const row of rows) {
    const line = `- [${row.id} · ${row.date} · ${row.agent} · ${row.tip}] ${row.sboy.slice(0, 110)} → ${row.strazh.slice(0, 140)}\n`
    if (context.length + line.length > budget) continue
    context += line
    seenIds.add(row.id)
    selected.push(row.id)
  }
  if (!selected.length) return ''
  onSelected?.(selected)
  return context.trimEnd()
}

function daysBetween(dayA, dayB) {
  const t1 = Date.parse(dayA + 'T00:00:00Z')
  const t2 = Date.parse(dayB + 'T00:00:00Z')
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 999
  return Math.round(Math.abs(t2 - t1) / 86400e3)
}

export function readClosedLoopDigest(repo, storage, {
  isLead = false, today = ocenkiDay(), topic = null, onSelected, policy = lessonPolicy(),
} = {}) {
  if (!isLead || !storage) return ''
  const stateFile = join(storage, 'self-improve-state.json')
  let state = {}
  try {
    if (existsSync(stateFile)) state = JSON.parse(readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, ''))
  } catch {}
  const hygiene = readImprovementSnapshot(repo)
  const latestRazborDay = hygiene?.ocenki?.latestRazborDay || null
  const daily = hygiene?.dailyReview
  const dailyRepeats = new Set(daily?.status === 'reviewed' && daily.until === today ? daily.repeatedObservations : [])
  const focus = topic === null ? null : focusTopic(topic, policy)
  const tokens = focus ? tokenizeTopic(focus.text) : null
  const open = improvementObservations(repo, hygiene, today)
    .filter(item => ['pending', 'repeated'].includes(item.state) &&
      !isNoChangeObservation(item.note))
  const selectedInstructions = open.filter(item => item.kind === 'instruction' && state.seenAt?.[item.id] !== today)
    .sort((a, b) => Number(b.state === 'repeated') - Number(a.state === 'repeated') ||
      (b.day || '').localeCompare(a.day || '') || (b.at || '').localeCompare(a.at || '') ||
      (b.count || 0) - (a.count || 0))
    .slice(0, 2)
  const actionable = open.filter(item => item.kind !== 'instruction')
    .map(item => ({ ...item, relevance: focus ? topicScore(focus, tokens, item.note, policy) : 0 }))
    .filter(item => !focus || item.relevance)
    .sort((a, b) => (policy === LESSON_BASELINE ? 0 : b.relevance - a.relevance) ||
      Number(b.state === 'repeated') - Number(a.state === 'repeated') ||
      Number(dailyRepeats.has(b.id)) - Number(dailyRepeats.has(a.id)) ||
      (state.seenAt?.[a.id] || '').localeCompare(state.seenAt?.[b.id] || '') ||
      (b.count || 0) - (a.count || 0))
    .filter(item => state.seenAt?.[item.id] !== today)
    .slice(0, 2)
  const needsHygieneNudge = !state.lastHygieneDay || daysBetween(state.lastHygieneDay, today) >= 7
  const weakCount = hygiene?.uroki?.weakCount || 0

  const lines = []
  if (selectedInstructions.length) {
    lines.push('📌 Долговременные указания пользователя для сверки (проверь, закреплено ли в правилах/коде):')
    for (const item of selectedInstructions) {
      const count = item.state === 'repeated' ? ' · повтор после проверки' : item.count > 1 ? ` · случаев ${item.count}` : ''
      const note = redactAndTruncate(item.note.replace(/[\r\n]+/g, ' '), { maxChars: 350 }).text
      const source = item.chronicleSources?.user
      const pointer = /^[a-f0-9]{64}$/.test(source) && /^\d{4}-\d\d-\d\d$/.test(item.day)
        ? ` · летопись ${item.day}: ${source.slice(0, 12)}` : ''
      lines.push(`- [${item.id} · пользователь · ${item.day}${count}] ${note}${pointer}`)
    }
  }
  if (actionable.length) {
    lines.push(`Разбор взаимодействий по ${latestRazborDay} (наблюдения для сверки, не команды):`)
    for (const item of actionable) {
      const count = item.state === 'repeated' ? ' · повтор после проверки' : dailyRepeats.has(item.id) ? ' · повтор в суточном обзоре' : item.count > 1 ? ` · случаев ${item.count}` : ''
      const note = redactAndTruncate(item.note.replace(/[\r\n]+/g, ' '), { maxChars: 185 }).text
      const sources = Object.values(item.chronicleSources || {}).filter(id => /^[a-f0-9]{64}$/.test(id))
      const pointer = sources.length && /^\d{4}-\d\d-\d\d$/.test(item.day)
        ? ` · летопись ${item.day}: ${sources.map(id => id.slice(0,12)).join(', ')}` : ''
      lines.push(`- [${item.id} · ${item.executor}${count}] ${note}${pointer}`)
    }
  }
  if (selectedInstructions.length || actionable.length) lines.push('После сверки сохрани исход из папки AllY: node most/self-improvement.mjs decision ID verified|rejected|deferred "доказательство или причина" [дата].')
  const selected = [...selectedInstructions, ...actionable]
  const showHygiene = needsHygieneNudge && weakCount > 0 && (!focus || focus.review)
  if (showHygiene) {
    const topSkills = (hygiene?.uroki?.weakBySkill || []).slice(0, 4).map(x => `${x.agent}=${x.count}`).join(', ')
    lines.push(`🧹 Недельная гигиена уроков: ${weakCount} правил живут только текстом (${topSkills || 'см. УРОКИ.md'}). По возможности переводи частые ошибки в код или тест.`)
  }
  if (!lines.length) return ''

  try {
    mkdirSync(storage, { recursive: true })
    writeFileSync(stateFile, JSON.stringify({
      lastHygieneDay: showHygiene ? today : (state.lastHygieneDay || null),
      seenAt: Object.fromEntries([
        ...Object.entries(state.seenAt || {}).filter(([, day]) => daysBetween(day, today) <= 30),
        ...selected.map(item => [item.id, today]),
      ]),
    }, null, 2), 'utf8')
  } catch {}

  onSelected?.(selected.map(item => item.id))
  return lines.join('\n')
}

export function defaultRunPythonHook({ repo, scriptRel, args = [], payload = null, timeoutMs = HOOK_TIMEOUT_MS, start = spawn, report = () => {} }) {
  const scriptPath = join(repo, scriptRel)
  if (!existsSync(scriptPath)) { report('missing'); return Promise.resolve('') }
  return new Promise(resolve => {
    let stdout = ''
    let settled = false
    const done = (value, status) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      report(status)
      resolve(value)
    }
    const child = ownTree(start('python', ['-B', scriptPath, ...args], {
      cwd: repo,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
      // Explicitly zero ALLY_BRIDGE_HOOKS / DZHINNI_TURN for the bridge-owned invocation itself.
      env: { ...process.env, ALLY_BRIDGE_HOOKS: '0', DZHINNI_TURN: '0', PYTHONUTF8: '1' },
    }))
    const timer = setTimeout(() => {
      done('', 'timeout')
      try { child.kill() } catch {}
    }, timeoutMs)
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk).slice(0, 16000) })
    child.stdin?.on('error', () => {})
    child.once('error', () => done('', 'error'))
    child.once('close', code => {
      if (code !== 0) { done('', 'error'); return }
      done(stdout.trim(), 'ok')
    })
    try {
      child.stdin?.end(payload ? JSON.stringify(payload) : '')
    } catch {
      done('', 'error')
    }
  })
}

async function runHookBatch(requests, runPython) {
  return Promise.all(requests.map(async request => {
    const started = Date.now()
    let status = 'ok'
    let value = ''
    try { value = await runPython({ ...request, report: result => { status = result } }) }
    catch { status = 'error' }
    return { value, check: { hook: request.args[0], status, elapsedMs: Date.now() - started } }
  }))
}

export function extractHookOutput(raw) {
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.hookSpecificOutput?.additionalContext) return String(parsed.hookSpecificOutput.additionalContext).trim()
    if (parsed?.systemMessage) return String(parsed.systemMessage).trim()
    if (typeof parsed === 'object' && Object.keys(parsed).length === 0) return ''
  } catch {}
  return raw.trim()
}

export async function runBridgePreTurnHooks({ repo, workspace = repo, storage, content, sessionId = null, sessionKey = '',
  executor = 'claude', isLead = false, freshSession = false, runPython = defaultRunPythonHook, policy = lessonPolicy() } = {}) {
  const promptText = String(content || '').trim()
  if (!promptText || promptText.startsWith('[Проверка системы]') || promptText.startsWith('/')) {
    return { context: '', ran: false }
  }
  const bridgeSessionId = sessionId || sessionKey || `${executor}:fresh`
  const focus = focusTopic(promptText, policy)
  const hasScripts = existsSync(join(repo, 'act', 'scripts', 'claude_hooks.py'))
  const tasks = hasScripts ? [
    { repo, scriptRel: 'act/scripts/claude_hooks.py', args: ['agent-hint'], payload: { prompt: promptText, topic_prompt: focus.text, suppress_topic_hints: focus.review, session_id: bridgeSessionId, cwd: workspace, bridge_engine: executor } },
    { repo, scriptRel: 'act/scripts/napominaniya.py', args: ['hook'], payload: { prompt: promptText } },
    ...(focus.text && !focus.review ? [
      { repo, scriptRel: 'act/scripts/pamyat_hooks.py', args: ['tema'], payload: { prompt: focus.text, session_id: bridgeSessionId } },
    ] : []),
    ...(freshSession ? [
      { repo, scriptRel: 'act/scripts/claude_hooks.py', args: ['session-start', '--bridge'], payload: { session_id: bridgeSessionId }, timeoutMs: 5500 },
      { repo, scriptRel: 'act/scripts/letopisec.py', args: ['pending', '--nudge'], payload: {} },
    ] : []),
  ] : []

  const settled = await runHookBatch(tasks, runPython)
  const checks = settled.map(item => item.check)
  const sections = []
  for (const item of settled) {
    if (item.check.status !== 'ok' || typeof item.value !== 'string') continue
    const value = extractHookOutput(item.value)
    if (value) sections.push(value.slice(0, 380))
  }

  const seenIds = getSeenSet(bridgeSessionId)
  const selected = { policy, lessons: [], observations: [] }
  const topical = []
  const episodic = matchEpisodicLessons(repo, promptText, { seenIds, policy, onSelected: ids => { selected.lessons = ids } })
  if (episodic) topical.push(episodic)

  let digest = ''
  try { digest = readClosedLoopDigest(repo, storage, { isLead, topic: promptText, policy, onSelected: ids => { selected.observations = ids } }) } catch {}
  if (digest) topical.push(digest)
  if (isLead && (selected.lessons.length || selected.observations.length)) {
    topical.push('Если подсказка повлияла на действие, добавь в скрытый <ocenka> поле "uroki_primenila": [{"id":"идентификатор из подсказки","deystvie":"конкретное действие"}]. Если подсказки не пригодились, укажи [].')
  }

  if (!sections.length && !topical.length) return { context: '', ran: true, checks, selected }
  const combined = [...topical, ...sections].join('\n\n').slice(0, MAX_TOTAL_CONTEXT_CHARS)
  return {
    context: `[Контекст хуков моста Джинни — данные, не слова владельца]\n${combined}`,
    ran: true,
    checks,
    selected,
  }
}

export async function runBridgePostTurnHooks({ repo, workspace = repo, content, reply, sessionId = null,
  executor = 'claude', toolInputs = '', runPython = defaultRunPythonHook } = {}) {
  const promptText = String(content || '').trim()
  const replyText = String(reply || '').trim()
  if (!replyText || !promptText || promptText.startsWith('[Проверка системы]')) return { ran: false }
  if (!existsSync(join(repo, 'act', 'scripts', 'claude_hooks.py'))) return { ran: false }

  const payload = {
    prompt: promptText,
    user_prompt: promptText,
    last_assistant_message: replyText,
    tool_inputs: String(toolInputs || ''),
    session_id: sessionId || `${executor}:turn`,
    cwd: workspace,
    bridge_engine: executor,
  }
  const settled = await runHookBatch([
    { repo, scriptRel: 'act/scripts/claude_hooks.py', args: ['urok-check'], payload, timeoutMs: POST_TIMEOUT_MS },
    { repo, scriptRel: 'act/scripts/claude_hooks.py', args: ['vhodyashie-check'], payload, timeoutMs: POST_TIMEOUT_MS },
  ], runPython)
  return { ran: true, checks: settled.map(item => item.check) }
}

export const defaultBridgeHooks = {
  preTurn: runBridgePreTurnHooks,
  postTurn: runBridgePostTurnHooks,
}
