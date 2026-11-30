const COMMON = new Set([
  'хотя', 'может', 'быть', 'такое', 'идёт', 'работ', 'прави', 'получ',
  'базе', 'базы', 'выдач', 'проце', 'своём', 'перв',
])

export const LESSON_BASELINE = 'legacy'
export const CONFIDENT_LESSON_POLICY = 'confidence-v2'
export const LESSON_POLICIES = Object.freeze([LESSON_BASELINE, 'hard-v1', 'weighted-v1', CONFIDENT_LESSON_POLICY])
export const ACTIVE_LESSON_POLICY = CONFIDENT_LESSON_POLICY

export function lessonPolicy(value = process.env.DZHINNI_LESSON_POLICY || ACTIVE_LESSON_POLICY) {
  return LESSON_POLICIES.includes(value) ? value : LESSON_BASELINE
}

export function focusLessonPolicy(clean, policy) {
  if (policy === LESSON_BASELINE) return { text: clean, review: false }
  const review = /калибров[а-яё]*[^.!?]{0,80}(?:выдач|подсказ)|процесс[а-яё]*\s+(?:обучен|самообучен)[а-яё]*/iu.test(clean) &&
    /подсказ[а-яё]*|напоминан[а-яё]*|урок[а-яё]*/iu.test(clean)
  const chatKeyboard = /(?:экранн[а-яё]*\s+клавиш|виртуальн[а-яё]*\s+клавиатур)/iu.test(clean) &&
    /чат|переписк/iu.test(clean)
  return { text: chatKeyboard ? clean + ' клавиатура чата' : clean, review }
}

export function scoreLessonHits(hits, policy) {
  const specific = hits.filter(hit => !COMMON.has(hit.stem))
  if (policy === 'hard-v1' || policy === CONFIDENT_LESSON_POLICY) {
    return specific.length < 2 ? 0 : specific.reduce((sum, hit) => sum + hit.points, 0)
  }
  if (hits.length < 2 || (policy === 'weighted-v1' && !specific.length)) return 0
  return hits.reduce((sum, hit) => sum + hit.points * (policy === 'weighted-v1' && COMMON.has(hit.stem) ? 0.2 : 1), 0)
}
