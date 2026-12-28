import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import Quiz from '../models/Quiz.js'
import { closeEndedQuizzes } from './quizAutoClose.service.js'

const testUri = process.env.MONGODB_TEST_URI

test('quizzes past their close time are closed; others are left alone', { skip: !testUri }, async () => {
  await mongoose.connect(testUri.replace(/\/[^/?]*(\?|$)/, '/university_lms_autoclose_test$1'))
  try {
    const collection = Quiz.collection
    await collection.deleteMany({})
    const now = Date.now()
    await collection.insertMany([
      { title: 'Ended', status: 'published', isPublished: true, dueDate: new Date(now - 1000) },
      { title: 'Running', status: 'published', isPublished: true, dueDate: new Date(now + 60_000) },
      { title: 'No end', status: 'published', isPublished: true, dueDate: null },
      { title: 'Draft ended', status: 'draft', isPublished: false, dueDate: new Date(now - 1000) },
    ])
    assert.equal(await closeEndedQuizzes(new Date(now)), 1)
    const byTitle = Object.fromEntries((await collection.find({}).toArray()).map((quiz) => [quiz.title, quiz]))
    assert.equal(byTitle.Ended.status, 'closed')
    assert.equal(byTitle.Ended.isPublished, false)
    assert.equal(byTitle.Running.status, 'published')
    assert.equal(byTitle['No end'].status, 'published')
    assert.equal(byTitle['Draft ended'].status, 'draft')
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
