import mongoose from 'mongoose'
import { registerCacheInvalidation } from '../services/cache.service.js'
import Class from './Class.js'
import { getExistingReferences } from '../services/referenceValidation.service.js'
import { randomBytes } from 'node:crypto'

export const maxQuestions = 2000
const questionTypes = ['multiple_choice', 'true_false', 'short_answer']

const questionSchema = new mongoose.Schema({
  prompt: { type: String, alias: 'questionText', required: true, trim: true, maxlength: 2000 },
  questionType: { type: String, enum: ['multiple_choice', 'true_false', 'short_answer'], default: 'multiple_choice', required: true },
  options: { type: [{ type: String, trim: true, maxlength: 500 }], default: [] },
  correctOption: { type: Number, min: 0, default: undefined },
  correctAnswer: { type: mongoose.Schema.Types.Mixed, default: undefined },
  points: { type: Number, alias: 'marks', default: 1, min: 0.01, max: 1000 },
  order: { type: Number, default: 0, min: 0 },
}, { _id: true })

questionSchema.pre('validate', function validateQuestion(next) {
  if (this.questionType === 'multiple_choice') {
    if (this.options.length < 2 || this.options.length > 8) this.invalidate('options', 'Multiple choice questions need 2 to 8 options')
    const answer = this.correctAnswer
    if (Number.isInteger(answer)) this.correctOption = answer
    if (!Number.isInteger(this.correctOption) || this.correctOption < 0 || this.correctOption >= this.options.length) {
      this.invalidate('correctOption', 'Select a valid correct option')
    }
    this.correctAnswer = this.correctOption
  } else if (this.questionType === 'true_false') {
    this.options = ['True', 'False']
    if (typeof this.correctAnswer === 'boolean') this.correctOption = this.correctAnswer ? 0 : 1
    if (![0, 1].includes(this.correctOption)) this.invalidate('correctOption', 'Choose True or False as the correct answer')
    this.correctAnswer = this.correctOption === 0
  } else {
    this.options = []
    this.correctOption = undefined
    this.correctAnswer = undefined
  }
  if (!Number.isFinite(this.points) || this.points <= 0) this.invalidate('points', 'Question marks must be greater than zero')
  next()
})

const quizSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 5000, default: '' },
  instructions: { type: String, trim: true, maxlength: 5000, default: '' },
  class: { type: mongoose.Schema.Types.ObjectId, ref: 'Class', alias: 'classId', required: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', alias: 'teacherId', required: true, index: true },
  questions: { type: [questionSchema], validate: [(questions) => questions.length > 0 && questions.length <= maxQuestions, `A quiz needs between 1 and ${maxQuestions} questions`] },
  totalMarks: { type: Number, default: 0, min: 0 },
  durationMinutes: { type: Number, required: true, min: 1, max: 600 },
  availableFrom: { type: Date, alias: 'startDate', default: Date.now },
  dueDate: { type: Date, alias: 'endDate', default: null },
  attemptLimit: { type: Number, default: 1, min: 1, max: 10 },
  status: { type: String, enum: ['draft', 'published', 'closed'], default: 'draft', index: true },
  isPublished: { type: Boolean, default: false, index: true },
  showResults: { type: Boolean, default: false },
  // First time the quiz was published; drives which deadline reminders still apply.
  publishedAt: { type: Date, default: null },
  // Same item posted to several classes: each class has its own copy, linked by this id.
  postGroup: { type: mongoose.Schema.Types.ObjectId, default: undefined, index: { sparse: true } },
  // Question bank mode: each student gets `counts` questions of each type, every question of a
  // type worth `marks` of that type, so all students have the same total.
  selection: {
    type: new mongoose.Schema({
      enabled: { type: Boolean, default: false },
      counts: { multiple_choice: { type: Number, default: 0, min: 0, max: maxQuestions }, true_false: { type: Number, default: 0, min: 0, max: maxQuestions }, short_answer: { type: Number, default: 0, min: 0, max: maxQuestions } },
      marks: { multiple_choice: { type: Number, default: 1, min: 0.01, max: 1000 }, true_false: { type: Number, default: 1, min: 0.01, max: 1000 }, short_answer: { type: Number, default: 1, min: 0.01, max: 1000 } },
    }, { _id: false }),
    default: () => ({ enabled: false }),
  },
  // Seeds the per-quiz question shuffle. Set once when the quiz is created (never as a schema
  // default, which would change it on older quizzes); older quizzes without one use their id.
  selectionSeed: { type: String, default: undefined },
  // Locked quiz screen: leaving it counts; after `maxWarnings` warnings the attempt is submitted.
  lockdown: { type: Boolean, default: true },
  // When set, students see the published quiz but can only start it after the teacher opens it.
  waitForTeacher: { type: Boolean, default: false },
  // Each student sees their marks and the correct answers as soon as their attempt is submitted,
  // without waiting for the teacher to release results.
  instantReview: { type: Boolean, default: false },
  // Off: one question at a time and no going back after "Next". On: students move freely.
  allowBack: { type: Boolean, default: false },
  openedAt: { type: Date, default: null },
  // Students the teacher let in outside the quiz times (for example after it closed), each until their own time.
  extensions: {
    type: [new mongoose.Schema({ student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, until: { type: Date, required: true } }, { _id: false })],
    default: [],
  },
  maxWarnings: { type: Number, default: 2, min: 0, max: 5 },
}, { timestamps: true, versionKey: false })

quizSchema.pre('validate', async function validateQuiz() {
  if (this.isNew && !this.selectionSeed) this.selectionSeed = randomBytes(12).toString('hex')
  if (this.class) await getExistingReferences(Class, [this.class], 'class')
  if (this.isModified('status') || this.isNew) this.isPublished = this.status === 'published'
  else if (this.isModified('isPublished')) this.status = this.isPublished ? 'published' : 'draft'
  else if (this.status === 'draft' && this.isPublished) this.status = 'published'
  if (this.status === 'published' && !this.publishedAt) this.publishedAt = new Date()
  if (this.dueDate && this.availableFrom && this.dueDate <= this.availableFrom) {
    this.invalidate('dueDate', 'End date must be later than the start date')
  }
  if (this.selection?.enabled) {
    const available = Object.fromEntries(questionTypes.map((type) => [type, this.questions.filter((question) => question.questionType === type).length]))
    for (const type of questionTypes) {
      const count = Number(this.selection.counts?.[type] || 0)
      if (!Number.isInteger(count) || count < 0) this.invalidate(`selection.counts.${type}`, 'Questions per student must be a whole number')
      else if (count > available[type]) this.invalidate(`selection.counts.${type}`, `Only ${available[type]} ${type.replace('_', ' ')} questions are in the bank`)
    }
    if (!questionTypes.some((type) => Number(this.selection.counts?.[type] || 0) > 0)) this.invalidate('selection.counts', 'Give each student at least one question')
    // Every question of a type is worth the same, so every student has the same total marks.
    for (const question of this.questions) question.points = Number(this.selection.marks?.[question.questionType] || 1)
  }
  this.totalMarks = quizTotalMarks(this)
})

/** Marks one student can earn: the drawn questions in bank mode, otherwise every question. */
export function quizTotalMarks(quiz) {
  const questions = quiz.questions || []
  if (!quiz.selection?.enabled) return roundMarks(questions.reduce((sum, question) => sum + Number(question.points || 0), 0))
  return questionTypes.reduce((sum, type) => {
    const available = questions.filter((question) => question.questionType === type).length
    return roundMarks(sum + Math.min(available, Number(quiz.selection.counts?.[type] || 0)) * Number(quiz.selection.marks?.[type] || 1))
  }, 0)
}

/** Marks to two decimals, so a total split over questions (12 over 20 = 0.6 each) adds back up exactly. */
export const roundMarks = (value) => Math.round(Number(value || 0) * 100) / 100

registerCacheInvalidation(quizSchema)
const Quiz = mongoose.models.Quiz || mongoose.model('Quiz', quizSchema)
export { questionSchema }
export default Quiz
