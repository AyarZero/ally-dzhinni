import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const APPROVED_RULES = 'coordination/APPROVED_RULES.json'
const isRule = path => typeof path === 'string' && /^(?:rules\/|skills\/|(?:AGENTS|CLAUDE)\.md$)/.test(path)
  && path.endsWith('.md') && !/[:\\]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)
const canonical = path => process.platform === 'win32' ? path.toLowerCase() : path

function digest(repo, path) {
  if (!isRule(path)) throw new Error('Путь не относится к правилам: ' + path)
  const base = realpathSync(repo), target = resolve(base, path)
  if (canonical(realpathSync(target)) !== canonical(target)) throw new Error('Ссылка вместо файла правил: ' + path)
  return createHash('sha256').update(readFileSync(target)).digest('hex')
}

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
  const target = resolve(repo, APPROVED_RULES), temporary = `${target}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify({ version: 1, files }, null, 2) + '\n', { flag: 'wx' })
  renameSync(temporary, target)
}
