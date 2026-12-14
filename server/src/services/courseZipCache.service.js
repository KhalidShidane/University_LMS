// Course-material ZIPs are built once per course version and kept on disk, so a whole class
// downloading the same course at once shares one file instead of each request reading every
// material into memory and compressing it again.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const zipDirectory = join(dirname(fileURLToPath(import.meta.url)), '../../uploads/cache/course-zips')
const building = new Map()

/**
 * Returns the path of a ZIP for `entries` ([{ path, file, date }]), building it if needed.
 * `scope` identifies the course+class; `entries` define the version (any change = new ZIP).
 */
export async function courseZipPath(scope, entries) {
  const version = createHash('sha256').update(JSON.stringify(entries.map(({ path, file, date }) => [path, file, date?.toISOString?.() || '']))).digest('hex').slice(0, 24)
  const prefix = `${scope}-`
  const target = join(zipDirectory, `${prefix}${version}.zip`)
  if (await stat(target).then((info) => info.isFile(), () => false)) return target
  if (!building.has(target)) {
    const job = buildZip(target, entries)
      .then(async () => { await removeOlderVersions(prefix, target); return target })
      .finally(() => building.delete(target))
    building.set(target, job)
  }
  return building.get(target)
}

async function buildZip(target, entries) {
  await mkdir(zipDirectory, { recursive: true })
  const zip = new JSZip()
  let added = 0
  for (const entry of entries) {
    // A material missing on disk must not break the whole download.
    if (!(await stat(entry.file).then((info) => info.isFile(), () => false))) continue
    zip.file(entry.path, createReadStream(entry.file), { date: entry.date || new Date(), binary: true })
    added += 1
  }
  if (!added) throw Object.assign(new Error('The material files could not be found. Contact your teacher.'), { status: 404 })
  const temporary = `${target}.${randomUUID()}.tmp`
  try {
    await new Promise((resolve, reject) => {
      // Materials (PDF, Office, images) are already compressed: storing them avoids heavy CPU work.
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' })
        .on('error', reject)
        .pipe(createWriteStream(temporary))
        .on('finish', resolve)
        .on('error', reject)
    })
    await rename(temporary, target)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

async function removeOlderVersions(prefix, keep) {
  const names = await readdir(zipDirectory).catch(() => [])
  await Promise.all(names
    .filter((name) => name.startsWith(prefix) && name.endsWith('.zip') && join(zipDirectory, name) !== keep)
    // A file still being downloaded may be locked (Windows); it is retried on the next build.
    .map((name) => unlink(join(zipDirectory, name)).catch(() => {})))
}

/** Deletes every cached ZIP of these courses (any class, any version). */
export async function removeCourseZips(courseIds) {
  const prefixes = courseIds.map((id) => `${id}-`)
  if (!prefixes.length) return
  const names = await readdir(zipDirectory).catch(() => [])
  await Promise.all(names
    .filter((name) => prefixes.some((prefix) => name.startsWith(prefix)))
    .map((name) => unlink(join(zipDirectory, name)).catch(() => {})))
}
