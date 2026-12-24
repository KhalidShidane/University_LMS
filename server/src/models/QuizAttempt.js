import mongoose from 'mongoose'

const answerSchema = new mongoose.Schema({
  question: { type: mongoose.Schema.Types.ObjectId, required: true },
  selectedOption: { type: Number, min: 0, default: undefined },
  textAnswer: { type: String, maxlength: 10000, default: '' },
  marksAwarded: { type: Number, min: 0, default: null },
  feedback: { type: String, trim: true, maxlength: 3000, default: '' },
}, { _id: false })

// One question the student received, in the order they see it. optionOrder[i] is the original
// option index shown at position i (only set when the options were shuffled).
const questionSetSchema = new mongoose.Schema({
  question: { type: mongoose.Schema.Types.ObjectId, required: true },
  optionOrder: { type: [Number], default: undefined },
}, { _id: false })

// A time the student left the locked quiz screen.
const leaveSchema = new mongoose.Schema({
  reason: { type: String, enum: ['tab_hidden', 'window_blur', 'fullscreen_exit', 'exit_button', 'page_leave'], required: true },
  at: { type: Date, required: true, default: Date.now },
}, { _id: false })

const reopenSchema = new mongoose.Schema({
  mode: { type: String, enum: ['continue', 'restart_new', 'restart_mix'], required: true },
  at: { type: Date, required: true, default: Date.now },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  previousScore: { type: Number, default: null },
  previousStatus: { type: String, default: '' },
}, { _id: false })

const quizAttemptSchema = new mongoose.Schema({
  quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', alias: 'quizId', required: true, index: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', alias: 'studentId', required: true, index: true },
  startedAt: { type: Date, required: true, default: Date.now },
  endsAt: { type: Date, alias: 'expiresAt', required: true },
  submittedAt: { type: Date, default: null },
  answers: { type: [answerSchema], default: [] },
  score: { type: Number, default: null, min: 0 },
  maxScore: { type: Number, required: true, min: 0.5 },
  status: { type: String, enum: ['in_progress', 'submitted', 'auto_submitted', 'graded', 'in-progress', 'expired'], default: 'in_progress', index: true },
  activeKey: { type: String, select: false },
  // Empty on older attempts, which received every question of the quiz.
  questionSet: { type: [questionSetSchema], default: [] },
  setKey: { type: String, default: undefined },
  // Every question this student has been given in this attempt, including before a restart.
  seenQuestions: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  leaves: { type: [leaveSchema], default: [] },
  // Leaves counted toward the warning limit since the attempt started or was last reopened.
  // The furthest question the student has moved to; earlier questions are closed when going back is off.
  position: { type: Number, default: 0, min: 0 },
  strikes: { type: Number, default: 0, min: 0 },
  lastLeaveAt: { type: Date, default: null },
  autoSubmitReason: { type: String, enum: ['time', 'leaves', null], default: null },
  // Time left when the attempt was submitted for leaving, so a teacher can let the student continue.
  remainingMs: { type: Number, default: null, min: 0 },
  reopens: { type: [reopenSchema], default: [] },
  gradedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false })

quizAttemptSchema.index({ quiz: 1, student: 1, submittedAt: 1 })
quizAttemptSchema.index({ activeKey: 1 }, { unique: true, sparse: true })
quizAttemptSchema.index({ quiz: 1, setKey: 1 }, { sparse: true })
const QuizAttempt = mongoose.models.QuizAttempt || mongoose.model('QuizAttempt', quizAttemptSchema)
export { answerSchema }
export default QuizAttempt
