import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const repoPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i
const reviewHeading = '## Очередь изучения GitHub'
const clean = value => String(value ?? '').replace(/^\s*`|`\s*$/g, '').trim()
const cleanCategory = value => clean(value).replace(/^[^\p{L}\p{N}]+/u, '') || 'Репозитории'

function repoName(cell) {
  const link = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?=[/#?\s)]|$)/i.exec(cell)
  const name = clean(link?.[1] ?? cell).replace(/\.git$/i, '')
  return repoPattern.test(name) ? name : null
}

function tables(markdown) {
  let category = '', headings = []
  const rows = []
  for (const line of markdown.split(/\r?\n/)) {
    if (/^#{1,3} /.test(line)) { category = line.replace(/^#+\s+/, ''); headings = [] }
    if (!line.startsWith('|')) {
      const reference = /\[[^\]]+\]\((https:\/\/github\.com\/[^)]+)\)\s*(.+)/i.exec(line)
      const name = reference && repoName(reference[1])
      if (name) rows.push({ name, category, description: reference[2].replace(/^\s*[—–-]\s*/, '') })
      continue
    }
    const cells = line.trim().split('|').slice(1, -1).map(clean)
    if (/^репо/i.test(cells[0])) { headings = cells; continue }
    const name = repoName(cells[0])
    if (!name) continue
    const description = cells[headings.findIndex(cell => /что это|что делает|описание|назначение|что взяли/i.test(cell))]
    const rowCategory = cells[headings.findIndex(cell => /^категория$/i.test(cell))]
    rows.push({ name, category: rowCategory || category || 'Репозитории', description: description || cells[1], state: cells[headings.findIndex(cell => /^статус$/i.test(cell))] })
  }
  return rows
}

export async function readGithubCatalog(repo) {
  const read = (...path) => readFile(join(repo, ...path), 'utf8')
  const [catalog, index, plan] = await Promise.all([
    read('memory', '3. Resources', 'Tools', 'Репозитории', 'REPOS_CATALOG.md'),
    read('memory', '_meta', 'repos_found.json'),
    read('задачи', 'instrumenty-iz-vhodyashchih-plan-testov', 'задача.md'),
  ])
  const entries = new Map()
  for (const item of [...tables(catalog), ...JSON.parse(index)]) {
    const name = repoName(item.name || '')
    if (!name) continue
    const key = name.toLowerCase()
    const previous = entries.get(key)
    entries.set(key, { name: previous?.name || name,
      category: previous?.category || cleanCategory(item.category),
      description: previous?.description || item.description || '', state: previous?.state || item.state || '' })
  }
  const queue = plan.split(reviewHeading)[1]?.split(/^## /m)[0] || ''
  const downloaded = plan.split(/^## Б\. Уже скачанные репозитории — изучить.*$/m)[1]?.split(/^#{2,3} /m)[0] || ''
  for (const line of downloaded.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue
    const [, names, , , description] = line.split('|').map(clean)
    for (const cell of names.split(',')) {
      const name = repoName(cell)
      if (!name) continue
      const key = name.toLowerCase()
      const entry = entries.get(key) || { name, category: 'Скачанные репозитории', description }
      entries.set(key, { ...entry, study: true, state: 'Изучить' })
    }
  }
  for (const item of tables(queue)) {
    const key = item.name.toLowerCase()
    const value = entries.get(key) || { name: item.name, category: 'Из входящих', description: item.description || '' }
    entries.set(key, { ...value, study: item.state === 'Изучить', state: item.state || value.state || '' })
  }
  return [...entries.values()].sort((a, b) => Number(!!b.study) - Number(!!a.study) || a.name.localeCompare(b.name, 'en'))
}
