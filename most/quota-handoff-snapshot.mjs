// Zero-token automatic handoff snapshot when an executor stops on quota or rate limits.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const pathQueues = new Map()

function withPathLock(key, fn) {
  const prev = pathQueues.get(key) || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  pathQueues.set(key, next)
  return next.finally(() => {
    if (pathQueues.get(key) === next) pathQueues.delete(key)
  })
}

export const HANDOFF_FILES = Object.freeze({
  codex: 'coordination/CODEX_HANDOFF.md',
  claude: 'coordination/CLAUDE_HANDOFF.md',
  antigravity: 'coordination/ANTIGRAVITY_HANDOFF.md',
  deepseek: 'coordination/DEEPSEEK_HANDOFF.md',
  qoder: 'coordination/QODER_HANDOFF.md',
})

function singleLine(text, limit) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatStamp(ms) {
  const d = new Date(ms)
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

async function atomicWrite(targetPath, content) {
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  await rename(tmpPath, targetPath)
}

async function readGitStatus(cwd) {
  try {
    const { stdout } = await execFileAsync('git', ['status', '--short'], {
      cwd,
      timeout: 3000,
      windowsHide: true,
      maxBuffer: 256 * 1024,
    })
    const lines = String(stdout || '').split(/\r?\n/).filter(Boolean)
    if (!lines.length) return '(чисто)'
    if (lines.length <= 40) return lines.join('\n')
    return lines.slice(0, 40).join('\n') + `\n... (ещё ${lines.length - 40} строк)`
  } catch (error) {
    const raw = String(error?.stderr || error?.message || '')
    if (/not a git repository/i.test(raw)) return '(рабочая папка не под git)'
    if (error?.code === 'ENOENT') return '(git недоступен)'
    const msg = singleLine(raw || 'git недоступен', 120)
    return `(git status не получен: ${msg})`
  }
}

export function formatQuotaSnapshot({
  executor,
  model = null,
  title = '',
  errorMessage = '',
  failure = null,
  stepText = null,
  checkpoint = null,
  handoff = false,
  workspace = null,
  repo = null,
  gitStatus = '(не проверялся)',
  previousAttempts = [],
  at = Date.now(),
}) {
  const kind = failure?.kind || 'limit'
  const resetText = Number.isFinite(failure?.resetAt) ? ` (сброс: ${formatStamp(failure.resetAt)})` : ''
  const errLine = singleLine(errorMessage, 240)
  const titleLine = singleLine(title, 180) || '(без текста)'
  const files = Array.isArray(checkpoint?.files) ? checkpoint.files.slice(0, 20) : []
  const completedCount = Array.isArray(checkpoint?.completed) ? checkpoint.completed.length : 0
  const checks = Array.isArray(checkpoint?.checks) ? checkpoint.checks.slice(-5) : []
  const unknowns = Array.isArray(checkpoint?.unknownOutcomes) ? checkpoint.unknownOutcomes.slice(0, 5) : []

  const lines = [
    `## ⚠ ${formatStamp(at)} — Автоснимок моста при лимите (${executor})`,
    '',
    `- **Исполнитель и модель:** ${executor}${model ? ' · ' + model : ''}`,
    `- **Поручение:** ${titleLine}`,
    `- **Причина остановки:** ${kind}${resetText}${errLine ? ' — ' + errLine : ''}`,
    `- **Исход:** ${handoff ? 'передано другому исполнителю' : 'ожидает сброса квоты'}`,
  ]
  if (workspace && repo && resolve(workspace) !== resolve(repo)) {
    lines.push(`- **Рабочая папка:** ${workspace}`)
  }
  if (stepText) {
    lines.push(`- **Последний активный шаг:** ${singleLine(stepText, 180)}`)
  }
  lines.push(
    '- **Незавершённые изменения (`git status --short`):**',
    '```text',
    gitStatus || '(чисто)',
    '```',
    `- **Контрольная точка:** подтверждённых шагов — ${completedCount}; файлов — ${files.length}${files.length ? ' (' + files.join(', ') + ')' : ''}`,
  )
  if (checks.length) {
    lines.push(`- **Последние проверки:** ${checks.map(c => singleLine(c, 160)).join(' | ')}`)
  }
  if (unknowns.length) {
    lines.push(`- **Неподтверждённые действия:** ${unknowns.map(u => singleLine(u, 160)).join(' | ')}`)
  }
  if (Array.isArray(previousAttempts) && previousAttempts.length) {
    lines.push(`- **Предыдущие обрывы по лимиту:** ${previousAttempts.map(p => singleLine(p, 160)).join(' | ')}`)
  }
  return lines.join('\n')
}

function prependSection(existing, block) {
  const normalized = String(existing || '').replace(/\r\n/g, '\n')
  if (!normalized.trim()) return block + '\n'
  const headMatch = /^(# [^\n]*\n+)/.exec(normalized)
  if (headMatch) {
    const rest = normalized.slice(headMatch[0].length).replace(/^\n+/, '')
    return headMatch[1].trimEnd() + '\n\n' + block + '\n\n' + rest
  }
  return block + '\n\n' + normalized.replace(/^\n+/, '')
}

function clipText(text, maxChars) {
  const limit = Number(maxChars)
  if (!Number.isFinite(limit) || limit <= 0) return ''
  const clean = String(text || '').trim()
  if (!clean) return ''
  if (clean.length <= limit) return clean
  return limit === 1 ? clean.slice(0, 1) : clean.slice(0, limit - 1) + '…'
}

export async function readClientQuotaSnapshotEntry(storage, { maxAgeMs = 12 * 3600 * 1000, maxChars = 2500, now = Date.now } = {}) {
  if (!storage) return null
  try {
    const data = JSON.parse(await readFile(join(storage, 'quota-handoff.json'), 'utf8'))
    if (!data || typeof data !== 'object' || data.consumedAt != null) return null
    if (typeof data.markdown !== 'string' || !data.markdown.trim()) return null
    const nowMs = now()
    if (!Number.isFinite(data.at) || data.at > nowMs + 60000 || nowMs - data.at > maxAgeMs) return null
    const text = clipText(data.markdown, maxChars)
    if (!text) return null
    return { id: data.id || null, taskId: data.taskId || null, text }
  } catch {
    return null
  }
}

export async function readClientQuotaSnapshot(storage, options = {}) {
  const entry = await readClientQuotaSnapshotEntry(storage, options)
  return entry ? entry.text : ''
}

export async function consumeClientQuotaSnapshot(storage, { expectedId = null, taskId = null, now = Date.now } = {}) {
  if (!storage) return false
  const filePath = join(storage, 'quota-handoff.json')
  return withPathLock(filePath, async () => {
    try {
      const data = JSON.parse(await readFile(filePath, 'utf8'))
      if (!data || typeof data !== 'object' || data.consumedAt != null) return false
      const idMatches = expectedId != null && data.id != null && data.id === expectedId
      const taskMatches = taskId != null && data.taskId != null && data.taskId === taskId
      if ((expectedId != null || taskId != null) && !idMatches && !taskMatches) return false
      data.consumedAt = now()
      await atomicWrite(filePath, JSON.stringify(data, null, 2) + '\n')
      return true
    } catch {
      return false
    }
  })
}

function summarizePrevious(prev) {
  if (!prev || typeof prev !== 'object') return null
  const parts = [`${prev.executor || '?'}: ${prev.failureKind || 'limit'}`]
  if (prev.title) parts.push(`«${singleLine(prev.title, 70)}»`)
  if (prev.stepText) parts.push(`шаг: ${singleLine(prev.stepText, 60)}`)
  return parts.join(', ')
}

export async function writeQuotaHandoffSnapshot({
  repo,
  workspace = null,
  storage = null,
  taskId = null,
  executor,
  model = null,
  title = '',
  errorMessage = '',
  failure = null,
  stepText = null,
  checkpoint = null,
  handoff = false,
  gitStatusFn = null,
  now = Date.now,
} = {}) {
  if (process.env.DZHINNI_QUOTA_SNAPSHOT === '0') return { written: false, reason: 'disabled' }
  const relPath = HANDOFF_FILES[executor]
  const hasCoord = process.env.ALLY_CLIENT !== '1' && Boolean(
    repo && (existsSync(join(repo, 'coordination', 'CORE.md')) || (relPath && existsSync(join(repo, relPath))))
  )
  if (!hasCoord && !storage) return { written: false, reason: 'no_target' }
  if (hasCoord && !relPath) return { written: false, reason: 'unsupported_executor' }
  try {
    const stamp = now()
    const cwd = workspace || repo || storage
    const gitStatus = gitStatusFn ? await gitStatusFn(cwd) : await readGitStatus(cwd)

    if (hasCoord) {
      const targetPath = join(repo, relPath)
      const block = formatQuotaSnapshot({
        executor, model, title, errorMessage, failure, stepText,
        checkpoint, handoff, workspace, repo, gitStatus, at: stamp,
      })
      return await withPathLock(targetPath, async () => {
        await mkdir(join(repo, 'coordination'), { recursive: true })
        let existing = ''
        try { existing = await readFile(targetPath, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
        await atomicWrite(targetPath, prependSection(existing, block))
        return { written: true, mode: 'coordination', path: relPath }
      })
    }

    const jsonPath = join(storage, 'quota-handoff.json')
    return await withPathLock(jsonPath, async () => {
      await mkdir(storage, { recursive: true })
      let previousAttempts = []
      try {
        const prev = JSON.parse(await readFile(jsonPath, 'utf8'))
        if (prev && typeof prev === 'object' && prev.consumedAt == null) {
          const line = summarizePrevious(prev)
          const oldChain = Array.isArray(prev.previousAttempts) ? prev.previousAttempts : []
          previousAttempts = [...oldChain, ...(line ? [line] : [])].slice(-3)
        }
      } catch {}

      const block = formatQuotaSnapshot({
        executor, model, title, errorMessage, failure, stepText,
        checkpoint, handoff, workspace, repo, gitStatus, previousAttempts, at: stamp,
      })
      const payload = {
        version: 1,
        id: randomUUID(),
        at: stamp,
        taskId: taskId || null,
        executor,
        model: model || null,
        title: singleLine(title, 180) || '(без текста)',
        failureKind: failure?.kind || 'limit',
        resetAt: Number.isFinite(failure?.resetAt) ? failure.resetAt : null,
        handoff: Boolean(handoff),
        workspace: workspace || null,
        stepText: stepText ? singleLine(stepText, 180) : null,
        gitStatus,
        previousAttempts,
        markdown: block,
        consumedAt: null,
      }
      await atomicWrite(join(storage, 'quota-handoff.md'), block + '\n').catch(() => {})
      await atomicWrite(jsonPath, JSON.stringify(payload, null, 2) + '\n')
      return { written: true, mode: 'client', path: 'quota-handoff.json', id: payload.id }
    })
  } catch (error) {
    return { written: false, reason: 'write_failed', error: String(error?.message || error) }
  }
}
