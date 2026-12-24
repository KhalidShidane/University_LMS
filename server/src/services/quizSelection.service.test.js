import test from 'node:test'
import assert from 'node:assert/strict'
import { Types } from 'mongoose'
import { allocateQuestions, distinctCapacity, setKey, toQuestionSet } from './quizSelection.service.js'

function bank({ mc = 0, tf = 0, sa = 0 } = {}) {
  const make = (type, count) => Array.from({ length: count }, (_, index) => ({ _id: new Types.ObjectId(), questionType: type, order: index, points: 1, options: type === 'multiple_choice' ? ['a', 'b', 'c', 'd'] : type === 'true_false' ? ['True', 'False'] : [] }))
  return [...make('multiple_choice', mc), ...make('true_false', tf), ...make('short_answer', sa)]
}
const quizWith = (questions, counts) => ({ _id: new Types.ObjectId(), questions, selection: counts ? { enabled: true, counts } : { enabled: false } })
const ids = (allocation) => allocation.map(({ question }) => String(question._id))

test('students share no question while the bank is large enough', () => {
  const quiz = quizWith(bank({ mc: 400, tf: 80 }), { multiple_choice: 10, true_false: 2 })
  assert.equal(distinctCapacity(quiz), 40)
  const seen = new Set()
  for (let slot = 0; slot < 40; slot += 1) {
    const allocation = allocateQuestions(quiz, slot, { seed: 'fixed' })
    assert.equal(allocation.length, 12)
    assert.equal(allocation.filter(({ question }) => question.questionType === 'multiple_choice').length, 10)
    for (const id of ids(allocation)) { assert.equal(seen.has(id), false, `question reused at slot ${slot}`); seen.add(id) }
    assert.equal(allocation.some(({ shared }) => shared), false)
  }
})

test('a small bank spreads questions evenly and never repeats a whole set', () => {
  const quiz = quizWith(bank({ mc: 20 }), { multiple_choice: 10 })
  const usage = new Map()
  const keys = new Set()
  for (let slot = 0; slot < 30; slot += 1) {
    const allocation = allocateQuestions(quiz, slot, { seed: 'fixed' })
    assert.equal(new Set(ids(allocation)).size, 10)
    for (const id of ids(allocation)) usage.set(id, (usage.get(id) || 0) + 1)
    keys.add(setKey(ids(allocation)))
    // The first two students fit in the bank; from the third on, questions are reused.
    assert.equal(allocation.some(({ shared }) => shared), slot >= 2)
  }
  assert.equal(keys.size, 30)
  const counts = [...usage.values()]
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, `uneven usage ${Math.min(...counts)}..${Math.max(...counts)}`)
})

test('the same student number gets the same questions for the same seed', () => {
  const quiz = quizWith(bank({ mc: 50 }), { multiple_choice: 5 })
  assert.deepEqual(ids(allocateQuestions(quiz, 3, { seed: 's' })).sort(), ids(allocateQuestions(quiz, 3, { seed: 's' })).sort())
  assert.notDeepEqual(ids(allocateQuestions(quiz, 3, { seed: 's' })).sort(), ids(allocateQuestions(quiz, 3, { seed: 'other' })).sort())
})

test('excluded questions are avoided while others remain, and kept questions stay', () => {
  const quiz = quizWith(bank({ mc: 30 }), { multiple_choice: 10 })
  const first = ids(allocateQuestions(quiz, 0, { seed: 'x' }))
  const fresh = ids(allocateQuestions(quiz, 0, { seed: 'x', exclude: new Set(first) }))
  assert.equal(fresh.filter((id) => first.includes(id)).length, 0)
  const mixed = ids(allocateQuestions(quiz, 0, { seed: 'x', exclude: new Set(first), keep: first.slice(0, 5) }))
  assert.equal(mixed.length, 10)
  assert.equal(mixed.filter((id) => first.includes(id)).length, 5)
})

test('without a bank every student gets every question, shuffled from the second student on', () => {
  const questions = bank({ mc: 6, tf: 2, sa: 1 })
  const quiz = quizWith(questions)
  const first = allocateQuestions(quiz, 0)
  assert.equal(first.length, 9)
  assert.equal(first.some(({ shared }) => shared), false)
  const second = allocateQuestions(quiz, 1)
  assert.equal(second.length, 9)
  assert.ok(second.every(({ shared }) => shared))
  const set = toQuestionSet(second)
  const multipleChoice = set.filter((entry, index) => second[index].question.questionType === 'multiple_choice')
  assert.ok(multipleChoice.every((entry) => entry.optionOrder?.length === 4 && [...entry.optionOrder].sort().join() === '0,1,2,3'))
  assert.ok(set.filter((entry, index) => second[index].question.questionType !== 'multiple_choice').every((entry) => !entry.optionOrder))
  assert.equal(toQuestionSet(first).some((entry) => entry.optionOrder), false)
})
