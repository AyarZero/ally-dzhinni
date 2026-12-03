import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const APPROVED_RULES = 'coordination/APPROVED_RULES.json'
const isRule = path => typeof path === 'string' && /^(?:rules\/|skills\/|(?:AGENTS|CLAUDE)\.md$)/.test(path)
  && path.endsWith('.md') && !/[:\\]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)
const canonical = path => process.platform === 'win32' ? path.toLowerCase() : path

function ruleTarget(repo, path) {
  if (!isRule(path)) throw new Error('Путь не относится к правилам: ' + path)
  const base = realpathSync(repo), target = resolve(base, path)
  if (canonical(realpathSync(target)) !== canonical(target)) throw new Error('Ссылка вместо файла правил: ' + path)
  return target
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = (repo, path) => sha256(readFileSync(ruleTarget(repo, path)))
const registry = files => JSON.stringify({ version: 1, files }, null, 2) + '\n'
const temporaryPath = target => `${target}.${randomUUID()}.tmp`

export function readApprovedRules(repo) {
  let raw
  try { raw = readFileSync(resolve(repo, APPROVED_RULES), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error }
  const { version, files } = JSON.parse(raw)
  if (version !== 1 || !files || typeof files !== 'object' || Array.isArray(files) ||
      Object.entries(files).some(([path, hash]) => !isRule(path) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))
    throw new Error('Некорректный реестр утверждённых правил')
  return files
}

export function changedApprovedRules(repo, approved = readApprovedRules(repo)) {
  return Object.entries(approved).filter(([path, expected]) => {
    try { return digest(repo, path) !== expected } catch { return true }
  }).map(([path]) => path)
}

export function pinApprovedRule(repo, path) {
  const files = { ...readApprovedRules(repo), [path]: digest(repo, path) }
  const target = resolve(repo, APPROVED_RULES), temporary = temporaryPath(target)
  writeFileSync(temporary, registry(files), { flag: 'wx' })
  renameSync(temporary, target)
}

export function applyApprovedRule(repo, path, replacement, { currentHash, confirmedHash }) {
  if (!Buffer.isBuffer(replacement) || !replacement.length || sha256(replacement) !== confirmedHash) {
    throw new Error('Предложение не совпадает с подтверждённой контрольной суммой')
  }
  const files = readApprovedRules(repo)
  const target = ruleTarget(repo, path), original = readFileSync(target)
  if (!Object.hasOwn(files, path) || sha256(original) !== currentHash || files[path] !== currentHash) {
    throw new Error('Версия действующего правила изменилась после сверки: ' + path)
  }
  if (files[path] === confirmedHash) return
  const registryTarget = resolve(repo, APPROVED_RULES)
  const nextRule = temporaryPath(target), nextRegistry = temporaryPath(registryTarget), rollback = temporaryPath(target)
  let keepRollback = false
  try {
    writeFileSync(nextRule, replacement, { flag: 'wx' })
    writeFileSync(nextRegistry, registry({ ...files, [path]: confirmedHash }), { flag: 'wx' })
    writeFileSync(rollback, original, { flag: 'wx' })
    renameSync(nextRule, target)
    try {
      renameSync(nextRegistry, registryTarget)
    } catch (error) {
      try { renameSync(rollback, target) } catch (restoreError) {
        keepRollback = true
        throw new AggregateError([error, restoreError], 'Не удалось восстановить правило. Копия: ' + rollback)
      }
      throw error
    }
  } finally {
    rmSync(nextRule, { force: true })
    rmSync(nextRegistry, { force: true })
    if (!keepRollback) rmSync(rollback, { force: true })
  }
}
