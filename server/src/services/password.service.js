import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import bcrypt from 'bcryptjs'

const BCRYPT_ROUNDS = 12

export function isPasswordLengthValid(value, minimum = 8) {
  return typeof value === 'string'
    && value.length >= minimum
    && Buffer.byteLength(value, 'utf8') <= 72
}

// bcrypt is deliberately slow (~0.25 s per check). On the main thread, a class signing in at
// the same moment would queue every request behind it, so hashing runs in a small worker pool
// that uses the other CPU cores. Set PASSWORD_WORKERS=0 to hash on the main thread instead.
function poolSize() {
  const configured = process.env.PASSWORD_WORKERS
  if (configured !== undefined && configured !== '') return Math.max(0, Math.min(16, Math.floor(Number(configured)) || 0))
  // Test files run in parallel processes; one worker each avoids oversubscribing the CPU.
  if (process.env.NODE_ENV === 'test') return 1
  return Math.max(1, Math.min(8, availableParallelism() - 1))
}

const workers = []
const queue = []
let nextId = 1

function startWorker() {
  const worker = new Worker(new URL('./passwordWorker.js', import.meta.url))
  const slot = { worker, task: null }
  worker.on('message', ({ id, result, error }) => {
    const task = slot.task
    slot.task = null
    if (task?.id === id) (error ? task.reject(new Error(error)) : task.resolve(result))
    dispatch()
  })
  worker.on('error', (error) => {
    const task = slot.task
    slot.task = null
    workers.splice(workers.indexOf(slot), 1)
    if (task) task.reject(error)
    dispatch()
  })
  worker.unref()
  workers.push(slot)
  return slot
}

function dispatch() {
  while (queue.length) {
    let slot = workers.find((item) => !item.task)
    if (!slot && workers.length < poolSize()) slot = startWorker()
    if (!slot) break
    const task = queue.shift()
    slot.task = task
    slot.worker.ref()
    slot.worker.postMessage(task.message)
  }
  // Idle workers must not keep the process alive (tests, graceful shutdown).
  for (const slot of workers) if (!slot.task) slot.worker.unref()
}

function runInPool(message) {
  if (!poolSize()) return message.op === 'hash' ? bcrypt.hash(message.value, message.rounds) : bcrypt.compare(message.value, message.hash)
  return new Promise((resolve, reject) => {
    const id = nextId++
    queue.push({ id, resolve, reject, message: { ...message, id } })
    dispatch()
  })
}

export function hashPassword(value) {
  return runInPool({ op: 'hash', value, rounds: BCRYPT_ROUNDS })
}

export function verifyPassword(value, hash) {
  if (typeof value !== 'string' || typeof hash !== 'string') return Promise.resolve(false)
  return runInPool({ op: 'compare', value, hash })
}
