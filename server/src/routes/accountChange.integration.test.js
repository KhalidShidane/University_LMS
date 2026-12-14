import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import app from '../app.js'
import { connectDatabase, disconnectDatabase } from '../config/db.js'
import User from '../models/User.js'
import { hashPassword } from '../services/password.service.js'
import { setEmailTransport } from '../services/email/email.service.js'

const waitFor = async (check, timeoutMs = 5000) => {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 25)) }
  assert.fail('condition not met in time')
}

test('signed-in users change their own password and email (confirmed by link)', {
  skip: !process.env.MONGODB_TEST_URI && 'Set MONGODB_TEST_URI to run isolated account change checks',
}, async () => {
  const testUri = new URL(process.env.MONGODB_TEST_URI)
  testUri.pathname = `/university_lms_account_test_${process.pid}_${Date.now()}`
  const previous = { NODE_ENV: process.env.NODE_ENV, JWT_SECRET: process.env.JWT_SECRET, CLIENT_URL: process.env.CLIENT_URL, APP_URL: process.env.APP_URL }
  Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: 'account-isolated-test-secret-0123456789abcdef', CLIENT_URL: 'https://lms.example.edu' })
  delete process.env.APP_URL
  const outbox = []
  setEmailTransport({ name: 'test', async send(message) { outbox.push(message); return { providerMessageId: `m${outbox.length}` } } })
  app.set('trust proxy', 1)
  const server = app.listen(0)
  try {
    await new Promise((resolve) => server.once('listening', resolve))
    await connectDatabase({ uri: testUri.toString(), attempts: 1, serverSelectionTimeoutMS: 2500 })
    await User.init()
    await User.create({ fullName: 'Hodan Ali', email: 'hodan@example.edu', passwordHash: await hashPassword('OldPassword123'), role: 'admin', emailVerified: true })
    await User.create({ fullName: 'Taken User', email: 'taken@example.edu', passwordHash: await hashPassword('TakenPassword1'), role: 'teacher', emailVerified: true })
    const base = `http://127.0.0.1:${server.address().port}/api`
    let ip = 1
    const post = (path, body, cookie) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${ip++}`, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) })
    const login = async (email, password) => {
      const response = await post('/auth/login', { email, password })
      return response.status === 200 ? response.headers.get('set-cookie').split(';')[0] : null
    }

    // "Keep me signed in": unchecked gives a browser-session cookie, checked a persistent one.
    const sessionOnly = (await post('/auth/login', { email: 'hodan@example.edu', password: 'OldPassword123', remember: false })).headers.get('set-cookie')
    assert.doesNotMatch(sessionOnly, /Max-Age|Expires/i)
    const remembered = (await post('/auth/login', { email: 'hodan@example.edu', password: 'OldPassword123', remember: true })).headers.get('set-cookie')
    assert.match(remembered, /Max-Age=\d+/i)

    // Change password: needs a session and the right current password.
    const deviceA = await login('hodan@example.edu', 'OldPassword123')
    const deviceB = await login('hodan@example.edu', 'OldPassword123')
    assert.equal((await post('/auth/change-password', { currentPassword: 'OldPassword123', newPassword: 'NewPassword123' })).status, 401, 'requires sign-in')
    const wrong = await post('/auth/change-password', { currentPassword: 'Wrong-password', newPassword: 'NewPassword123' }, deviceA)
    assert.equal(wrong.status, 400)
    assert.equal((await wrong.json()).code, 'WRONG_PASSWORD')
    assert.equal((await post('/auth/change-password', { currentPassword: 'OldPassword123', newPassword: 'short' }, deviceA)).status, 400)
    assert.equal((await post('/auth/change-password', { currentPassword: 'OldPassword123', newPassword: 'OldPassword123' }, deviceA)).status, 400)
    const changed = await post('/auth/change-password', { currentPassword: 'OldPassword123', newPassword: 'NewPassword123' }, deviceA)
    assert.equal(changed.status, 200)
    const deviceA2 = changed.headers.get('set-cookie').split(';')[0]
    assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie: deviceA2 } })).status, 200, 'this browser stays signed in')
    assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie: deviceB } })).status, 401, 'other devices are signed out')
    assert.equal(await login('hodan@example.edu', 'OldPassword123'), null)
    assert.ok(await login('hodan@example.edu', 'NewPassword123'))
    await waitFor(() => outbox.some((message) => /password was changed/.test(message.subject)))

    // Change email: validation, uniqueness, then a link to the new address.
    const session = await login('hodan@example.edu', 'NewPassword123')
    assert.equal((await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'not-an-email' }, session)).status, 400)
    assert.equal((await post('/auth/change-email', { currentPassword: 'Wrong-password', newEmail: 'hodan.new@example.edu' }, session)).status, 400)
    assert.equal((await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'TAKEN@example.edu' }, session)).status, 409)
    const request = await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'Hodan.New@example.edu' }, session)
    assert.equal(request.status, 200)
    const confirmMail = outbox.at(-1)
    assert.equal(confirmMail.to.email, 'hodan.new@example.edu')
    assert.match(confirmMail.subject, /Confirm your new Dersi email/)
    const token = new URL(confirmMail.text.match(/https?:\/\/\S+\/confirm-email\/\S+/)[0]).pathname.split('/').pop()
    const pending = await User.findOne({ email: 'hodan@example.edu' }).select('+emailChangeTokenHash').lean()
    assert.match(pending.emailChangeTokenHash, /^[a-f0-9]{64}$/)
    assert.notEqual(pending.emailChangeTokenHash, token, 'only a hash is stored')
    assert.equal((await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'other@example.edu' }, session)).status, 429, 'cooldown')

    // Nothing changes until the link is opened.
    assert.ok(await login('hodan@example.edu', 'NewPassword123'))
    assert.equal((await (await post('/auth/confirm-email-change', { token: 'x'.repeat(43) })).json()).status, 'invalid')
    const confirm = await post('/auth/confirm-email-change', { token })
    assert.equal(confirm.status, 200)
    assert.equal((await confirm.json()).status, 'changed')
    assert.equal(await login('hodan@example.edu', 'NewPassword123'), null, 'old email no longer signs in')
    assert.ok(await login('hodan.new@example.edu', 'NewPassword123'))
    await waitFor(() => outbox.some((message) => message.to.email === 'hodan@example.edu' && /email on your Dersi account was changed/.test(message.subject)))
    assert.equal((await (await post('/auth/confirm-email-change', { token })).json()).status, 'invalid', 'single use')

    // Expired link and an address taken in the meantime.
    const fresh = await login('hodan.new@example.edu', 'NewPassword123')
    await User.updateOne({ email: 'hodan.new@example.edu' }, { $unset: { emailChange: 1 } })
    await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'later@example.edu' }, fresh)
    const laterToken = new URL(outbox.at(-1).text.match(/https?:\/\/\S+\/confirm-email\/\S+/)[0]).pathname.split('/').pop()
    await User.create({ fullName: 'Fast User', email: 'later@example.edu', passwordHash: await hashPassword('FastPassword12'), role: 'teacher', emailVerified: true })
    assert.equal((await (await post('/auth/confirm-email-change', { token: laterToken })).json()).status, 'taken')
    await User.updateOne({ email: 'hodan.new@example.edu' }, { $unset: { emailChange: 1 } })
    await post('/auth/change-email', { currentPassword: 'NewPassword123', newEmail: 'expired@example.edu' }, fresh)
    const expiredToken = new URL(outbox.at(-1).text.match(/https?:\/\/\S+\/confirm-email\/\S+/)[0]).pathname.split('/').pop()
    await User.updateOne({ email: 'hodan.new@example.edu' }, { $set: { 'emailChange.expiresAt': new Date(Date.now() - 1000) } })
    assert.equal((await (await post('/auth/confirm-email-change', { token: expiredToken })).json()).status, 'expired')
    assert.ok(await User.exists({ email: 'hodan.new@example.edu' }), 'email unchanged by failed links')
  } finally {
    setEmailTransport(null)
    app.set('trust proxy', false)
    await new Promise((resolve) => server.close(resolve))
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase()
    await disconnectDatabase()
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  }
})
