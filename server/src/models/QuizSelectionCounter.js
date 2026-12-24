import mongoose from 'mongoose'

// Hands out student numbers for a quiz's question draw, one per started (or restarted) attempt.
// Kept apart from Quiz so the counter update does not clear the quiz cache on every start.
const quizSelectionCounterSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' },
  next: { type: Number, default: 0, min: 0 },
}, { versionKey: false })

const QuizSelectionCounter = mongoose.models.QuizSelectionCounter || mongoose.model('QuizSelectionCounter', quizSelectionCounterSchema)

/** Atomically takes the next student number for a quiz (0 for the first student). */
export async function nextSelectionSlot(quizId) {
  const take = () => QuizSelectionCounter.findOneAndUpdate({ _id: quizId }, { $inc: { next: 1 } }, { new: true, upsert: true }).lean()
  let counter
  try { counter = await take() } catch (error) {
    // Two first starts at the same moment can both try to create the counter: the loser retries.
    if (error.code !== 11000) throw error
    counter = await take()
  }
  return counter.next - 1
}

export default QuizSelectionCounter
