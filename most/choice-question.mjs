import { randomUUID } from 'node:crypto'

export const CHOICE_QUESTION_RULE = [
  'Показывай кнопки только если без решения пользователя работа не может продолжаться: варианты меняют результат или требуется согласие на опасное действие.',
  'Обычные ответы, пояснения и отчёты заканчивай без кнопок. Рутинное уточнение задавай обычным текстом. Уже принятый выбор не предлагай снова.',
  'Для значимой развилки напиши в финале «Нужен твой ответ» и добавь отдельной строкой <vopros>{"text":"Вопрос с причиной, зачем нужен ответ","options":["Первый ответ","Второй ответ"]}</vopros>. Допустимы 2–4 коротких варианта.',
].join(' ')

export function choiceQuestion(text) {
  const match = /(?:^|\n)<vopros>([^\r\n]{1,1500})<\/vopros>(?=\n|$)/.exec(text)
  if (!match) return null
  let data
  try { data = JSON.parse(match[1]) } catch { return null }
  if (typeof data?.text !== 'string' || !Array.isArray(data.options) || data.options.length < 2 || data.options.length > 4) return null
  const title = data.text.trim()
  const options = data.options.map(option => typeof option === 'string' ? option.trim() : '')
  if (!title || title.length > 400 || options.some(option => !option || option.length > 100) || new Set(options).size !== options.length) return null
  return { text: text.replace(match[0], '').trim(), question: { id: randomUUID(), text: title, options, at: Date.now() } }
}

export function validateChoiceAnswer(data, questions, pending) {
  if (!Object.hasOwn(data, 'questionAnswer')) return null
  const { id, option } = data.questionAnswer ?? {}
  if (!Number.isInteger(option) || typeof id !== 'string' || Object.keys(data).length !== 1) {
    return { status: 400, error: 'Выбери один из вариантов ответа' }
  }
  const question = questions?.find(row => row.id === id)
  if (!question || question.otvechen || pending.has(id)) return { status: 409, error: 'Этот вопрос уже закрыт или ответ отправляется' }
  const selected = question.options?.[option]
  if (typeof selected !== 'string') return { status: 400, error: 'Такого варианта нет' }
  return { question, text: `Ответ на твой вопрос «${question.text}»: ${selected}` }
}
