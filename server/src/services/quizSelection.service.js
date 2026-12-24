import { createHash, randomInt } from 'node:crypto'

// Picks each student's own questions from a quiz's question bank.
//
// Every question type has a fixed, seeded shuffle of its questions (one shuffle per "cycle").
// Student number k takes the next `count` questions of that shuffle, starting at slot k * count.
// Students get k from an atomic counter, so students who start at the same moment never get
// the same slots: while the bank has enough questions, no two students share a question.
// Once a type runs out, the next cycle uses a different shuffle, so questions come back
// evenly (least used first) and whole sets do not repeat.

export const questionTypes = ['multiple_choice', 'true_false', 'short_answer']

function seededRandom(text) {
  const digest = createHash('sha256').update(text).digest()
  let state = digest.readUInt32LE(0) || 0x9e3779b9
  // mulberry32: small, fast, and good enough for shuffling question order.
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffleWith(items, random) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}

/** Shuffles with crypto randomness; used for the order a student sees. */
export function shuffle(items) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = randomInt(index + 1)
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}

const byOrder = (a, b) => (Number(a.order || 0) - Number(b.order || 0)) || String(a._id).localeCompare(String(b._id))

/** Questions of the bank grouped by type, each group in the teacher's order. */
export function bankByType(questions) {
  const groups = Object.fromEntries(questionTypes.map((type) => [type, []]))
  for (const question of [...questions].sort(byOrder)) groups[question.questionType || 'multiple_choice']?.push(question)
  return groups
}

/** How many questions of each type one student receives. */
export function countsFor(quiz) {
  const bank = bankByType(quiz.questions || [])
  const selection = quiz.selection || {}
  return Object.fromEntries(questionTypes.map((type) => {
    const available = bank[type].length
    if (!selection.enabled) return [type, available]
    return [type, Math.min(available, Math.max(0, Number(selection.counts?.[type]) || 0))]
  }))
}

/** Students that can start before any question has to be shared (Infinity when nothing is drawn). */
export function distinctCapacity(quiz) {
  const bank = bankByType(quiz.questions || [])
  const counts = countsFor(quiz)
  const limits = questionTypes.filter((type) => counts[type] > 0).map((type) => Math.floor(bank[type].length / counts[type]))
  return limits.length ? Math.min(...limits) : 0
}

/**
 * Chooses the questions for student number `slot`.
 * exclude: question ids to avoid when possible (a teacher restart with new questions).
 * keep: question ids to keep (a teacher restart that mixes old and new questions).
 * Returns [{ question, shared }] in display order; `shared` is true when another student
 * already received that question, which is when its options are shuffled.
 */
export function allocateQuestions(quiz, slot, { exclude = new Set(), keep = [], seed = String(quiz._id) } = {}) {
  const bank = bankByType(quiz.questions || [])
  const counts = countsFor(quiz)
  const keepIds = new Set(keep.map(String))
  const chosen = []
  for (const type of questionTypes) {
    const pool = bank[type]
    const count = counts[type]
    if (!count || !pool.length) continue
    const picked = []
    const pickedIds = new Set()
    for (const question of pool) {
      if (picked.length >= count) break
      if (keepIds.has(String(question._id))) { picked.push({ question, shared: true }); pickedIds.add(String(question._id)) }
    }
    const cycles = new Map()
    const atSlot = (position) => {
      const cycle = Math.floor(position / pool.length)
      if (!cycles.has(cycle)) cycles.set(cycle, shuffleWith(pool, seededRandom(`${seed}:${type}:${cycle}`)))
      return cycles.get(cycle)[position % pool.length]
    }
    const start = slot * count
    // Two passes: first skip excluded questions, then (if the bank is too small) allow them.
    for (const allowExcluded of [false, true]) {
      for (let position = start; picked.length < count && position < start + pool.length * 3; position += 1) {
        const question = atSlot(position)
        const id = String(question._id)
        if (pickedIds.has(id) || (!allowExcluded && exclude.has(id))) continue
        picked.push({ question, shared: position >= pool.length || exclude.has(id) })
        pickedIds.add(id)
      }
      if (picked.length >= count) break
    }
    chosen.push(...picked)
  }
  const anyShared = chosen.some((item) => item.shared)
  // Unshared sets keep the teacher's order; once questions are shared, order is shuffled too.
  return anyShared ? shuffle(chosen) : chosen.sort((a, b) => byOrder(a.question, b.question))
}

/** Stable key of a question set, to detect two students with exactly the same questions. */
export function setKey(questionIds) {
  return createHash('sha256').update([...questionIds].map(String).sort().join(',')).digest('hex').slice(0, 32)
}

/** Builds the stored question set of an attempt from an allocation. */
export function toQuestionSet(allocation) {
  return allocation.map(({ question, shared }) => {
    const entry = { question: question._id }
    if (shared && question.questionType === 'multiple_choice' && question.options?.length > 1) entry.optionOrder = shuffle(question.options.map((_, index) => index))
    return entry
  })
}
