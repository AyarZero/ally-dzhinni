import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const dailyName = /^\d{4}-\d\d-\d\d\.md$/
const heading = /^## (\d\d:\d\d) · ([^\r\n]+)\r?\n/gm
const projects = [
  ['Джинни', /джинн|dzhinni|codex|deepseek|android|\bapk\b|мост[а-я]*/iu],
  ['Летописец и граф', /летопис|graphify|граф[а-я]*\s+(?:знаний|памяти|правил|кода)/iu],
  ['AllY', /\bally\b|алли/iu],
]
const keyOf = text => text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '')

export function readMilestoneDay(day, text, archived = []) {
  const heads = [...text.matchAll(heading)]
  const archives = new Set(archived)
  const rows = []
  for (const [i, head] of heads.entries()) {
    const [, time, title] = head
    const body = text.slice(head.index + head[0].length, heads[i + 1]?.index).trim()
    const add = (value, kind, source, archive = null) => {
      if (!value || /\uFFFD{2}|^урок \[/iu.test(value)) return
      const tags = projects.filter(([, pattern]) => pattern.test(value)).map(([name]) => name)
      const id = 'milestone-' + createHash('sha256').update(day + '\n' + keyOf(value)).digest('hex').slice(0, 16)
      rows.push({ id, day, time: source === 'manual' ? time : null, kind, source, archive, text: value,
        projects: tags.length ? tags : ['Без проекта'], at: new Date(day + 'T' + time + ':00').getTime() })
    }
    if (title === '★ РЕШЕНИЕ') {
      add(body.replace(/<!--[^]*?-->/g, '').trim(), 'decision', 'manual')
    } else if (title === '★ дистилляция летописи') {
      const marker = body.match(/^<!-- distillation-source: ([^\r\n]+) -->/m)?.[1]
      const matches = archived.filter(name => name.startsWith(day + '.'))
      const archive = archives.has(marker) && marker.startsWith(day + '.') ? marker
        : !marker && matches.length === 1 ? matches[0] : null
      for (const line of body.split(/\r?\n/)) {
        const point = line.match(/^- (★ )?(.+)$/)
        if (point) add(point[2].trim(), point[1] ? 'decision' : 'result', 'summary', archive)
      }
    }
  }
  const distinct = new Map()
  for (const row of rows) {
    const key = keyOf(row.text)
    const prior = distinct.get(key)
    if (!prior || (prior.source !== 'manual' && (row.source === 'manual' ||
        (row.kind === 'decision' && prior.kind !== 'decision')))) distinct.set(key, row)
  }
  return [...distinct.values()]
}

export async function chronicleFiles(dir) {
  try { return (await readdir(dir)).filter(name => dailyName.test(name)).sort().reverse() }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

export async function chronicleArchives(dir) {
  try {
    return (await readdir(join(dir, '_staging', '_distilled')))
      .filter(name => /^\d{4}-\d\d-\d\d\.\d{6,12}\.md$/.test(name))
  } catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

export async function readMilestones(dir, { month, project, source, query, offset } = {}) {
  const [files, archived] = await Promise.all([chronicleFiles(dir), chronicleArchives(dir)])
  const months = [...new Set(files.map(name => name.slice(0, 7)))]
  const start = /^\d{4}-\d\d$/.test(month || '') ? month : ''
  const needle = keyOf(String(query || '').slice(0, 200))
  const filtered = []
  for (const name of files) {
    if (start && !name.startsWith(start)) continue
    const text = await readFile(join(dir, name), 'utf8')
    for (const row of readMilestoneDay(name.slice(0, 10), text, archived).sort((a, b) => b.at - a.at)) {
      if ((project && !row.projects.includes(project)) || (source && row.source !== source) ||
          (needle && !keyOf(row.text).includes(needle))) continue
      filtered.push(row)
    }
  }
  const from = Math.max(0, Math.trunc(Number(offset)) || 0)
  return { months, projects: [...projects.map(([name]) => name), 'Без проекта'],
    rows: filtered.slice(from, from + 24), next: from + 24 < filtered.length ? from + 24 : null, total: filtered.length }
}
