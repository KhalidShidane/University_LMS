import test from 'node:test'
import assert from 'node:assert/strict'
import { cached, clearCache, cacheSize } from './cache.service.js'

test('concurrent misses for the same key load once (single-flight)', async () => {
  clearCache()
  let loads = 0
  const loader = async () => { loads += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return { value: 42 } }
  const results = await Promise.all(Array.from({ length: 50 }, () => cached('shared', 1000, loader)))
  assert.equal(loads, 1)
  assert.ok(results.every((item) => item.value === 42))
})

test('entries expire after their TTL and failed loads are not cached', async () => {
  clearCache()
  let loads = 0
  await cached('short', 5, async () => { loads += 1; return loads })
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(await cached('short', 5, async () => { loads += 1; return loads }), 2)

  await assert.rejects(cached('broken', 1000, async () => { throw new Error('database down') }))
  assert.equal(await cached('broken', 1000, async () => 'recovered'), 'recovered')
})

test('a write during a load prevents the stale result from being kept', async () => {
  clearCache()
  let release
  const slow = cached('racing', 1000, () => new Promise((resolve) => { release = resolve }))
  await new Promise((resolve) => setImmediate(resolve))
  clearCache()
  release('old value')
  assert.equal(await slow, 'old value')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await cached('racing', 1000, async () => 'fresh value'), 'fresh value')
  clearCache()
  assert.equal(cacheSize(), 0)
})

test('API_CACHE=off bypasses the cache', async () => {
  clearCache()
  process.env.API_CACHE = 'off'
  try {
    let loads = 0
    await cached('off', 1000, async () => { loads += 1 })
    await cached('off', 1000, async () => { loads += 1 })
    assert.equal(loads, 2)
  } finally {
    delete process.env.API_CACHE
  }
})
