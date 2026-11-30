import { createHash } from 'node:crypto'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const maxFileBytes = 2 * 1024 * 1024
const maxOutputBytes = 64 * 1024
const maxLines = 400
const hash = input => createHash('sha256').update(input).digest('hex')
const inside = path => path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)

function decodeReceipt(receipt) {
  try {
    if (typeof receipt !== 'string' || receipt.length > 256) return null
    const [scope, first, last] = JSON.parse(Buffer.from(receipt, 'base64url'))
    if (typeof scope !== 'string' || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first) return null
    return { scope, first, last }
  } catch { return null }
}

async function snapshot(path) {
  const file = await open(path, 'r')
  try {
    const before = await file.stat({ bigint: true })
    if (!before.isFile() || before.size > maxFileBytes) throw new Error('Нужен текстовый файл до 2 МиБ')
    const bytes = Buffer.alloc(Number(before.size) + 1)
    let length = 0
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    const after = await file.stat({ bigint: true })
    if (BigInt(length) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs)
      throw new Error('Файл изменился во время чтения. Запроси диапазон заново.')
    return bytes.subarray(0, length)
  } finally { await file.close() }
}

export async function readFileRange({ root, file, first, last, context = null, known = [] }) {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last - first >= maxLines)
    throw new Error(`Укажи диапазон от 1 до ${maxLines} строк за запрос`)
  if (typeof file !== 'string' || !file || (context !== null && (typeof context !== 'string' || !context || context.length > 200)) || !Array.isArray(known) || known.length > 20)
    throw new Error('Некорректный путь, контекст или список подтверждений чтения')
  const base = await realpath(root), target = await realpath(resolve(base, file))
  const name = relative(base, target)
  if (!inside(name) || name.split(sep).some(part => /^(?:_?secrets?|\.git|node_modules|\.env(?:\..*)?)$/i.test(part)))
    throw new Error('Файл за пределами рабочей папки или закрыт для этого инструмента')
  const bytes = await snapshot(target)
  const version = hash(bytes)
  if (bytes.includes(0)) throw new Error('Нужен текстовый файл UTF-8')
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new Error('Нужен текстовый файл UTF-8') }
  const lines = text ? text.split(/\r?\n/) : []
  if (lines.at(-1) === '') lines.pop()
  const end = Math.min(last, lines.length)
  const scope = context ? hash(JSON.stringify([base, name, version, context])) : null
  const covered = scope ? known.map(decodeReceipt).filter(row => row?.scope === scope) : []
  const ranges = []
  let repeatedLines = 0
  for (let line = first; line <= end; line++) {
    if (covered.some(row => row.first <= line && line <= row.last)) { repeatedLines++; continue }
    let range = ranges.at(-1)
    if (!range || range.last !== line - 1) { range = { first: line, last: line, lines: [] }; ranges.push(range) }
    range.last = line
    range.lines.push(lines[line - 1])
  }
  const bytesReturned = Buffer.byteLength(JSON.stringify(ranges)) - Buffer.byteLength('[]')
  if (bytesReturned > maxOutputBytes) throw new Error('Фрагмент больше 64 КиБ. Сократи диапазон или прочитай длинную строку обычным инструментом.')
  const receipt = scope && end >= first ? Buffer.from(JSON.stringify([scope, first, end])).toString('base64url') : null
  return { file: name.split(sep).join('/'), version, totalLines: lines.length, ranges, bytesReturned, repeatedLines, receipt }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ options: { context: { type: 'string' }, known: { type: 'string', multiple: true } }, allowPositionals: true })
    if (positionals.length !== 3) throw new Error('node read-file-range.mjs файл первая_строка последняя_строка [--context ID] [--known подтверждение]')
    const [file, first, last] = positionals
    console.log(JSON.stringify(await readFileRange({ root: process.cwd(), file, first: Number(first), last: Number(last), context: values.context, known: values.known })))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
