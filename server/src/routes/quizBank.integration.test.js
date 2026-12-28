import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import app from '../app.js'
import { connectDatabase, disconnectDatabase } from '../config/db.js'
import User from '../models/User.js'
import Faculty from '../models/Faculty.js'
import Department from '../models/Department.js'
import Class from '../models/Class.js'
import Quiz from '../models/Quiz.js'
import QuizAttempt from '../models/QuizAttempt.js'
import { hashPassword } from '../services/password.service.js'

test('question banks give each student their own questions, count leaves, and let teachers reopen', {
  skip: !process.env.MONGODB_TEST_URI && 'Set MONGODB_TEST_URI to run isolated quiz bank integration checks',
}, async () => {
  const testUri = new URL(process.env.MONGODB_TEST_URI)
  testUri.pathname = `/university_lms_quiz_bank_test_${process.pid}_${Date.now()}`
  const previousSecret = process.env.JWT_SECRET
  const previousNodeEnv = process.env.NODE_ENV
  process.env.JWT_SECRET = 'quiz-bank-isolated-test-secret-do-not-use-in-production'
  process.env.NODE_ENV = 'test'
  const server = app.listen(0)

  try {
    await new Promise((resolve) => server.once('listening', resolve))
    await connectDatabase({ uri: testUri.toString(), attempts: 1, serverSelectionTimeoutMS: 2500 })
    await Promise.all([User.init(), Faculty.init(), Department.init(), Class.init(), Quiz.init(), QuizAttempt.init()])
    const suffix = `${process.pid % 10000}${Date.now().toString().slice(-6)}`
    const faculty = await Faculty.create({ name: 'Bank Faculty', code: `BF${suffix}` })
    const department = await Department.create({ name: 'Bank Department', code: `BD${suffix}`, faculty: faculty._id })
    const classOne = await Class.create({ name: 'Bank Class', classCode: `B1${suffix}`, department: department._id })
    const teacher = await User.create({ fullName: 'Bank Teacher', email: `bank_teacher${suffix}@example.edu`, passwordHash: await hashPassword('TeacherPassword123'), role: 'teacher', department: department._id, assignedClasses: [classOne._id] })
    const students = await Promise.all([0, 1, 2].map(async (index) => User.create({ fullName: `Bank Student ${index}`, email: `bank_student${index}_${suffix}@example.edu`, passwordHash: await hashPassword('StudentPassword123'), role: 'student', studentId: `B${index}${suffix}`, department: department._id, class: classOne._id })))

    const base = `http://127.0.0.1:${server.address().port}/api`
    const request = (path, options = {}) => fetch(`${base}${path}`, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } })
    const login = async (email, password) => {
      const response = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
      assert.equal(response.status, 200)
      return response.headers.get('set-cookie').split(';')[0]
    }
    const teacherCookie = await login(teacher.email, 'TeacherPassword123')
    const studentCookies = await Promise.all(students.map((student) => login(student.email, 'StudentPassword123')))
    const asTeacher = (path, options = {}) => request(path, { ...options, headers: { cookie: teacherCookie, ...(options.headers || {}) } })
    const asStudent = (index, path, options = {}) => request(path, { ...options, headers: { cookie: studentCookies[index], ...(options.headers || {}) } })

    const template = await asTeacher('/teacher/quizzes/templates/multiple_choice')
    assert.equal(template.status, 200)
    assert.match(template.headers.get('content-type'), /spreadsheetml/)
    assert.equal((await asTeacher('/teacher/quizzes/templates/essay')).status, 404)

    // 30 multiple choice and 6 true / false; each student gets 10 + 2, so the bank covers 3 students.
    const questions = [
      ...Array.from({ length: 30 }, (_, index) => ({ questionType: 'multiple_choice', questionText: `MC ${index}`, options: [`right ${index}`, 'wrong a', 'wrong b', 'wrong c'], correctAnswer: 0, marks: 9 })),
      ...Array.from({ length: 6 }, (_, index) => ({ questionType: 'true_false', questionText: `TF ${index}`, correctAnswer: true })),
    ]
    const create = await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({
      title: 'Bank quiz', classId: classOne._id, durationMinutes: 20, status: 'published', startDate: new Date(Date.now() - 60_000).toISOString(),
      questions, selection: { enabled: true, counts: { multiple_choice: 10, true_false: 2, short_answer: 0 }, marks: { multiple_choice: 2, true_false: 1, short_answer: 1 } }, lockdown: true, maxWarnings: 2,
    }) })
    assert.equal(create.status, 201)
    const quiz = (await create.json()).quiz
    assert.equal(quiz.totalMarks, 22)
    assert.equal(quiz.selection.distinctStudents, 3)
    assert.equal(quiz.selectionSeed, undefined)

    const tooMany = await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({ title: 'Too many', classId: classOne._id, durationMinutes: 5, questions: questions.slice(0, 3), selection: { enabled: true, counts: { multiple_choice: 5 } } }) })
    assert.equal(tooMany.status, 400)

    const listed = (await (await asStudent(0, '/student/quizzes')).json()).quizzes
    assert.equal(listed[0].questions, undefined)
    assert.equal(listed[0].questionCount, 12)
    assert.equal(listed[0].lockdown, true)
    assert.equal((await (await asStudent(0, `/student/quizzes/${quiz._id}`)).json()).quiz.questions, undefined)

    // All three students start at the same moment: no question is shared.
    const started = await Promise.all([0, 1, 2].map(async (index) => (await asStudent(index, `/student/quizzes/${quiz._id}/start`, { method: 'POST' })).json()))
    const sets = started.map((item) => item.quiz.questions.map((question) => question.id))
    for (const set of sets) assert.equal(set.length, 12)
    assert.equal(new Set(sets.flat()).size, 36)
    assert.ok(started.every((item) => item.quiz.totalMarks === 22 && item.attempt.maxScore === 22))
    assert.ok(started.every((item) => item.quiz.questions.every((question) => !('correctOption' in question))))
    assert.equal(started[0].attempt.lockdown.warningsLeft, 2)

    // Student 0 answers every question with the option text that starts with "right" / True.
    const answers = started[0].quiz.questions.map((question) => question.questionType === 'true_false'
      ? { questionId: question.id, selectedOption: 0 }
      : { questionId: question.id, selectedOption: question.options.findIndex((option) => option.startsWith('right')) })
    assert.equal((await asStudent(0, `/student/attempts/${started[0].attempt.id}/answers`, { method: 'PUT', body: JSON.stringify({ answers }) })).status, 200)
    // Answers for another student's question are refused.
    assert.equal((await asStudent(0, `/student/attempts/${started[0].attempt.id}/answers`, { method: 'PUT', body: JSON.stringify({ answers: [{ questionId: sets[1][0], selectedOption: 0 }] }) })).status, 400)

    // Leaving: two warnings, then the third leave submits the attempt.
    const leave = async (reason) => (await asStudent(0, `/student/attempts/${started[0].attempt.id}/leave`, { method: 'POST', body: JSON.stringify({ reason }) })).json()
    const first = await leave('tab_hidden')
    assert.equal(first.counted, true)
    assert.equal(first.attempt.lockdown.warningsLeft, 1)
    assert.equal((await leave('window_blur')).counted, false, 'events of one departure count once')
    await QuizAttempt.updateOne({ _id: started[0].attempt.id }, { $set: { lastLeaveAt: new Date(Date.now() - 10_000) } })
    assert.equal((await leave('fullscreen_exit')).attempt.lockdown.warningsLeft, 0)
    await QuizAttempt.updateOne({ _id: started[0].attempt.id }, { $set: { lastLeaveAt: new Date(Date.now() - 10_000) } })
    const last = await leave('exit_button')
    assert.equal(last.submitted, true)
    let stored = await QuizAttempt.findById(started[0].attempt.id).lean()
    assert.equal(stored.status, 'auto_submitted')
    assert.equal(stored.autoSubmitReason, 'leaves')
    assert.equal(stored.score, 22)
    assert.ok(stored.remainingMs > 60_000)

    const attemptsList = (await (await asTeacher(`/teacher/quizzes/${quiz._id}/attempts`)).json()).attempts
    const listedAttempt = attemptsList.find((item) => item.id === started[0].attempt.id)
    assert.equal(listedAttempt.leaves.length, 3)
    assert.equal(listedAttempt.questionIds.length, 12)

    // Teacher lets the student continue: same questions and answers, warnings reset.
    const resumed = await asTeacher(`/teacher/attempts/${started[0].attempt.id}/reopen`, { method: 'POST', body: JSON.stringify({ mode: 'continue' }) })
    assert.equal(resumed.status, 200)
    const again = await (await asStudent(0, `/student/quizzes/${quiz._id}/attempt`)).json()
    assert.equal(again.attempt.status, 'in_progress')
    assert.equal(again.attempt.lockdown.warningsLeft, 2)
    assert.deepEqual(again.quiz.questions.map((question) => question.id), sets[0])
    assert.equal(again.attempt.answers.length, 12)
    assert.equal((await asTeacher(`/teacher/attempts/${started[0].attempt.id}/reopen`, { method: 'POST', body: JSON.stringify({ mode: 'continue' }) })).status, 409)

    // Submit, then restart with new questions: none of the earlier questions come back.
    assert.equal((await asStudent(0, `/student/attempts/${started[0].attempt.id}/submit`, { method: 'POST' })).status, 200)
    const restarted = await asTeacher(`/teacher/attempts/${started[0].attempt.id}/reopen`, { method: 'POST', body: JSON.stringify({ mode: 'restart_new' }) })
    assert.equal(restarted.status, 200)
    const fresh = await (await asStudent(0, `/student/quizzes/${quiz._id}/attempt`)).json()
    assert.equal(fresh.quiz.questions.length, 12)
    assert.equal(fresh.quiz.questions.filter((question) => sets[0].includes(question.id)).length, 0)
    assert.equal(fresh.attempt.answers.length, 0)
    stored = await QuizAttempt.findById(started[0].attempt.id).lean()
    assert.equal(stored.reopens.length, 2)

    // A mixed restart keeps about half of the previous questions.
    assert.equal((await asStudent(0, `/student/attempts/${started[0].attempt.id}/submit`, { method: 'POST' })).status, 200)
    const previous = fresh.quiz.questions.map((question) => question.id)
    assert.equal((await asTeacher(`/teacher/attempts/${started[0].attempt.id}/reopen`, { method: 'POST', body: JSON.stringify({ mode: 'restart_mix' }) })).status, 200)
    const mixed = await (await asStudent(0, `/student/quizzes/${quiz._id}/attempt`)).json()
    assert.equal(mixed.quiz.questions.filter((question) => previous.includes(question.id)).length, 6)

    // A quiz that waits for the teacher: visible to students, but it cannot be started until opened.
    const waitingCreate = await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({ title: 'Wait for me', classId: classOne._id, durationMinutes: 5, status: 'published', startDate: new Date(Date.now() - 60_000).toISOString(), waitForTeacher: true, questions: questions.slice(0, 3) }) })
    assert.equal(waitingCreate.status, 201)
    const waiting = (await waitingCreate.json()).quiz
    assert.equal(waiting.isOpen, false)
    const seen = (await (await asStudent(1, '/student/quizzes')).json()).quizzes.find((item) => item._id === waiting._id)
    assert.equal(seen.isOpen, false)
    assert.equal((await asStudent(1, `/student/quizzes/${waiting._id}/start`, { method: 'POST' })).status, 403)
    const opened = await asTeacher(`/teacher/quizzes/${waiting._id}/open`, { method: 'PATCH', body: JSON.stringify({ open: true }) })
    assert.equal(opened.status, 200)
    assert.equal((await opened.json()).quiz.isOpen, true)
    assert.equal((await asStudent(1, `/student/quizzes/${waiting._id}/start`, { method: 'POST' })).status, 201)
    assert.equal((await asTeacher(`/teacher/quizzes/${waiting._id}/open`, { method: 'PATCH', body: JSON.stringify({ open: false }) })).status, 200)
    assert.equal((await asStudent(2, `/student/quizzes/${waiting._id}/start`, { method: 'POST' })).status, 403)
    // A student already in the quiz can still continue after new starts are stopped.
    assert.equal((await asStudent(1, `/student/quizzes/${waiting._id}/start`, { method: 'POST' })).status, 200)

    // Instant review: right after submitting, the student sees the score and which answers were right.
    const instant = (await (await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({ title: 'Instant', classId: classOne._id, durationMinutes: 5, status: 'published', startDate: new Date(Date.now() - 60_000).toISOString(), instantReview: true, questions: [
      { questionType: 'multiple_choice', questionText: 'Pick right', options: ['right', 'wrong', 'other'], correctAnswer: 0, marks: 2 },
      { questionType: 'true_false', questionText: 'Sky is blue', correctAnswer: true, marks: 1 },
      { questionType: 'short_answer', questionText: 'Explain', marks: 3 },
    ] }) })).json()).quiz
    const instantStart = await (await asStudent(2, `/student/quizzes/${instant._id}/start`, { method: 'POST' })).json()
    const byText = Object.fromEntries(instantStart.quiz.questions.map((question) => [question.questionText, question]))
    const instantAnswers = [
      { questionId: byText['Pick right'].id, selectedOption: byText['Pick right'].options.indexOf('wrong') },
      { questionId: byText['Sky is blue'].id, selectedOption: byText['Sky is blue'].options.indexOf('True') },
      { questionId: byText.Explain.id, textAnswer: 'Because' },
    ]
    assert.equal((await asStudent(2, `/student/attempts/${instantStart.attempt.id}/answers`, { method: 'PUT', body: JSON.stringify({ answers: instantAnswers }) })).status, 200)
    // Not before the attempt is finished.
    assert.equal((await asStudent(2, `/student/attempts/${instantStart.attempt.id}/review`)).status, 409)
    const instantSubmit = await (await asStudent(2, `/student/attempts/${instantStart.attempt.id}/submit`, { method: 'POST' })).json()
    assert.equal(instantSubmit.detailsReleased, true)
    const instantReview = await (await asStudent(2, `/student/attempts/${instantStart.attempt.id}/review`)).json()
    assert.equal(instantReview.scoreReleased, true)
    assert.equal(instantReview.detailsReleased, true)
    assert.equal(instantReview.attempt.score, 1)
    assert.equal(instantReview.pendingGrading, 1)
    const reviewed = Object.fromEntries(instantReview.questions.map((question) => [question.questionText, question]))
    assert.equal(reviewed['Pick right'].result, 'wrong')
    assert.equal(reviewed['Pick right'].options[reviewed['Pick right'].correctOption], 'right')
    assert.equal(reviewed['Sky is blue'].result, 'correct')
    assert.equal(reviewed.Explain.result, 'pending')

    // Submitted by the system for leaving: no review of the questions, even with instant review on.
    const leaver = await (await asStudent(1, `/student/quizzes/${instant._id}/start`, { method: 'POST' })).json()
    for (let i = 0; i < 3; i += 1) {
      await asStudent(1, `/student/attempts/${leaver.attempt.id}/leave`, { method: 'POST', body: JSON.stringify({ reason: 'tab_hidden' }) })
      await new Promise((resolve) => { setTimeout(resolve, 3100) })
    }
    assert.equal((await asStudent(1, `/student/attempts/${leaver.attempt.id}/review`)).status, 403)

    // Scheduled quiz: it cannot start before its open time.
    const later = (await (await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({ title: 'Later', classId: classOne._id, durationMinutes: 30, status: 'published', startDate: new Date(Date.now() + 3_600_000).toISOString(), endDate: new Date(Date.now() + 5_400_000).toISOString(), questions: [{ questionType: 'true_false', questionText: 'Later?', correctAnswer: true, marks: 1 }] }) })).json()).quiz
    assert.equal((await asStudent(2, `/student/quizzes/${later._id}/start`, { method: 'POST' })).status, 403)

    // Before the close time a student who finished sees the score only; the review opens for everyone at the close time.
    const closesAt = Date.now() + 4000
    const timed = (await (await asTeacher('/teacher/quizzes', { method: 'POST', body: JSON.stringify({ title: 'Timed', classId: classOne._id, durationMinutes: 5, status: 'published', instantReview: true, startDate: new Date(Date.now() - 60_000).toISOString(), endDate: new Date(closesAt).toISOString(), questions: [{ questionType: 'true_false', questionText: 'Water is wet', correctAnswer: true, marks: 2 }] }) })).json()).quiz
    const timedStart = await (await asStudent(2, `/student/quizzes/${timed._id}/start`, { method: 'POST' })).json()
    const timedQuestion = timedStart.quiz.questions[0]
    await asStudent(2, `/student/attempts/${timedStart.attempt.id}/answers`, { method: 'PUT', body: JSON.stringify({ answers: [{ questionId: timedQuestion.id, selectedOption: timedQuestion.options.indexOf('True') }] }) })
    const timedSubmit = await (await asStudent(2, `/student/attempts/${timedStart.attempt.id}/submit`, { method: 'POST' })).json()
    assert.equal(timedSubmit.reviewOpen, false)
    assert.equal(timedSubmit.detailsReleased, false)
    assert.equal(timedSubmit.attempt.score, 2)
    const early = await (await asStudent(2, `/student/attempts/${timedStart.attempt.id}/result`)).json()
    assert.equal(early.result.score, 2)
    assert.deepEqual(early.result.questions, [])
    assert.equal((await asStudent(2, `/student/attempts/${timedStart.attempt.id}/review`)).status, 403)
    const timedListed = (await (await asStudent(2, "/student/quizzes")).json()).quizzes.find((quiz) => quiz._id === timed._id)
    assert.equal(timedListed.attempt.reviewOpen, false)
    await new Promise((resolve) => { setTimeout(resolve, Math.max(0, closesAt - Date.now()) + 300) })
    const afterEnd = await asStudent(2, `/student/attempts/${timedStart.attempt.id}/review`)
    assert.equal(afterEnd.status, 200)
    const afterReview = await afterEnd.json()
    assert.equal(afterReview.detailsReleased, true)
    assert.equal(afterReview.questions[0].result, 'correct')

    // Past its close time the quiz shows as closed; the teacher can reopen it until a new close time.
    const teacherList = (await (await asTeacher('/teacher/quizzes')).json()).quizzes
    assert.equal(teacherList.find((quiz) => quiz._id === timed._id).status, 'closed')
    assert.equal((await asTeacher(`/teacher/quizzes/${timed._id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'published', endDate: new Date(Date.now() - 1000).toISOString() }) })).status, 400)
    const reopened = await asTeacher(`/teacher/quizzes/${timed._id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'published', endDate: new Date(Date.now() + 600_000).toISOString() }) })
    assert.equal(reopened.status, 200)
    const reopenedQuiz = (await reopened.json()).quiz
    assert.equal(reopenedQuiz.status, 'published')
    assert.ok(new Date(reopenedQuiz.endDate) > new Date())

    // Closed again, the teacher opens it for one student only; the others stay shut out.
    assert.equal((await asTeacher(`/teacher/quizzes/${timed._id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'closed' }) })).status, 200)
    assert.equal((await asStudent(0, `/student/quizzes/${timed._id}/start`, { method: 'POST' })).status, 403)
    const extendPath = `/teacher/quizzes/${timed._id}/extensions`
    assert.equal((await asTeacher(extendPath, { method: 'POST', body: JSON.stringify({ studentIds: [String(students[0]._id)], until: new Date(Date.now() - 1000).toISOString() }) })).status, 400)
    const until = new Date(Date.now() + 10 * 60_000)
    const extended = await asTeacher(extendPath, { method: 'POST', body: JSON.stringify({ studentIds: [String(students[0]._id)], until: until.toISOString() }) })
    assert.equal(extended.status, 200)
    assert.equal((await extended.json()).extensions.length, 1)
    const forOpened = (await (await asStudent(0, '/student/quizzes')).json()).quizzes.find((quiz) => quiz._id === timed._id)
    const forOthers = (await (await asStudent(1, '/student/quizzes')).json()).quizzes.find((quiz) => quiz._id === timed._id)
    assert.equal(forOpened.status, 'published')
    assert.equal(new Date(forOpened.extendedUntil).getTime(), until.getTime())
    assert.equal(forOthers.status, 'closed')
    assert.equal(forOthers.extensions, undefined)
    assert.equal((await asStudent(1, `/student/quizzes/${timed._id}/start`, { method: 'POST' })).status, 403)
    const extendedStart = await asStudent(0, `/student/quizzes/${timed._id}/start`, { method: 'POST' })
    assert.equal(extendedStart.status, 201)
    assert.ok(new Date((await extendedStart.json()).attempt.endsAt) <= until)
    // While that student still has time, the others' review stays shut so answers cannot be passed on.
    assert.equal((await (await asStudent(2, '/student/quizzes')).json()).quizzes.find((quiz) => quiz._id === timed._id).attempt.reviewOpen, false)
    assert.equal((await asTeacher(extendPath, { method: 'POST', body: JSON.stringify({ studentIds: [String(students[0]._id)], until: null }) })).status, 200)
    assert.equal((await (await asStudent(0, '/student/quizzes')).json()).quizzes.find((quiz) => quiz._id === timed._id).status, 'closed')
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await disconnectDatabase()
    process.env.JWT_SECRET = previousSecret
    process.env.NODE_ENV = previousNodeEnv
  }
})
