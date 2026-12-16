import mongoose from 'mongoose'

const MAX_CLASSES = 20
const fail = (status, message) => Object.assign(new Error(message), { status })

function parseClassIds(value, ownClass) {
  if (!Array.isArray(value) || !value.length) throw fail(400, 'Choose at least one class to post to')
  if (value.length > MAX_CLASSES) throw fail(400, `Post to no more than ${MAX_CLASSES} classes at a time`)
  if (value.some((id) => typeof id !== 'string' || !mongoose.isValidObjectId(id))) throw fail(400, 'Choose valid classes')
  return [...new Set(value)].filter((id) => id !== String(ownClass))
}

/**
 * Posts an existing lesson, assignment or quiz to more classes. Every class gets its own copy, so
 * submissions, grades and reports stay separate per class. Copies share `postGroup`: a class that
 * already has the item is skipped, which makes a retry after a failure safe.
 *
 * - authorize(classId): throws when the teacher may not post to that class (all run before any write)
 * - build(classId): returns { fields, discard } for the copy; discard() removes files it stored
 * - announce(copy): notifies the class once the copy is saved
 */
export async function postToClasses({ Model, source, classIds, authorize, build, announce }) {
  const targets = parseClassIds(classIds, source.class)
  for (const classId of targets) await authorize(classId)

  const group = source.postGroup || source._id
  if (!source.postGroup) await Model.updateOne({ _id: source._id }, { $set: { postGroup: group } }, { timestamps: false })

  const posted = []
  const skipped = []
  for (const classId of targets) {
    if (await Model.exists({ postGroup: group, class: classId })) { skipped.push(classId); continue }
    const { fields, discard } = await build(classId)
    let copy
    try {
      copy = await Model.create({ ...fields, class: classId, postGroup: group })
    } catch (error) {
      await discard?.()
      throw error
    }
    await announce(copy)
    posted.push({ id: copy._id, class: classId })
  }
  return { posted, skipped }
}

/** Copies stored files one by one; removes the ones already copied if a later one fails. */
export async function copyStoredFiles(items, copyFile, removeFile) {
  const copies = []
  const discard = () => Promise.all(copies.map((item) => removeFile(item.storedName)))
  try {
    for (const item of items) copies.push({ ...item, storedName: await copyFile(item.storedName) })
  } catch (error) {
    await discard()
    throw error.code === 'ENOENT' ? fail(409, 'An attached file is missing on the server. Remove it and upload it again') : error
  }
  return { copies, discard }
}

/**
 * Keeps the status of an item's copies in step: publishing (closing, archiving) it in one class does
 * the same in the other classes. Copies the teacher had already moved to another status are left alone,
 * and so are copies this status is not allowed for. Returns how many copies changed.
 */
export async function syncCopiesStatus({ Model, source, previousStatus, status, statusOf, authorize, announce }) {
  if (!source.postGroup || previousStatus === status) return 0
  const copies = await Model.find({ postGroup: source.postGroup, _id: { $ne: source._id } })
  let changed = 0
  for (const copy of copies) {
    if (statusOf(copy) !== previousStatus) continue
    try {
      await authorize(copy)
    } catch (error) {
      if (error.status) continue
      throw error
    }
    copy.status = status
    await copy.save()
    if (status === 'published') await announce(copy)
    changed += 1
  }
  return changed
}
