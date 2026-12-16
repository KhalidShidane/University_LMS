import test from 'node:test'
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import mongoose from 'mongoose'
import app from '../app.js'
import { connectDatabase, disconnectDatabase } from '../config/db.js'
import User from '../models/User.js'
import Faculty from '../models/Faculty.js'
import Department from '../models/Department.js'
import Class from '../models/Class.js'
import Course from '../models/Course.js'
import Lesson from '../models/Lesson.js'
import Assignment from '../models/Assignment.js'
import Quiz from '../models/Quiz.js'
import Notification from '../models/Notification.js'
import { hashPassword } from '../services/password.service.js'
import { deleteLessonFiles, lessonFilePath } from '../services/lessonStorage.service.js'
import { assignmentFilePath, removeStoredFile } from '../services/assignmentFiles.service.js'

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')

test('a teacher posts one lesson, assignment or quiz to several classes', {
  skip: !process.env.MONGODB_TEST_URI && 'Set MONGODB_TEST_URI to run isolated post-to-classes checks',
}, async () => {
  const testUri = new URL(process.env.MONGODB_TEST_URI)
  testUri.pathname = `/university_lms_post_test_${process.pid}_${Date.now()}`
  const previous = { NODE_ENV: process.env.NODE_ENV, JWT_SECRET: process.env.JWT_SECRET }
  Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: 'post-isolated-test-secret-0123456789abcdef' })
  const server = app.listen(0)
  try {
    await new Promise((resolve) => server.once('listening', resolve))
    await connectDatabase({ uri: testUri.toString(), attempts: 1, serverSelectionTimeoutMS: 2500 })
    const passwordHash = await hashPassword('Password12345')
    const faculty = await Faculty.create({ name: 'Computing', code: 'FC' })
    const se = await Department.create({ name: 'Software Engineering', code: 'SE', faculty: faculty._id })
    const ds = await Department.create({ name: 'Data Science', code: 'DS', faculty: faculty._id })
    const bse = await Class.create({ name: 'BSE-3', classCode: 'BSE3', department: se._id })
    const bds = await Class.create({ name: 'BDS-3', classCode: 'BDS3', department: ds._id })
    const other = await Class.create({ name: 'Other', classCode: 'OTH', department: ds._id })
    const teacher = await User.create({ fullName: 'Teacher', email: 'teacher@example.edu', passwordHash, role: 'teacher', department: se._id, departments: [se._id, ds._id], assignedClasses: [bse._id, bds._id], emailVerified: true })
    const student = (name, klass, department) => User.create({ fullName: name, email: `${name}@example.edu`, passwordHash, role: 'student', studentId: name, department, class: klass, emailVerified: true })
    const bseStudent = await student('s-bse', bse._id, se._id)
    const bdsStudent = await student('s-bds', bds._id, ds._id)
    const assignment = (klass, department) => ({ teacher: teacher._id, class: klass, department })
    const shared = await Course.create({ name: 'AI', courseCode: 'AI101', class: bse._id, department: se._id, teacher: teacher._id, teachingAssignments: [assignment(bse._id, se._id), assignment(bds._id, ds._id)] })
    const bseOnly = await Course.create({ name: 'Web', courseCode: 'WEB1', class: bse._id, department: se._id, teacher: teacher._id, teachingAssignments: [assignment(bse._id, se._id)] })

    const base = `http://127.0.0.1:${server.address().port}/api`
    const login = async (email) => (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Password12345' }) })).headers.get('set-cookie').split(';')[0]
    const cookies = { teacher: await login(teacher.email), bse: await login(bseStudent.email), bds: await login(bdsStudent.email) }
    const call = async (who, method, path, body) => {
      const form = body instanceof FormData
      const response = await fetch(`${base}${path}`, { method, headers: { cookie: cookies[who], ...(form ? {} : { 'content-type': 'application/json' }) }, body: form ? body : body && JSON.stringify(body) })
      return { status: response.status, data: await response.json() }
    }
    const pdfForm = () => { const form = new FormData(); form.append('files', new Blob([PDF], { type: 'application/pdf' }), 'week1.pdf'); return form }
    const ids = (...items) => ({ classIds: items.map((item) => String(item._id)) })

    // ---- Lesson of a shared course, with a file
    const lesson = (await call('teacher', 'POST', '/lessons/teacher', { title: 'Week 1', course: shared._id, class: bse._id, status: 'published', isPublished: true, attachments: [{ name: 'site', url: 'https://example.com/' }] })).data.lesson
    assert.equal((await call('teacher', 'POST', `/lessons/teacher/${lesson._id}/materials`, pdfForm())).status, 201)
    assert.equal((await call('bds', 'GET', `/lessons/student`)).data.lessons?.length ?? 0, 0, 'not visible to BDS-3 before posting')

    const posted = await call('teacher', 'POST', `/lessons/teacher/${lesson._id}/classes`, ids(bse, bds))
    assert.equal(posted.status, 201)
    assert.deepEqual([posted.data.posted.length, posted.data.skipped.length], [1, 0], 'its own class is ignored')
    const source = await Lesson.findById(lesson._id).lean()
    const copy = await Lesson.findById(posted.data.posted[0].id).lean()
    assert.equal(String(copy.class), String(bds._id))
    assert.equal(String(copy.course), String(shared._id))
    assert.equal(copy.status, 'published')
    assert.equal(copy.attachments[0].url, 'https://example.com/')
    assert.notEqual(copy.materials[0].storedName, source.materials[0].storedName, 'each copy owns its file')
    assert.deepEqual(await readFile(lessonFilePath(copy.materials[0].storedName)), PDF)
    assert.equal(await Notification.countDocuments({ type: 'new_lesson', relatedEntityId: copy._id }), 1, 'the BDS-3 student is notified')

    const material = (id, item) => fetch(`${base}/lessons/${id}/materials/${item._id}`, { headers: { cookie: cookies.bds } })
    assert.equal((await material(copy._id, copy.materials[0])).status, 200, 'BDS-3 opens its own copy')
    assert.equal((await material(source._id, source.materials[0])).status, 404, 'but not the BSE-3 one')

    const again = await call('teacher', 'POST', `/lessons/teacher/${lesson._id}/classes`, ids(bds))
    assert.deepEqual([again.data.posted.length, again.data.skipped.length], [0, 1], 'posting twice never duplicates')
    const back = await call('teacher', 'POST', `/lessons/teacher/${copy._id}/classes`, ids(bse))
    assert.deepEqual([back.data.posted.length, back.data.skipped.length], [0, 1], 'a copy knows its original')
    assert.equal(await Lesson.countDocuments({}), 2)

    assert.equal((await call('teacher', 'DELETE', `/lessons/teacher/${source._id}`)).status, 200)
    await access(lessonFilePath(copy.materials[0].storedName)) // deleting one copy keeps the other's file

    // ---- Who may post where
    const webLesson = (await call('teacher', 'POST', '/lessons/teacher', { title: 'HTML', course: bseOnly._id, class: bse._id, status: 'published', isPublished: true })).data.lesson
    assert.equal((await call('teacher', 'POST', `/lessons/teacher/${webLesson._id}/classes`, ids(bds))).status, 403, 'BDS-3 does not take this course')
    assert.equal((await call('bse', 'POST', `/lessons/teacher/${webLesson._id}/classes`, ids(bds))).status, 403, 'students cannot post')
    for (const body of [{}, { classIds: [] }, { classIds: ['x'] }, { classIds: [{ $ne: null }] }]) assert.equal((await call('teacher', 'POST', `/lessons/teacher/${webLesson._id}/classes`, body)).status, 400)
    assert.equal(await Lesson.countDocuments({ title: 'HTML' }), 1)

    // ---- Assignment with a file
    const task = (await call('teacher', 'POST', '/teacher/assignments', { title: 'Essay', classId: bse._id, dueDate: new Date(Date.now() + 86400000).toISOString(), totalMarks: 20, status: 'published' })).data.assignment
    assert.equal((await call('teacher', 'POST', `/teacher/assignments/${task._id}/attachments`, pdfForm())).status, 201)
    assert.equal((await call('teacher', 'POST', `/teacher/assignments/${task._id}/classes`, ids(bds, other))).status, 403)
    assert.equal(await Assignment.countDocuments({}), 1, 'one forbidden class stops the whole request')
    assert.equal((await call('teacher', 'POST', `/teacher/assignments/${task._id}/classes`, ids(bds))).status, 201)
    const [taskSource, taskCopy] = await Promise.all([Assignment.findById(task._id).lean(), Assignment.findOne({ class: bds._id }).lean()])
    assert.deepEqual([taskCopy.totalMarks, taskCopy.status, +taskCopy.dueDate], [20, 'published', +taskSource.dueDate])
    assert.notEqual(taskCopy.attachments[0].storedName, taskSource.attachments[0].storedName)
    assert.equal((await call('bds', 'GET', '/student/assignments')).data.assignments.length, 1)

    // ---- Quiz
    const quiz = (await call('teacher', 'POST', '/teacher/quizzes', { title: 'Quiz', classId: bse._id, durationMinutes: 10, status: 'published', questions: [{ questionType: 'multiple_choice', questionText: 'Pick B', options: ['A', 'B'], correctAnswer: 1, marks: 2 }, { questionType: 'true_false', questionText: 'No?', correctAnswer: false, marks: 1 }] })).data.quiz
    assert.equal((await call('teacher', 'POST', `/teacher/quizzes/${quiz._id}/classes`, ids(bds))).status, 201)
    const [quizSource, quizCopy] = await Promise.all([Quiz.findById(quiz._id).lean(), Quiz.findOne({ class: bds._id }).lean()])
    assert.equal(quizCopy.totalMarks, 3)
    assert.deepEqual(quizCopy.questions.map((item) => item.correctOption), [1, 1], 'correct answers are kept')
    assert.notEqual(String(quizCopy.questions[0]._id), String(quizSource.questions[0]._id))
    assert.equal(quizCopy.status, 'published')

    // ---- Status stays in step across the copies, unless one was changed on purpose
    const draft = (await call('teacher', 'POST', '/lessons/teacher', { title: 'Draft', course: shared._id, class: bse._id, status: 'draft' })).data.lesson
    await call('teacher', 'POST', `/lessons/teacher/${draft._id}/classes`, ids(bds))
    const draftCopy = await Lesson.findOne({ title: 'Draft', class: bds._id }).lean()
    assert.equal(await Notification.countDocuments({ relatedEntityId: draftCopy._id }), 0, 'drafts notify nobody')
    const published = await call('teacher', 'PATCH', `/lessons/teacher/${draft._id}/status`, { status: 'published' })
    assert.equal(published.data.copiesUpdated, 1)
    assert.equal((await Lesson.findById(draftCopy._id).lean()).isPublished, true)
    assert.equal(await Notification.countDocuments({ relatedEntityId: draftCopy._id }), 1)

    const closed = await call('teacher', 'PATCH', `/teacher/assignments/${task._id}/status`, { status: 'closed' })
    assert.equal(closed.data.copiesUpdated, 1)
    const reopened = await call('teacher', 'PUT', `/teacher/assignments/${task._id}`, { status: 'published' })
    assert.equal(reopened.data.copiesUpdated, 1, 'the edit form does the same')
    await Quiz.updateOne({ _id: quizCopy._id }, { status: 'draft', isPublished: false })
    const quizClosed = await call('teacher', 'PATCH', `/teacher/quizzes/${quiz._id}/status`, { status: 'closed' })
    assert.equal(quizClosed.data.copiesUpdated, 0)
    assert.equal((await Quiz.findById(quizCopy._id).lean()).status, 'draft', 'a copy in another status is left alone')

    for (const item of await Lesson.find().lean()) await deleteLessonFiles(item)
    for (const item of await Assignment.find().lean()) for (const file of item.attachments) await removeStoredFile(assignmentFilePath(file.storedName))
  } finally {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await disconnectDatabase()
    await new Promise((resolve) => server.close(resolve))
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value
  }
})
