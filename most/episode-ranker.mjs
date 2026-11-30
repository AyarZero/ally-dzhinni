const GENERAL = new Set(['кнопк', 'стран', 'ответ', 'файла', 'файло', 'файл', 'новый', 'делат', 'проце',
  'вопрос', 'решен', 'нужно', 'время', 'может', 'работ', 'откры', 'закры', 'будет', 'дважд', 'одним', 'модел',
  'провер', 'прави', 'какой', 'нашла', 'получ', 'разны', 'строк', 'показ', 'видно', 'отпра', 'тесто', 'телеф',
  'прило', 'ссылк', 'сообщ', 'верси', 'вмест', 'невер', 'обычн', 'помен', 'скрин', 'смотр', 'нажал', 'вариа'])

const NOISE = new Set(['снова', 'если', 'новом', 'окне', 'возмо', 'реаль', 'добав', 'попад', 'быть', 'может', 'тепер'])
const SYMPTOMS = [
  ['carousel', /карусел|instagram[-_ ]*carousels/u],
  ['keyboard', /клавиатур|экранн[а-я]*\s+клавиш/u],
  ['covered_input', /(?:клавиатур|экранн[а-я]*\s+клавиш).{0,75}(?:перекры|загораж|загора|переста[её]т.{0,6}быть\s+вид)|(?:перекры|загораж|загора)[а-я]*.{0,28}(?:низ|ввод|переписк)/u],
  ['drag', /перетаскива|перетащ|data\s*transfer|drag[- ]*drop/u],
  ['tunnel_address', /(?:туннел|quicktunnel).{0,55}адрес|адрес.{0,50}(?:туннел|quicktunnel)/u],
  ['queue_status', /^(?=.*(?:сообщени[а-я]*.{0,45}очеред|очереди.{0,45}сообщени))(?=.*(?:видим[а-я]*\s+состояни|видно.{0,8}где|статус|фраз|написан))/u],
  ['hide_keyboard', /(?:закры|скры|пряче|убра|спрят)[а-я]*.{0,20}клавиатур|клавиатур[а-я]*.{0,20}(?:закры|скры|пряче|спрят)/u],
  ['viewport_shift', /(?:прыг|скач|уезжа|сдвига|смещ)[а-я]*.{0,12}(?:вверх|вниз)|скачок[а-я]*.{0,12}(?:чат|переписк)/u],
  ['checkpoint', /checkpoint|чекпоинт|контрольн[а-я]*\s+точк|точк[а-я]*.{0,12}(?:обучен|сохран)/u],
  ['disk_full', /не\s+хват[а-я]*\s+мест|мест[а-я]*.{0,16}закончил|диск[а-я]*.{0,24}(?:переполн|забит)/u],
  ['stop_hook', /\bstop\b[-\s]*хук|хук[а-я]*.{0,12}\bstop\b|decision\s*=\s*block/u],
  ['duplicate_reply', /один и тот же ответ|два одинаковых ответа|(?:ответ|отвеч)[а-я]*.{0,12}(?:дважды|дублир)|(?:дубл[а-я]*|дважды).{0,12}(?:ответ|отвеч)/u],
]

function normalize(text) {
  return text.toLowerCase().replaceAll('ё', 'е')
    .replace(/(?:https?:\/\/|file:\/\/)[^\s)»]+/giu, ' ')
    .replace(/\b\d+(?:[.:-]\d+)+\b/g, ' ')
    .replace(/(?<![а-я])апк(?![а-я])/gu, 'apk')
}

function scopes(query) {
  return query.split(/\n{2,}|(?<=[!?])\s+|\.\s+(?=(?:и\s+)?(?:дай|проверь|сделай|вышли|пришли|разберись|добавь|поменяй|объясни|покажи)(?![а-яё]))/iu)
}

function fileDelivery(text) {
  if (/\bapk\b/u.test(text) && /(?:просил|плашк|карточ|скача|вышл|пришл|выда|отда|дай|прикреп)/u.test(text) &&
    !/(?:перетащ|диктов|клавиат|dead|placeholder)/u.test(text)) return 'apk'
  if (/(?:дай|пришли|вышли|прикрепи).{0,25}файл/u.test(text) && /в чат|формате\s+(?:мд|md|pdf)|карточк/u.test(text)) return 'file'
  return ''
}

export function buildLessonRanker(rows, tokenize, { semantic = true } = {}) {
  function words(value) {
    const text = normalize(value)
    const result = tokenize(text).filter(item => !GENERAL.has(item.stem) && (!semantic || !NOISE.has(item.stem)))
    if (semantic) for (const [name, pattern] of SYMPTOMS) {
      if (pattern.test(text)) {
        const key = `symptom_${name}`
        result.push({ stem: key, word: key })
      }
    }
    return result
  }
  const index = rows.map(row => {
    const fault = words(row.sboy)
    const guard = words(row.strazh)
    const all = words(row.sboy + ' ' + row.strazh)
    return { row, fault, guard, all, faultKeys: new Set(fault.map(word => word.stem)),
      guardKeys: new Set(guard.map(word => word.stem)), exact: new Set(all.map(word => word.word)),
      delivery: fileDelivery(normalize(row.sboy + ' ' + row.strazh)),
      generalFile: /(?:и любой файл|файл.*в чат.*карточк)/iu.test(row.strazh),
      chronicle: /летопис|запис[а-я]*.{0,12}хроник/iu.test(row.sboy + ' ' + row.strazh) }
  })
  const frequencies = new Map()
  for (const item of index) {
    for (const term of item.all) frequencies.set(term.stem, (frequencies.get(term.stem) || 0) + 1)
  }
  // A new journal may have only a handful of entries. Its sample is too small to
  // infer that a word is generic just because it appears in the only entry.
  const specificity = stem => Math.log((Math.max(index.length, 25) + 1) / ((frequencies.get(stem) || 0) + 1))

  return function rank(query, method = 'scoped') {
    query = query.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/gu, ' ').replace(/^>\s.*$/gmu, ' ').trim()
    if (semantic && /^\s*(?:продолжи|продолжим|продолжай)\s+(?:работу\s+)?когда\s+лимит[а-я]*\s+(?:обнов|восстанов|сброс)[а-я]*[.?!\s]*$/iu.test(query)) return []
    const parts = (method === 'specificity' ? [query] : scopes(query)).map(text => ({
      words: words(text), delivery: method !== 'specificity' && fileDelivery(normalize(text)),
      chronicle: semantic && /летопис|запис[а-я]*.{0,12}хроник/iu.test(text),
    })).filter(part => part.words.length || part.delivery)
    return index.map(item => {
      let score = 0, delivery = ''
      const evidence = []
      for (const [partIndex, part] of parts.entries()) {
        if (part.chronicle && !item.chronicle) continue
        let partScore = 0, faultHits = 0, repeatedHits = 0
        const matching = part.words.filter(word => item.faultKeys.has(word.stem) || item.guardKeys.has(word.stem))
        if (matching.length >= 2) {
          const weights = matching.map(word => specificity(word.stem) * (word.stem.startsWith('symptom_') ? 1.3 : 1))
          const strong = matching.filter(word => item.faultKeys.has(word.stem))
          const exact = matching.filter(word => item.exact.has(word.word)).length
          let relevance = weights.reduce((sum, weight) => sum + weight, 0) / Math.sqrt(Math.max(part.words.length, 2))
          if (method !== 'specificity') {
            const adjacent = part.words.some((word, pos) => {
              const next = part.words[pos + 1]?.stem
              return item.fault.some((other, j) => other.stem === word.stem && item.fault[j + 1]?.stem === next && next)
            })
            relevance += 0.30 * strong.length + 0.25 * exact + Number(adjacent) * 1.8
          }
          faultHits = strong.length
          repeatedHits = strong.filter(word => item.guardKeys.has(word.stem)).length
          partScore = relevance
        }
        if ((part.delivery === 'apk' && item.delivery === 'apk') || (part.delivery === 'file' && item.generalFile)) {
          delivery = part.delivery
          const recordedFormat = /плашк|карточ|📎/u.test(item.row.strazh)
          if (recordedFormat) partScore = Math.max(partScore, 9)
        }
        score = Math.max(score, partScore)
        if (partScore > 0) evidence.push({ partIndex, score: partScore, faultHits, repeatedHits, hits: matching.map(x => x.stem) })
      }
      return { id: item.row.id, score, delivery, evidence, row: item.row }
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || b.row.date.localeCompare(a.row.date))
  }
}

export const EPISODE_CONFIDENCE_FLOOR = 3.5

export function chooseLessons(ranked, { floor = EPISODE_CONFIDENCE_FLOOR, limit = Infinity, distinct = true,
  adaptive = true, seenIds = new Set() } = {}) {
  if (adaptive) {
    const byPart = new Map()
    for (const item of ranked) for (const evidence of item.evidence) {
      if (!byPart.has(evidence.partIndex)) byPart.set(evidence.partIndex, [])
      byPart.get(evidence.partIndex).push({ ...evidence, item })
    }
    const picked = new Set()
    for (const options of byPart.values()) {
      options.sort((a, b) => b.score - a.score)
      const top = options[0]
      if (top.score < floor) continue
      for (const match of options) {
        if (match.score < Math.max(floor, top.score * 0.94)) break
        if (match.item.delivery || match.faultHits >= 3 ||
            (match.faultHits >= 2 && (match.repeatedHits >= 1 || match.score >= 6.5 ||
              match.hits.some(stem => stem.startsWith('symptom_'))))) {
          picked.add(match.item.id)
        }
      }
    }
    ranked = ranked.filter(item => picked.has(item.id))
  }
  const deliveryCovered = new Set()
  const shown = []
  for (const item of ranked) {
    if (item.score < floor || shown.length >= limit) break
    if (seenIds.has(item.id)) continue
    if (distinct && item.delivery && deliveryCovered.has(item.delivery)) continue
    if (item.delivery) deliveryCovered.add(item.delivery)
    shown.push(item.id)
  }
  return shown
}
