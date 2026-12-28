import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import app from '../app.js'
import { connectDatabase, disconnectDatabase } from '../config/db.js'
import User from '../models/User.js'
import Faculty from '../models/Faculty.js'
import Department from '../models/Department.js'
import Class from '../models/Class.js'
import Course from '../models/Course.js'
import Note from '../models/Note.js'
import { hashPassword } from '../services/password.service.js'

test('teachers post to chosen classes, students comment and chat with linked classes and share notes', {
  skip: !process.env.MONGODB_TEST_URI && 'Set MONGODB_TEST_URI to run class community checks',
}, async () => {
  const testUri = new URL(process.env.MONGODB_TEST_URI)
  testUri.pathname = `/university_lms_community_test_${process.pid}_${Date.now()}`
  const previousSecret = process.env.JWT_SECRET
  const previousNodeEnv = process.env.NODE_ENV
  process.env.JWT_SECRET = 'community-isolated-test-secret-do-not-use-in-production'
  process.env.NODE_ENV = 'test'
  const server = app.listen(0)
  try {
    await new Promise((resolve) => server.once('listening', resolve))
    await connectDatabase({ uri: testUri.toString(), attempts: 1, serverSelectionTimeoutMS: 2500 })
    await Promise.all([User.init(), Faculty.init(), Department.init(), Class.init(), Course.init()])
    const suffix = `${process.pid % 10000}${Date.now().toString().slice(-6)}`
    const faculty = await Faculty.create({ name: 'Community Faculty', code: `CF${suffix}` })
    const department = await Department.create({ name: 'Community Department', code: `CD${suffix}`, faculty: faculty._id })
    const [bse, bds, other] = await Promise.all(['BSE', 'BDS', 'OTH'].map((code) => Class.create({ name: `${code} Class`, classCode: `${code}${suffix}`, department: department._id })))
    const password = await hashPassword('CommunityPassword123')
    const teacher = await User.create({ fullName: 'Community Teacher', email: `c_teacher${suffix}@example.edu`, passwordHash: password, role: 'teacher', department: department._id, assignedClasses: [bse._id, bds._id] })
    const make = (name, academicClass) => User.create({ fullName: name, email: `${name.replace(/\s/g, '').toLowerCase()}${suffix}@example.edu`, passwordHash: password, role: 'student', studentId: `${name.slice(-1)}${suffix}`, department: department._id, class: academicClass._id })
    const [amina, bashir, cali, dahir] = await Promise.all([make('Amina A', bse), make('Bashir B', bse), make('Cali C', bds), make('Dahir D', other)])
    // BSE and BDS take one course together; the other class does not.
    await Course.create({ name: 'Databases', courseCode: `DB${suffix}`, department: department._id, class: bse._id, teacher: teacher._id, teachingAssignments: [{ teacher: teacher._id, class: bse._id, department: department._id }, { teacher: teacher._id, class: bds._id, department: department._id }] })

    const base = `http://127.0.0.1:${server.address().port}/api`
    const request = (path, options = {}) => fetch(`${base}${path}`, { ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } })
    const login = async (email) => {
      const response = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'CommunityPassword123' }) })
      assert.equal(response.status, 200)
      return response.headers.get('set-cookie').split(';')[0]
    }
    const cookies = Object.fromEntries(await Promise.all([['teacher', teacher], ['amina', amina], ['bashir', bashir], ['cali', cali], ['dahir', dahir]].map(async ([key, person]) => [key, await login(person.email)])))
    const as = (who, path, options = {}) => request(path, { ...options, headers: { cookie: cookies[who], ...(options.headers || {}) } })
    const json = async (response) => ({ status: response.status, body: await response.json() })

    // Announcements: only the chosen class sees it; students cannot post; teachers only to their classes.
    assert.equal((await as('teacher', '/announcements', { method: 'POST', body: JSON.stringify({ title: 'No class', message: 'x', classIds: [] }) })).status, 400)
    assert.equal((await as('teacher', '/announcements', { method: 'POST', body: JSON.stringify({ title: 'Wrong', message: 'x', classIds: [String(other._id)] }) })).status, 403)
    assert.equal((await as('amina', '/announcements', { method: 'POST', body: JSON.stringify({ title: 'Mine', message: 'x' }) })).status, 403)
    const posted = await json(await as('teacher', '/announcements', { method: 'POST', body: JSON.stringify({ title: 'Lab moved', message: 'The lab is in room 4 tomorrow. Questions?', classIds: [String(bse._id)] }) }))
    assert.equal(posted.status, 201)
    const announcementId = posted.body.announcement._id
    const titles = async (who) => (await json(await as(who, '/announcements'))).body.announcements.map((item) => item.title)
    assert.ok((await titles('amina')).includes('Lab moved'))
    assert.ok(!(await titles('cali')).includes('Lab moved'))
    assert.equal((await as('cali', `/announcements/${announcementId}/comments`)).status, 404)

    // Comments and replies.
    const question = await json(await as('amina', `/announcements/${announcementId}/comments`, { method: 'POST', body: JSON.stringify({ text: 'Which time? 🤔' }) }))
    assert.equal(question.status, 201)
    const answer = await json(await as('teacher', `/announcements/${announcementId}/comments`, { method: 'POST', body: JSON.stringify({ text: '9 AM 👍', parentId: question.body.comment._id }) }))
    assert.equal(answer.body.comment.parent, question.body.comment._id)
    const nested = await json(await as('bashir', `/announcements/${announcementId}/comments`, { method: 'POST', body: JSON.stringify({ text: 'Thanks', parentId: answer.body.comment._id }) }))
    assert.equal(nested.body.comment.parent, question.body.comment._id, 'a reply to a reply joins the same thread')
    const listed = (await json(await as('bashir', `/announcements/${announcementId}/comments`))).body.comments
    assert.equal(listed.length, 3)
    assert.deepEqual(listed.map((comment) => comment.canDelete), [false, false, true])
    assert.equal((await as('bashir', `/announcements/${announcementId}/comments/${question.body.comment._id}`, { method: 'DELETE' })).status, 403)
    const notifications = (await json(await as('amina', '/notifications'))).body.notifications
    assert.ok(notifications.some((item) => item.type === 'announcement_comment' && item.relatedEntityType === 'announcement'))
    const removed = await json(await as('teacher', `/announcements/${announcementId}/comments/${question.body.comment._id}`, { method: 'DELETE' }))
    assert.equal(removed.body.removed, 3)
    assert.equal((await json(await as('amina', '/announcements'))).body.announcements.find((item) => item._id === announcementId).commentsCount, 0)

    // Chat: classmates and students of a class sharing a course; not other classes.
    const contacts = (await json(await as('amina', '/conversations/contacts'))).body.contacts
    const names = contacts.map((contact) => contact.fullName)
    assert.ok(names.includes('Community Teacher') && names.includes('Bashir B') && names.includes('Cali C'))
    assert.ok(!names.includes('Dahir D') && !names.includes('Amina A'))
    assert.match(contacts.find((contact) => contact.fullName === 'Cali C').group, /shares Databases/)
    assert.equal((await as('amina', '/conversations', { method: 'POST', body: JSON.stringify({ targetUserId: String(dahir._id) }) })).status, 404)
    const chat = await json(await as('amina', '/conversations', { method: 'POST', body: JSON.stringify({ targetUserId: String(cali._id) }) }))
    assert.equal(chat.status, 201)
    const chatId = chat.body.conversation._id
    assert.equal((await as('cali', `/conversations/${chatId}/messages`, { method: 'POST', body: JSON.stringify({ messageText: 'Salaan 👋' }) })).status, 201)
    assert.equal((await json(await as('amina', '/conversations'))).body.conversations.length, 1)

    // Share a note; the other student reads it and keeps a copy.
    const note = await json(await as('amina', '/student/notes', { method: 'POST', body: JSON.stringify({ title: 'SQL joins', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'INNER JOIN keeps matching rows.' }] }] } }) }))
    assert.equal(note.status, 201)
    assert.equal((await as('cali', `/conversations/${chatId}/messages`, { method: 'POST', body: JSON.stringify({ noteId: note.body.note._id }) })).status, 404, 'a student cannot share someone else’s note')
    const shared = await json(await as('amina', `/conversations/${chatId}/messages`, { method: 'POST', body: JSON.stringify({ noteId: note.body.note._id }) }))
    assert.equal(shared.status, 201)
    assert.equal(shared.body.message.sharedNote.title, 'SQL joins')
    assert.equal(shared.body.message.sharedNote.content, undefined)
    const read = await json(await as('cali', `/conversations/${chatId}/messages/${shared.body.message._id}/note`))
    assert.equal(read.body.note.content.type, 'doc')
    assert.equal((await as('dahir', `/conversations/${chatId}/messages/${shared.body.message._id}/note`)).status, 404)
    const saved = await json(await as('cali', `/conversations/${chatId}/messages/${shared.body.message._id}/note/save`, { method: 'POST' }))
    assert.equal(saved.status, 201)
    const caliNotes = (await json(await as('cali', '/student/notes'))).body.notes
    assert.equal(caliNotes[0].title, 'SQL joins')
    assert.match(caliNotes[0].excerpt, /INNER JOIN/)

    // Older notes stored plain text; they still share and save.
    const oldNote = await Note.collection.insertOne({ student: amina._id, title: 'Old plain note', content: 'line one\nline two', contentText: '', tags: [], order: 5, version: 1, createdAt: new Date(), updatedAt: new Date() })
    const sharedOld = await json(await as('amina', `/conversations/${chatId}/messages`, { method: 'POST', body: JSON.stringify({ noteId: String(oldNote.insertedId) }) }))
    assert.equal(sharedOld.body.message.sharedNote.contentText, 'line one\nline two')
    assert.equal((await as('cali', `/conversations/${chatId}/messages/${sharedOld.body.message._id}/note/save`, { method: 'POST' })).status, 201)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await disconnectDatabase()
    process.env.JWT_SECRET = previousSecret
    process.env.NODE_ENV = previousNodeEnv
  }
})
