import test from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, verifyPassword } from './password.service.js'

test('password hashing runs in worker threads and keeps the event loop responsive', async () => {
  const hash = await hashPassword('CorrectHorse123')
  assert.match(hash, /^\$2[aby]\$12\$/)

  // While several bcrypt checks run, the main thread keeps answering timers promptly.
  let maxDelay = 0
  let last = performance.now()
  const ticker = setInterval(() => { const now = performance.now(); maxDelay = Math.max(maxDelay, now - last); last = now }, 10)
  const results = await Promise.all([
    verifyPassword('CorrectHorse123', hash),
    verifyPassword('wrong-password', hash),
    verifyPassword('CorrectHorse123', hash),
    verifyPassword('CorrectHorse123', hash),
  ])
  clearInterval(ticker)
  assert.deepEqual(results, [true, false, true, true])
  assert.ok(maxDelay < 150, `event loop blocked for ${Math.round(maxDelay)} ms`)
})

test('invalid inputs are rejected without throwing', async () => {
  assert.equal(await verifyPassword(undefined, 'x'), false)
  assert.equal(await verifyPassword('x', null), false)
})
