import test from 'node:test'
import assert from 'node:assert/strict'
import { quizTotalMarks, roundMarks } from './Quiz.js'

const bank = (count) => Array.from({ length: count }, () => ({ questionType: 'multiple_choice', points: 1 }))

test('a total split over the questions adds back up to the total', () => {
  assert.equal(quizTotalMarks({ questions: bank(50), selection: { enabled: true, counts: { multiple_choice: 20 }, marks: { multiple_choice: 12 / 20 } } }), 12)
  assert.equal(quizTotalMarks({ questions: bank(9), selection: { enabled: true, counts: { multiple_choice: 3 }, marks: { multiple_choice: 10 / 3 } } }), 10)
  assert.equal(roundMarks((10 / 3) * 2), 6.67)
})
