// Runs bcrypt off the main thread so many simultaneous sign-ins do not freeze the API.
import { parentPort } from 'node:worker_threads'
import bcrypt from 'bcryptjs'

parentPort.on('message', async ({ id, op, value, hash, rounds }) => {
  try {
    const result = op === 'hash' ? await bcrypt.hash(value, rounds) : await bcrypt.compare(value, hash)
    parentPort.postMessage({ id, result })
  } catch (error) {
    parentPort.postMessage({ id, error: error?.message || 'Password operation failed' })
  }
})
