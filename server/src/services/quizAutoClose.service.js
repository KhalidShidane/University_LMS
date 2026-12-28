import Quiz from '../models/Quiz.js'

const intervalMs = 30 * 1000

/** Published quizzes whose close time has passed become closed, as if the teacher pressed Close. */
export async function closeEndedQuizzes(now = new Date()) {
  const result = await Quiz.updateMany(
    { dueDate: { $ne: null, $lte: now }, $or: [{ status: 'published' }, { status: { $exists: false }, isPublished: true }] },
    { $set: { status: 'closed', isPublished: false } },
  )
  return result.modifiedCount || 0
}

export function startQuizAutoClose() {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try { await closeEndedQuizzes() } catch (error) { console.error('Closing ended quizzes failed', error.message) } finally { running = false }
  }
  void run()
  const interval = setInterval(run, intervalMs)
  interval.unref?.()
  return () => clearInterval(interval)
}
