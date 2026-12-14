// Small in-process cache for data that many students read at the same moment (one course's
// lessons, one quiz, system settings). It has two jobs:
//  1. single-flight: when 300 requests miss at once, the database is asked only once;
//  2. a short TTL, so time-based state (a quiz opening at 10:00) never lags for long.
// Any write to an academic/content model clears it (see registerCacheInvalidation), so
// teachers and admins see their changes immediately. The cache lives in one API process; if
// the API is ever run as several processes, each keeps its own copy with the same TTLs.
const entries = new Map()
const MAX_ENTRIES = 5000
let generation = 0

function disabled() {
  return process.env.API_CACHE === 'off'
}

/** Returns a cached value for `key`, loading it once with `loader` when missing or expired. */
export async function cached(key, ttlMs, loader) {
  if (disabled()) return loader()
  const now = Date.now()
  const hit = entries.get(key)
  if (hit && hit.expires > now) return hit.promise
  const startedIn = generation
  const promise = Promise.resolve().then(loader)
  const entry = { promise, expires: now + ttlMs }
  if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value)
  entries.set(key, entry)
  promise.then(() => {
    // A write landed while this was loading: do not keep the possibly stale result.
    if (startedIn !== generation && entries.get(key) === entry) entries.delete(key)
  }, () => {
    if (entries.get(key) === entry) entries.delete(key)
  })
  return promise
}

/** Drops every cached value (called after any content write). */
export function clearCache() {
  generation += 1
  entries.clear()
}

export function cacheSize() {
  return entries.size
}

const WRITE_QUERY_HOOKS = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete']

/** Clears the cache whenever documents of this schema are written through Mongoose. */
export function registerCacheInvalidation(schema) {
  const clear = () => clearCache()
  schema.post('save', clear)
  schema.post('insertMany', clear)
  schema.post('bulkWrite', clear)
  schema.post(WRITE_QUERY_HOOKS, clear)
  schema.post('deleteOne', { document: true, query: false }, clear)
}
