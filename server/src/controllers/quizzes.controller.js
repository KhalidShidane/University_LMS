import mongoose from 'mongoose'
import Class from '../models/Class.js'
import Quiz, { maxQuestions, quizTotalMarks, roundMarks } from '../models/Quiz.js'
import QuizAttempt from '../models/QuizAttempt.js'
import { nextSelectionSlot } from '../models/QuizSelectionCounter.js'
import User from '../models/User.js'
import { allocateQuestions, bankByType, countsFor, distinctCapacity, questionTypes, setKey, shuffle, toQuestionSet } from '../services/quizSelection.service.js'
import { importQuizQuestions, quizTemplate } from '../services/quizImport.service.js'
import { cached } from '../services/cache.service.js'
import { createNotification, notifyClassStudents, notifyUsers } from '../services/notifications.service.js'
import { postToClasses, syncCopiesStatus } from '../services/postToClasses.service.js'
import { emailQuizPublished, queueEmailTask } from '../services/emailNotifications.service.js'

const validStatuses = ['draft', 'published', 'closed']

function fail(status, message) {
  const error = new Error(message)
  error.status = status
  throw error
}

function asQuestion(input, index) {
  const type = input.questionType || input.type || 'multiple_choice'
  if (!['multiple_choice', 'true_false', 'short_answer'].includes(type)) fail(400, `Question ${index + 1} has an unsupported type`)
  const prompt = String(input.questionText ?? input.prompt ?? '').trim()
  if (!prompt || prompt.length > 2000) fail(400, `Question ${index + 1} needs text under 2,000 characters`)
  const marks = Number(input.marks ?? input.points ?? 1)
  if (!Number.isFinite(marks) || marks <= 0 || marks > 1000) fail(400, `Question ${index + 1} marks must be between 0 and 1,000`)
  let options = []
  let correctOption
  let correctAnswer
  if (type === 'multiple_choice') {
    options = Array.isArray(input.options) ? input.options.map((option) => String(option).trim()) : []
    if (options.length < 2 || options.length > 8 || options.some((option) => !option || option.length > 500)) fail(400, `Question ${index + 1} needs 2 to 8 non-empty options`)
    correctOption = Number(input.correctOption ?? input.correctAnswer)
    if (!Number.isInteger(correctOption) || correctOption < 0 || correctOption >= options.length) fail(400, `Choose a valid correct answer for question ${index + 1}`)
    correctAnswer = correctOption
  } else if (type === 'true_false') {
    options = ['True', 'False']
    const answer = input.correctAnswer ?? input.correctOption
    if (typeof answer === 'boolean') correctOption = answer ? 0 : 1
    else if (typeof answer === 'string' && ['true', 'false'].includes(answer.toLowerCase())) correctOption = answer.toLowerCase() === 'true' ? 0 : 1
    else if (Number.isInteger(Number(answer)) && [0, 1].includes(Number(answer))) correctOption = Number(answer)
    else fail(400, `Choose True or False for question ${index + 1}`)
    correctAnswer = correctOption === 0
  }
  return { prompt, questionType: type, options, correctOption, correctAnswer, points: marks, order: Number.isInteger(Number(input.order)) ? Number(input.order) : index }
}

function safeQuestion(question, includeCorrect = false) {
  const id = String(question._id)
  const result = {
    id,
    questionText: question.prompt,
    prompt: question.prompt,
    questionType: question.questionType || 'multiple_choice',
    options: question.options || [],
    marks: question.points,
    points: question.points,
    order: question.order || 0,
  }
  if (includeCorrect) {
    result.correctAnswer = question.questionType === 'true_false' ? question.correctOption === 0 : question.questionType === 'short_answer' ? null : question.correctOption
    result.correctOption = question.correctOption
  }
  return result
}

function selectionSummary(quiz) {
  const bank = bankByType(quiz.questions || [])
  const counts = countsFor(quiz)
  return {
    enabled: Boolean(quiz.selection?.enabled),
    counts: Object.fromEntries(questionTypes.map((type) => [type, Number(quiz.selection?.counts?.[type] || 0)])),
    marks: Object.fromEntries(questionTypes.map((type) => [type, Number(quiz.selection?.marks?.[type] || 1)])),
    bank: Object.fromEntries(questionTypes.map((type) => [type, bank[type].length])),
    perStudent: questionTypes.reduce((sum, type) => sum + counts[type], 0),
    // Students who can start before any question is shared with another student.
    distinctStudents: distinctCapacity(quiz),
  }
}

const isQuizOpen = (quiz) => !quiz.waitForTeacher || Boolean(quiz.openedAt)

function safeQuiz(quiz, { includeCorrect = false } = {}) {
  const value = typeof quiz.toObject === 'function' ? quiz.toObject() : quiz
  const stored = value.status || (value.isPublished ? 'published' : 'draft')
  // Past its close time a published quiz shows as closed at once; the background check saves it.
  const status = stored === 'published' && value.dueDate && new Date(value.dueDate) <= new Date() ? 'closed' : stored
  const { selectionSeed, ...rest } = value
  const selection = selectionSummary(value)
  return {
    ...rest,
    classId: value.class,
    teacherId: value.createdBy,
    startDate: value.availableFrom,
    endDate: value.dueDate,
    totalMarks: quizTotalMarks(value),
    questionCount: selection.perStudent,
    selection,
    lockdown: value.lockdown !== false,
    waitForTeacher: Boolean(value.waitForTeacher),
    instantReview: Boolean(value.instantReview),
    allowBack: Boolean(value.allowBack),
    openedAt: value.openedAt || null,
    // Students may start (subject to dates and attempts): not waiting for the teacher to open it.
    isOpen: isQuizOpen(value),
    maxWarnings: value.maxWarnings ?? 2,
    status,
    showResults: Boolean(value.showResults),
    questions: [...value.questions].sort((a, b) => (a.order || 0) - (b.order || 0)).map((question) => safeQuestion(question, includeCorrect)),
  }
}

/** Quiz details a student may see before or outside an attempt: no question text at all. */
function quizSummaryForStudent(quiz) {
  const { questions, selection, ...item } = safeQuiz(quiz)
  return item
}

/** The questions of one attempt, in the order the student sees them. */
function attemptQuestions(quiz, attempt) {
  const set = attempt.questionSet || []
  if (!set.length) return [...quiz.questions].sort((a, b) => (a.order || 0) - (b.order || 0))
  const byId = new Map(quiz.questions.map((question) => [String(question._id), question]))
  return set.map((entry) => byId.get(String(entry.question))).filter(Boolean)
}

function optionOrderOf(attempt, questionId) {
  const entry = (attempt.questionSet || []).find((item) => String(item.question) === String(questionId))
  return entry?.optionOrder?.length ? entry.optionOrder : null
}

/** The attempt's questions as the student sees them: shuffled options are shown shuffled. */
function attemptQuestionsForStudent(quiz, attempt) {
  return attemptQuestions(quiz, attempt).map((question, index) => {
    const { correctAnswer, correctOption, ...item } = safeQuestion(question)
    const order = optionOrderOf(attempt, question._id)
    if (order) item.options = order.map((original) => question.options[original])
    item.order = index
    return item
  })
}

function quizForAttempt(quiz, attempt) {
  const item = quizSummaryForStudent(quiz)
  item.questions = attemptQuestionsForStudent(quiz, attempt)
  item.totalMarks = attempt.maxScore
  item.questionCount = item.questions.length
  return item
}

/** An attempt for its student: chosen options are given as the position the student saw. */
function studentAttempt(quiz, attempt) {
  const result = safeAttempt(attempt, { withAnswers: true })
  result.answers = result.answers.map((answer) => {
    const order = optionOrderOf(attempt, answer.questionId)
    if (order && Number.isInteger(answer.selectedOption)) return { ...answer, selectedOption: order.indexOf(answer.selectedOption) }
    return answer
  })
  const maxWarnings = quiz.maxWarnings ?? 2
  result.lockdown = { enabled: quiz.lockdown !== false, maxWarnings, strikes: attempt.strikes || 0, warningsLeft: Math.max(0, maxWarnings - (attempt.strikes || 0)) }
  result.navigation = { allowBack: Boolean(quiz.allowBack), position: attempt.position || 0 }
  return result
}

function safeAttempt(attempt, { withAnswers = false } = {}) {
  const value = typeof attempt.toObject === 'function' ? attempt.toObject() : attempt
  const result = {
    id: String(value._id),
    _id: String(value._id),
    quizId: value.quiz,
    studentId: value.student,
    startedAt: value.startedAt,
    expiresAt: value.endsAt,
    endsAt: value.endsAt,
    submittedAt: value.submittedAt,
    status: value.status === 'in-progress' ? 'in_progress' : value.status === 'expired' ? 'auto_submitted' : value.status,
    score: value.score,
    maxScore: value.maxScore,
    gradedAt: value.gradedAt || null,
    pendingManualGrading: false,
    autoSubmitReason: value.autoSubmitReason || (value.status === 'auto_submitted' || value.status === 'expired' ? 'time' : null),
  }
  if (withAnswers) result.answers = (value.answers || []).map((answer) => ({ questionId: String(answer.question), selectedOption: answer.selectedOption, textAnswer: answer.textAnswer || '', marksAwarded: answer.marksAwarded, feedback: answer.feedback || '' }))
  return result
}

async function ownedQuiz(teacherId, quizId) {
  if (!mongoose.isValidObjectId(quizId)) fail(400, 'A valid quiz ID is required')
  return Quiz.findOne({ _id: quizId, createdBy: teacherId }).exec()
}

async function requireAssignedClass(user, classId) {
  if (!mongoose.isValidObjectId(classId)) fail(400, 'Choose a valid class')
  if (!user.assignedClasses.some((id) => String(id) === String(classId))) fail(403, 'You can only create quizzes for classes assigned to you')
  const record = await Class.findOne({ _id: classId, isActive: true }).select('_id').lean()
  if (!record) fail(400, 'Choose an active assigned class')
}

const typeLabels = { multiple_choice: 'multiple choice', true_false: 'true / false', short_answer: 'short answer' }

function parseSelection(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const enabled = Boolean(input.enabled)
  const counts = {}
  const marks = {}
  for (const type of questionTypes) {
    const count = Number(input.counts?.[type] ?? 0)
    if (!Number.isInteger(count) || count < 0 || count > maxQuestions) fail(400, `Questions per student for ${typeLabels[type]} must be a whole number`)
    counts[type] = count
    const mark = Number(input.marks?.[type] ?? 1)
    if (!Number.isFinite(mark) || mark < 0.01 || mark > 1000) fail(400, `Marks for each ${typeLabels[type]} question must be between 0.01 and 1,000`)
    marks[type] = mark
  }
  if (enabled && !questionTypes.some((type) => counts[type] > 0)) fail(400, 'Give each student at least one question')
  return { enabled, counts, marks }
}

function sameSelection(next, current) {
  const enabled = Boolean(current?.enabled)
  if (Boolean(next.enabled) !== enabled) return false
  if (!enabled) return true
  return questionTypes.every((type) => next.counts[type] === Number(current.counts?.[type] || 0) && next.marks[type] === Number(current.marks?.[type] || 1))
}

function parseQuizInput(body, current = null) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const result = {}
  if ('title' in input) result.title = String(input.title).trim()
  if ('description' in input) result.description = String(input.description || '').trim()
  if ('instructions' in input) result.instructions = String(input.instructions || '').trim()
  if ('classId' in input || 'class' in input) result.class = input.classId ?? input.class
  if ('durationMinutes' in input) result.durationMinutes = Number(input.durationMinutes)
  if ('startDate' in input || 'availableFrom' in input) result.availableFrom = input.startDate ?? input.availableFrom
  if ('endDate' in input || 'dueDate' in input) result.dueDate = input.endDate ?? input.dueDate
  if ('showResults' in input) result.showResults = Boolean(input.showResults)
  if ('attemptLimit' in input) result.attemptLimit = Number(input.attemptLimit)
  if ('status' in input) result.status = input.status
  else if ('isPublished' in input) result.status = input.isPublished ? 'published' : 'draft'
  if ('questions' in input) {
    if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > maxQuestions) fail(400, `A quiz needs between 1 and ${maxQuestions.toLocaleString('en')} questions`)
    result.questions = input.questions.map(asQuestion)
  }
  if ('selection' in input) result.selection = parseSelection(input.selection)
  if ('lockdown' in input) result.lockdown = Boolean(input.lockdown)
  if ('waitForTeacher' in input) result.waitForTeacher = Boolean(input.waitForTeacher)
  if ('instantReview' in input) result.instantReview = Boolean(input.instantReview)
  if ('allowBack' in input) result.allowBack = Boolean(input.allowBack)
  if ('maxWarnings' in input) {
    result.maxWarnings = Number(input.maxWarnings)
    if (!Number.isInteger(result.maxWarnings) || result.maxWarnings < 0 || result.maxWarnings > 5) fail(400, 'Warnings before automatic submission must be between 0 and 5')
  }
  const questions = result.questions ?? current?.questions ?? []
  const selection = result.selection ?? (current?.selection?.enabled ? current.selection : null)
  if (selection?.enabled && ('selection' in result || 'questions' in result)) {
    for (const type of questionTypes) {
      const available = questions.filter((question) => (question.questionType || 'multiple_choice') === type).length
      if (selection.counts[type] > available) fail(400, `Each student can get at most ${available} ${typeLabels[type]} question${available === 1 ? '' : 's'}: that is how many are in the bank`)
    }
  }
  if (result.title !== undefined && (!result.title || result.title.length > 160)) fail(400, 'Title is required and must be 160 characters or less')
  if (result.durationMinutes !== undefined && (!Number.isInteger(result.durationMinutes) || result.durationMinutes < 1 || result.durationMinutes > 600)) fail(400, 'Quiz duration must be between 1 and 600 minutes')
  if (result.status && !validStatuses.includes(result.status)) fail(400, 'Choose draft, published, or closed status')
  if (result.startDate === '') result.availableFrom = new Date()
  if (result.endDate === '') result.dueDate = null
  if (result.availableFrom && Number.isNaN(new Date(result.availableFrom).getTime())) fail(400, 'Enter a valid quiz start date')
  if (result.dueDate && Number.isNaN(new Date(result.dueDate).getTime())) fail(400, 'Enter a valid quiz end date')
  if (result.attemptLimit !== undefined && (!Number.isInteger(result.attemptLimit) || result.attemptLimit < 1 || result.attemptLimit > 10)) fail(400, 'Attempt limit must be between 1 and 10')
  const startDate = result.availableFrom ?? current?.availableFrom
  const endDate = result.dueDate !== undefined ? result.dueDate : current?.dueDate
  if (startDate && endDate && new Date(endDate) <= new Date(startDate)) fail(400, 'End date must be after the start date')
  return result
}

export async function listTeacherQuizzesV2(req, res) {
  const quizzes = await Quiz.find({ createdBy: req.user._id }).populate('class', 'name classCode').sort({ updatedAt: -1 }).lean()
  const result = await Promise.all(quizzes.map(async (quiz) => ({ ...safeQuiz(quiz, { includeCorrect: true }), attemptsCount: await QuizAttempt.countDocuments({ quiz: quiz._id }) })))
  return res.json({ success: true, quizzes: result })
}

export async function createTeacherQuiz(req, res) {
  const input = parseQuizInput(req.body)
  await requireAssignedClass(req.user, input.class)
  if (!input.title || input.durationMinutes === undefined || !input.questions) fail(400, 'Add a title, duration, class, and at least one question')
  const quiz = await Quiz.create({ ...input, createdBy: req.user._id, status: input.status || 'draft' })
  if (quiz.status === 'published') { await notifyClassStudents(quiz.class, { type: 'new_quiz', title: 'New quiz available', message: `${quiz.title} is ready for your class.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-published:${quiz._id}`); queueEmailTask('quiz', () => emailQuizPublished(quiz._id)) }
  await quiz.populate('class', 'name classCode')
  return res.status(201).json({ success: true, quiz: safeQuiz(quiz, { includeCorrect: true }) })
}

export async function getTeacherQuiz(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  await quiz.populate('class', 'name classCode')
  return res.json({ success: true, quiz: safeQuiz(quiz, { includeCorrect: true }) })
}

export async function updateTeacherQuiz(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const input = parseQuizInput(req.body, quiz)
  const previousStatus = quizStatusOf(quiz)
  const wasPublished = quiz.status === 'published' || quiz.isPublished
  if ('class' in input) await requireAssignedClass(req.user, input.class)
  const hasAttempts = await QuizAttempt.exists({ quiz: quiz._id })
  if (hasAttempts && 'questions' in input) fail(409, 'Questions are locked after a student starts this quiz')
  if (hasAttempts && 'selection' in input && !sameSelection(input.selection, quiz.selection)) fail(409, 'Questions per student and marks are locked after a student starts this quiz')
  if (hasAttempts && 'class' in input && String(input.class) !== String(quiz.class)) fail(409, 'A quiz class cannot change after students start attempts')
  for (const [key, value] of Object.entries(input)) quiz.set(key, value)
  await quiz.save()
  if (!wasPublished && quiz.status === 'published') { await notifyClassStudents(quiz.class, { type: 'new_quiz', title: 'New quiz available', message: `${quiz.title} is ready for your class.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-published:${quiz._id}`); queueEmailTask('quiz', () => emailQuizPublished(quiz._id)) }
  const copiesUpdated = await syncQuizCopies(req.user, quiz, previousStatus)
  await quiz.populate('class', 'name classCode')
  return res.json({ success: true, copiesUpdated, quiz: safeQuiz(quiz, { includeCorrect: true }) })
}

async function announceQuiz(quiz) {
  await notifyClassStudents(quiz.class, { type: 'new_quiz', title: 'New quiz available', message: `${quiz.title} is ready for your class.`, senderId: quiz.createdBy, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-published:${quiz._id}`)
  queueEmailTask('quiz', () => emailQuizPublished(quiz._id))
}

const quizStatusOf = (quiz) => (quiz.status === 'draft' && quiz.isPublished ? 'published' : quiz.status)

const syncQuizCopies = (user, quiz, previousStatus) => syncCopiesStatus({
  Model: Quiz,
  source: quiz,
  previousStatus,
  status: quiz.status,
  statusOf: quizStatusOf,
  authorize: async (copy) => {
    if (String(copy.createdBy) !== String(user._id)) fail(403, 'Not your quiz')
    if (quiz.status === 'published') await requireAssignedClass(user, copy.class)
    if (quiz.status === 'draft' && await QuizAttempt.exists({ quiz: copy._id })) fail(409, 'A quiz with student attempts cannot be moved back to draft')
  },
  announce: announceQuiz,
})

export async function postQuizToClasses(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const result = await postToClasses({
    Model: Quiz,
    source: quiz,
    classIds: req.body?.classIds,
    authorize: (classId) => requireAssignedClass(req.user, classId),
    build: () => {
      const { title, description, instructions, durationMinutes, availableFrom, dueDate, attemptLimit, questions, selection, lockdown, maxWarnings, waitForTeacher, instantReview, allowBack } = quiz.toObject()
      const status = quizStatusOf(quiz)
      // Each copy gets its own seed (set on create), so its students draw independently.
      return { fields: { title, description, instructions, durationMinutes, availableFrom, dueDate, attemptLimit, status, showResults: quiz.showResults, questions: questions.map(({ _id, ...question }) => question), selection, lockdown, maxWarnings, waitForTeacher, instantReview, allowBack, openedAt: null, createdBy: req.user._id } }
    },
    announce: async (copy) => { if (copy.status === 'published') await announceQuiz(copy) },
  })
  return res.status(201).json({ success: true, ...result })
}

export async function updateTeacherQuizStatus(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const status = req.body?.status
  if (!validStatuses.includes(status)) fail(400, 'Choose draft, published, or closed status')
  if (status === 'draft' && await QuizAttempt.exists({ quiz: quiz._id })) fail(409, 'A quiz with student attempts cannot be moved back to draft')
  if (status === 'published') {
    await requireAssignedClass(req.user, quiz.class)
    if (!quiz.questions.length) fail(400, 'Add at least one question before publishing')
    // Reopening can set a new close time (or none) for this quiz and its copies in other classes.
    if (req.body && 'endDate' in req.body) {
      const endDate = req.body.endDate ? new Date(req.body.endDate) : null
      if (endDate && Number.isNaN(endDate.getTime())) fail(400, 'Enter a valid close time')
      if (endDate && endDate <= new Date()) fail(400, 'Choose a close time in the future')
      quiz.dueDate = endDate
      if (endDate && quiz.availableFrom && quiz.availableFrom >= endDate) quiz.availableFrom = new Date()
      if (quiz.postGroup) await Quiz.updateMany({ postGroup: quiz.postGroup, createdBy: req.user._id, _id: { $ne: quiz._id } }, { $set: { dueDate: endDate } })
    }
    if (quiz.dueDate && quiz.dueDate <= new Date()) fail(400, 'Set an end date in the future before publishing')
  }
  const wasPublished = quiz.status === 'published' || quiz.isPublished
  const previousStatus = quizStatusOf(quiz)
  quiz.status = status
  await quiz.save()
  if (!wasPublished && status === 'published') { await notifyClassStudents(quiz.class, { type: 'new_quiz', title: 'New quiz available', message: `${quiz.title} is ready for your class.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-published:${quiz._id}`); queueEmailTask('quiz', () => emailQuizPublished(quiz._id)) }
  const copiesUpdated = await syncQuizCopies(req.user, quiz, previousStatus)
  return res.json({ success: true, copiesUpdated, quiz: safeQuiz(quiz) })
}

/** Teacher opens a waiting quiz so students can start it, or stops new starts again. */
export async function updateTeacherQuizOpen(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  if (typeof req.body?.open !== 'boolean') fail(400, 'Choose whether the quiz is open')
  if (req.body.open && quizStatusOf(quiz) !== 'published') fail(409, 'Publish the quiz before opening it')
  const wasOpen = isQuizOpen(quiz)
  quiz.waitForTeacher = true
  quiz.openedAt = req.body.open ? (quiz.openedAt || new Date()) : null
  await quiz.save()
  if (!wasOpen && req.body.open) {
    await notifyClassStudents(quiz.class, { type: 'new_quiz', title: 'Quiz is open now', message: `${quiz.title} is open. You can start it now.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-opened:${quiz._id}:${quiz.openedAt.getTime()}`)
  }
  await quiz.populate('class', 'name classCode')
  return res.json({ success: true, quiz: safeQuiz(quiz, { includeCorrect: true }) })
}

/**
 * Opens the quiz for chosen students only, for example after it closed: each may start it until
 * `until`. With several classes, each student is added to their own class's copy. `until: null` removes it.
 */
export async function setQuizExtensions(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const studentIds = [...new Set((Array.isArray(req.body?.studentIds) ? req.body.studentIds : []).map(String))]
  if (!studentIds.length || studentIds.length > 500 || !studentIds.every((id) => mongoose.isValidObjectId(id))) fail(400, 'Choose at least one student')
  const until = req.body?.until ? new Date(req.body.until) : null
  if (until && (Number.isNaN(until.getTime()) || until <= new Date())) fail(400, 'Choose a time in the future')
  const copies = quiz.postGroup ? await Quiz.find({ postGroup: quiz.postGroup, createdBy: req.user._id }) : [quiz]
  const students = await User.find({ _id: { $in: studentIds }, role: 'student' }).select('_id class fullName').lean()
  if (students.length !== studentIds.length) fail(400, 'Some students were not found')
  const changed = new Set()
  for (const student of students) {
    const copy = copies.find((item) => String(item.class) === String(student.class))
    if (!copy) fail(400, `${student.fullName} is not in a class that has this quiz`)
    await requireAssignedClass(req.user, copy.class)
    copy.extensions = (copy.extensions || []).filter((item) => String(item.student) !== String(student._id))
    if (until) copy.extensions.push({ student: student._id, until })
    changed.add(copy)
  }
  for (const copy of changed) await copy.save()
  if (until) {
    await notifyUsers(students.map((student) => student._id), { type: 'new_quiz', title: 'Quiz opened for you', message: `${quiz.title} is open for you until ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(until)}.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-extension:${quiz._id}:${until.getTime()}`)
  }
  return res.json({ success: true, updated: students.length, extensions: copies.flatMap((copy) => (copy.extensions || []).map((item) => ({ student: item.student, until: item.until }))) })
}

export async function updateQuizResults(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  if (typeof req.body?.showResults !== 'boolean') fail(400, 'Choose whether quiz results should be released')
  const previouslyReleased = quiz.showResults
  quiz.showResults = req.body.showResults
  await quiz.save()
  if (!previouslyReleased && quiz.showResults) {
    const studentIds = await QuizAttempt.distinct('student', { quiz: quiz._id })
    await notifyUsers(studentIds, { type: 'quiz_results_released', title: 'Quiz results released', message: `Results for ${quiz.title} are now available.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-results:${quiz._id}`)
  }
  return res.json({ success: true, showResults: quiz.showResults })
}

function pendingManualAnswers(quiz, attempt) {
  return attemptQuestions(quiz, attempt).some((question) => {
    if (question.questionType !== 'short_answer') return false
    const answer = attempt.answers.find((item) => String(item.question) === String(question._id))
    return Boolean(answer?.textAnswer?.trim()) && answer.marksAwarded === null
  })
}

const isFinished = (attempt) => ['submitted', 'auto_submitted', 'graded', 'expired'].includes(attempt.status)
/** Correct answers are shown to the student: released by the teacher, or right after finishing. */
// Submitted by the system because the student left the quiz screen: the questions stay closed to them.
const closedForLeaving = (attempt) => attempt.autoSubmitReason === 'leaves'
// A quiz with an end time keeps its questions closed until that time, so students who finish
// early cannot pass the answers on; then every student's review opens together.
// The quiz ends at its close time, or later while a student it was opened for still has time.
const endOf = (quiz) => {
  const times = [quiz.dueDate, ...(quiz.extensions || []).map((item) => item.until)].filter(Boolean).map((value) => new Date(value).getTime())
  return quiz.dueDate && times.length ? new Date(Math.max(...times)) : null
}
const beforeEnd = (quiz, now = new Date()) => Boolean(quiz.dueDate) && now < endOf(quiz)
const reviewOpen = (quiz, attempt) => isFinished(attempt) && !closedForLeaving(attempt) && (Boolean(quiz.showResults) || !beforeEnd(quiz))
const answersReleased = (quiz, attempt) => !closedForLeaving(attempt) && (Boolean(quiz.showResults) || (isFinished(attempt) && (quiz.dueDate ? !beforeEnd(quiz) : Boolean(quiz.instantReview))))

function scoreAvailableToStudent(quiz, attempt) {
  // With instant review the score shows at once; written answers still waiting are marked pending.
  if (quiz.instantReview && isFinished(attempt) && !closedForLeaving(attempt)) return true
  // Submitted for leaving the quiz screen: the marks wait until the teacher releases results.
  if (closedForLeaving(attempt) && !quiz.showResults) return false
  const hasManualQuestions = attemptQuestions(quiz, attempt).some((question) => question.questionType === 'short_answer')
  return hasManualQuestions
    ? attempt.status === 'graded'
    : ['submitted', 'auto_submitted', 'graded'].includes(attempt.status)
}

const leaveReasons = ['tab_hidden', 'window_blur', 'fullscreen_exit', 'exit_button', 'page_leave']
const isActive = (attempt) => attempt.status === 'in_progress' || attempt.status === 'in-progress'

export async function listTeacherQuizAttempts(req, res) {
  const quiz = await ownedQuiz(req.user._id, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const attempts = await QuizAttempt.find({ quiz: quiz._id }).populate('student', 'fullName email studentId profileImage').sort({ startedAt: -1 }).exec()
  return res.json({ success: true, quiz: safeQuiz(quiz, { includeCorrect: true }), attempts: attempts.map((attempt) => ({
    ...safeAttempt(attempt, { withAnswers: true }),
    student: attempt.student,
    pendingManualGrading: pendingManualAnswers(quiz, attempt),
    questionIds: attemptQuestions(quiz, attempt).map((question) => String(question._id)),
    leaves: (attempt.leaves || []).map(({ reason, at }) => ({ reason, at })),
    strikes: attempt.strikes || 0,
    remainingMs: attempt.remainingMs ?? null,
    reopens: (attempt.reopens || []).map(({ mode, at, previousScore, previousStatus }) => ({ mode, at, previousScore, previousStatus })),
  })) })
}

/**
 * Marks and closes an attempt. reason: null for the student's own submit, 'time' when the
 * timer ran out, 'leaves' when the student left the locked quiz screen too many times.
 */
async function finalizeAttempt(quiz, attempt, reason = null) {
  if (!isActive(attempt)) return attempt
  const automatic = Boolean(reason)
  const now = new Date()
  const answersByQuestion = new Map(attempt.answers.map((answer) => [String(answer.question), answer]))
  let score = 0
  for (const question of attemptQuestions(quiz, attempt)) {
    let answer = answersByQuestion.get(String(question._id))
    if (!answer) {
      answer = { question: question._id, textAnswer: '', marksAwarded: 0 }
      attempt.answers.push(answer)
      answersByQuestion.set(String(question._id), answer)
    }
    if (question.questionType === 'short_answer') {
      if (!answer.textAnswer?.trim()) answer.marksAwarded = 0
      else answer.marksAwarded = null
    } else {
      answer.marksAwarded = answer.selectedOption === question.correctOption ? question.points : 0
    }
    if (answer.marksAwarded !== null) score += Number(answer.marksAwarded || 0)
  }
  score = roundMarks(score)
  const status = automatic ? 'auto_submitted' : 'submitted'
  let gradedAt = null
  if (!automatic && !pendingManualAnswers(quiz, attempt)) {
    gradedAt = now
  }
  const leftEarly = reason === 'leaves'
  const finalized = await QuizAttempt.findOneAndUpdate(
    { _id: attempt._id, status: { $in: ['in_progress', 'in-progress'] } },
    { $set: {
      answers: attempt.answers, score, status: gradedAt ? 'graded' : status, gradedAt,
      submittedAt: reason === 'time' ? attempt.endsAt : now,
      autoSubmitReason: reason,
      remainingMs: leftEarly ? Math.max(0, attempt.endsAt.getTime() - now.getTime()) : null,
    }, $unset: { activeKey: 1 } },
    { new: true, runValidators: true },
  )
  if (finalized) {
    if (pendingManualAnswers(quiz, finalized)) await createNotification({ recipientId: quiz.createdBy, type: 'quiz_completed', title: 'Quiz responses need grading', message: 'A student submitted written answers for a quiz.', relatedEntityType: 'quiz', relatedEntityId: quiz._id, dedupeKey: `quiz-manual-grading:${finalized._id}` })
    if (leftEarly) await createNotification({ recipientId: quiz.createdBy, type: 'quiz_completed', title: 'Quiz submitted automatically', message: `A student left the quiz screen of ${quiz.title} too many times, so their attempt was submitted. You can reopen it from the attempts list.`, relatedEntityType: 'quiz', relatedEntityId: quiz._id, dedupeKey: `quiz-left:${finalized._id}:${now.getTime()}` })
    return finalized
  }
  const current = await QuizAttempt.findById(attempt._id).exec()
  return current
}

/** The time this student may still start the quiz until, when the teacher opened it for them. */
function extensionFor(quiz, studentId, now = new Date()) {
  const extension = (quiz.extensions || []).find((item) => String(item.student) === String(studentId) && new Date(item.until) > now)
  return extension ? new Date(extension.until) : null
}

async function expireIfNeeded(quiz, attempt) {
  const now = new Date()
  if (isActive(attempt) && attempt.endsAt <= now) return finalizeAttempt(quiz, attempt, 'time')
  return attempt
}

function availableQuizQuery(classId) {
  return { class: classId, $or: [{ status: { $in: ['published', 'closed'] } }, { status: { $exists: false }, isPublished: true }] }
}

export async function listStudentQuizzesV2(req, res) {
  const quizzes = await Quiz.find(availableQuizQuery(req.user.class)).sort({ createdAt: -1, availableFrom: -1 }).lean()
  const attempts = await QuizAttempt.find({ student: req.user._id, quiz: { $in: quizzes.map((quiz) => quiz._id) } }).sort({ startedAt: -1 }).lean()
  const grouped = new Map()
  for (const attempt of attempts) {
    const key = String(attempt.quiz)
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push(attempt)
  }
  return res.json({ success: true, quizzes: quizzes.map((quiz) => {
    const history = (grouped.get(String(quiz._id)) || []).map((attempt) => {
      const item = safeAttempt(attempt)
      item.scoreAvailable = scoreAvailableToStudent(quiz, attempt)
      item.reviewOpen = reviewOpen(quiz, attempt)
      if (!item.scoreAvailable) { item.score = null; item.maxScore = null }
      return item
    })
    const latest = history[0] || null
    // No question text here: in bank mode each student only ever sees their own questions.
    const summary = { ...quizSummaryForStudent(quiz), attempt: latest, attempts: history, resultsReleased: Boolean(quiz.showResults) }
    delete summary.extensions
    // Opened for this student alone: show it as open until their own time.
    const extendedUntil = extensionFor(quiz, req.user._id)
    if (extendedUntil) Object.assign(summary, { status: 'published', isOpen: true, startDate: quiz.availableFrom && quiz.availableFrom < new Date() ? quiz.availableFrom : new Date(), endDate: extendedUntil, extendedUntil })
    return summary
  }) })
}

async function studentQuiz(req, quizId) {
  if (!mongoose.isValidObjectId(quizId)) fail(400, 'A valid quiz ID is required')
  // A whole class often opens or starts the same quiz at once: load it once and give each
  // request its own document built from that copy. Teacher edits clear the cache.
  const quiz = await cached(`student-quiz:${quizId}:${req.user.class}`, 15_000, () => Quiz.findOne({ _id: quizId, ...availableQuizQuery(req.user.class) }).lean())
  return quiz ? Quiz.hydrate(quiz) : null
}

export async function getStudentQuiz(req, res) {
  const quiz = await studentQuiz(req, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  return res.json({ success: true, quiz: quizSummaryForStudent(quiz), resultsReleased: Boolean(quiz.showResults) })
}

/**
 * Draws a question set for one student. Takes a new student number from the quiz counter and,
 * when another attempt already has exactly the same questions and the bank allows a different
 * set, tries the next numbers.
 */
async function drawQuestionSet(quiz, options = {}) {
  const totalBank = quiz.questions.length
  const perStudent = Object.values(countsFor(quiz)).reduce((sum, count) => sum + count, 0)
  const seed = quiz.selectionSeed || String(quiz._id)
  let best = null
  for (let tries = 0; tries < 5; tries += 1) {
    const slot = await nextSelectionSlot(quiz._id)
    const allocation = allocateQuestions(quiz, slot, { ...options, seed })
    const key = setKey(allocation.map(({ question }) => question._id))
    best = { allocation, key }
    // When every student gets the whole bank, all sets are the same by design.
    if (perStudent >= totalBank || !(await QuizAttempt.exists({ quiz: quiz._id, setKey: key }))) break
  }
  const questionSet = toQuestionSet(best.allocation)
  const maxScore = roundMarks(best.allocation.reduce((sum, { question }) => sum + Number(question.points), 0))
  return { questionSet, setKey: best.key, maxScore, questionIds: best.allocation.map(({ question }) => question._id) }
}

function attemptPayload(quiz, attempt, serverNow = new Date()) {
  return { success: true, attempt: studentAttempt(quiz, attempt), quiz: quizForAttempt(quiz, attempt), serverNow }
}

export async function startStudentQuiz(req, res) {
  const quiz = await studentQuiz(req, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  const now = new Date()
  let previous = await QuizAttempt.find({ quiz: quiz._id, student: req.user._id }).sort({ startedAt: -1 }).exec()
  for (const item of previous) await expireIfNeeded(quiz, item)
  previous = await QuizAttempt.find({ quiz: quiz._id, student: req.user._id }).sort({ startedAt: -1 }).exec()
  const active = previous.find((item) => isActive(item) && item.endsAt > now)
  if (active) return res.json(attemptPayload(quiz, active, now))
  // Opened for this student by the teacher: the quiz times and status do not apply, only their own time.
  const extendedUntil = extensionFor(quiz, req.user._id, now)
  if (!extendedUntil) {
    if (quiz.status !== 'published' && quiz.isPublished !== true) fail(403, 'This quiz is closed to new attempts')
    const start = quiz.availableFrom || quiz.createdAt
    if (start && now < start) fail(403, 'This quiz is not available yet')
    if (quiz.dueDate && now >= quiz.dueDate) fail(403, 'The quiz availability window has ended')
    if (!isQuizOpen(quiz)) fail(403, 'Your teacher has not opened this quiz yet. It will open here when they do.')
  }
  const attemptLimit = quiz.attemptLimit || 1
  const finished = previous.filter((item) => ['submitted', 'auto_submitted', 'graded', 'expired'].includes(item.status))
  if (finished.length >= attemptLimit) fail(409, 'You have used all available attempts')
  const closesAt = extendedUntil || quiz.dueDate
  const expiresAt = new Date(Math.min(now.getTime() + quiz.durationMinutes * 60_000, closesAt ? closesAt.getTime() : Infinity))
  // A retake prefers questions this student has not had yet.
  const seen = new Set(previous.flatMap((item) => item.seenQuestions || []).map(String))
  const draw = await drawQuestionSet(quiz, { exclude: seen })
  try {
    const attempt = await QuizAttempt.create({
      quiz: quiz._id, student: req.user._id, startedAt: now, endsAt: expiresAt, maxScore: draw.maxScore, status: 'in_progress', activeKey: `${quiz._id}:${req.user._id}`,
      questionSet: draw.questionSet, setKey: draw.setKey, seenQuestions: draw.questionIds,
    })
    return res.status(201).json(attemptPayload(quiz, attempt, now))
  } catch (error) {
    if (error.code === 11000) {
      const activeAttempt = await QuizAttempt.findOne({ quiz: quiz._id, student: req.user._id, status: 'in_progress' }).exec()
      if (activeAttempt) return res.json(attemptPayload(quiz, activeAttempt))
    }
    throw error
  }
}

export async function getStudentQuizAttempt(req, res) {
  const quiz = await studentQuiz(req, req.params.id)
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz not found' })
  let attempt = await QuizAttempt.findOne({ quiz: quiz._id, student: req.user._id, status: { $in: ['in_progress', 'in-progress'] } }).sort({ startedAt: -1 }).exec()
  if (!attempt) return res.status(404).json({ success: false, message: 'There is no active attempt for this quiz' })
  attempt = await expireIfNeeded(quiz, attempt)
  return res.json(attemptPayload(quiz, attempt))
}

async function ownAttempt(studentId, attemptId) {
  if (!mongoose.isValidObjectId(attemptId)) fail(400, 'A valid attempt ID is required')
  const attempt = await QuizAttempt.findOne({ _id: attemptId, student: studentId }).exec()
  if (!attempt) fail(404, 'Quiz attempt not found')
  const quiz = await Quiz.findById(attempt.quiz).exec()
  if (!quiz || String(quiz.class) !== String((await User.findById(studentId).select('class').lean())?.class)) fail(404, 'Quiz attempt not found')
  return { attempt, quiz }
}

export async function saveStudentQuizAnswers(req, res) {
  const { attempt, quiz } = await ownAttempt(req.user._id, req.params.attemptId)
  const currentAttempt = await expireIfNeeded(quiz, attempt)
  if (currentAttempt.status !== 'in_progress') return res.status(409).json({ success: false, message: 'This quiz attempt is no longer accepting answers', attempt: safeAttempt(currentAttempt, { withAnswers: true }) })
  if (!Array.isArray(req.body?.answers)) fail(400, 'Answers must be provided as a list')
  const ordered = attemptQuestions(quiz, currentAttempt)
  const questionMap = new Map(ordered.map((question) => [String(question._id), question]))
  const indexOf = new Map(ordered.map((question, index) => [String(question._id), index]))
  // Without going back, questions before the furthest one reached are closed: their answers stay as saved.
  const forwardOnly = !quiz.allowBack
  const position = forwardOnly ? (currentAttempt.position || 0) : 0
  const requested = Number.isInteger(req.body.position) ? Math.min(Math.max(req.body.position, 0), ordered.length - 1) : position
  const incoming = new Map()
  for (const value of req.body.answers) {
    const id = String(value.questionId || value.question || '')
    const question = questionMap.get(id)
    if (!question || incoming.has(id)) fail(400, 'Answer list contains an unknown or duplicate question')
    if (forwardOnly && indexOf.get(id) < position) { incoming.set(id, null); continue }
    const answer = { question: question._id }
    if (question.questionType === 'short_answer') {
      answer.textAnswer = String(value.textAnswer || '').slice(0, 10000)
      if ('selectedOption' in value) fail(400, 'Short answer questions require a text response')
    } else {
      const shown = Number(value.selectedOption)
      if (!Number.isInteger(shown) || shown < 0 || shown >= question.options.length) fail(400, 'Choose one of the listed answer options')
      // The student picked a position in their (possibly shuffled) list: store the original option.
      const order = optionOrderOf(currentAttempt, question._id)
      answer.selectedOption = order ? order[shown] : shown
      answer.textAnswer = ''
    }
    answer.marksAwarded = null
    incoming.set(id, answer)
  }
  const saved = new Map(currentAttempt.answers.map((answer) => [String(answer.question), answer.toObject()]))
  for (const [id, value] of incoming) if (value) saved.set(id, value)
  const serverNow = new Date()
  const updated = await QuizAttempt.findOneAndUpdate(
    { _id: currentAttempt._id, status: { $in: ['in_progress', 'in-progress'] }, endsAt: { $gt: serverNow } },
    { $set: { answers: [...saved.values()] }, $max: { position: requested } },
    { new: true, runValidators: true },
  )
  if (!updated) {
    const fresh = await QuizAttempt.findById(currentAttempt._id).exec()
    if (fresh?.status === 'in_progress' && fresh.endsAt <= serverNow) await expireIfNeeded(quiz, fresh)
    return res.status(409).json({ success: false, message: 'This quiz attempt is no longer accepting answers', attempt: fresh ? safeAttempt(fresh) : undefined })
  }
  return res.json({ success: true, attempt: studentAttempt(quiz, updated), serverNow })
}

/** The student left the locked quiz screen. After the allowed warnings, the attempt is submitted. */
export async function recordStudentQuizLeave(req, res) {
  let { attempt, quiz } = await ownAttempt(req.user._id, req.params.attemptId)
  attempt = await expireIfNeeded(quiz, attempt)
  if (!isActive(attempt)) return res.status(409).json({ success: false, message: 'This attempt has already been submitted', submitted: true, attempt: safeAttempt(attempt) })
  const reason = String(req.body?.reason || '')
  if (!leaveReasons.includes(reason)) fail(400, 'Unknown reason for leaving the quiz')
  if (quiz.lockdown === false) return res.json({ success: true, counted: false, attempt: studentAttempt(quiz, attempt) })
  const now = new Date()
  // One departure often fires several browser events (blur, hidden tab, fullscreen exit): count it once.
  const counted = await QuizAttempt.findOneAndUpdate(
    { _id: attempt._id, status: { $in: ['in_progress', 'in-progress'] }, $or: [{ lastLeaveAt: null }, { lastLeaveAt: { $lte: new Date(now.getTime() - 3000) } }] },
    { $push: { leaves: { reason, at: now } }, $inc: { strikes: 1 }, $set: { lastLeaveAt: now } },
    { new: true },
  )
  if (!counted) {
    const fresh = await QuizAttempt.findById(attempt._id).exec()
    return res.json({ success: true, counted: false, submitted: !isActive(fresh), attempt: studentAttempt(quiz, fresh) })
  }
  const maxWarnings = quiz.maxWarnings ?? 2
  if (counted.strikes > maxWarnings) {
    const finalized = await finalizeAttempt(quiz, counted, 'leaves')
    return res.json({ success: true, counted: true, submitted: true, attempt: safeAttempt(finalized) })
  }
  return res.json({ success: true, counted: true, submitted: false, attempt: studentAttempt(quiz, counted) })
}

export async function submitStudentQuizAttempt(req, res) {
  let { attempt, quiz } = await ownAttempt(req.user._id, req.params.attemptId)
  attempt = await expireIfNeeded(quiz, attempt)
  if (attempt.status !== 'in_progress') return res.status(409).json({ success: false, message: 'This attempt has already been submitted', attempt: safeAttempt(attempt) })
  attempt = await finalizeAttempt(quiz, attempt)
  const output = safeAttempt(attempt)
  const resultsReleased = scoreAvailableToStudent(quiz, attempt)
  if (!resultsReleased) { output.score = null; output.maxScore = null }
  return res.json({ success: true, attempt: output, resultsReleased, detailsReleased: answersReleased(quiz, attempt), reviewOpen: reviewOpen(quiz, attempt), reviewOpensAt: endOf(quiz) })
}

export async function getStudentQuizResult(req, res) {
  let { attempt, quiz } = await ownAttempt(req.user._id, req.params.attemptId)
  if (isActive(attempt)) attempt = await expireIfNeeded(quiz, attempt)
  if (!scoreAvailableToStudent(quiz, attempt)) return res.json({ success: true, released: false, status: safeAttempt(attempt).status })
  const detailsReleased = answersReleased(quiz, attempt)
  const result = safeAttempt(attempt, { withAnswers: detailsReleased })
  const questions = attemptQuestions(quiz, attempt)
  // Before the end time the student sees the score only, not the questions.
  if (beforeEnd(quiz) && !quiz.showResults) {
    result.questions = []
    return res.json({ success: true, released: true, detailsReleased: false, reviewOpensAt: endOf(quiz), result })
  }
  if (detailsReleased) {
    result.questions = questions.map((question) => {
      const answer = attempt.answers.find((item) => String(item.question) === String(question._id))
      return { ...safeQuestion(question, true), selectedOption: answer?.selectedOption, textAnswer: answer?.textAnswer || '', marksAwarded: answer?.marksAwarded ?? null, feedback: answer?.feedback || '' }
    })
  } else {
    result.questions = questions.map((question) => {
      const answer = attempt.answers.find((item) => String(item.question) === String(question._id))
      return { id: String(question._id), questionText: question.prompt, questionType: question.questionType, marks: question.points, marksAwarded: answer?.marksAwarded ?? null }
    })
  }
  return res.json({ success: true, released: true, detailsReleased, result })
}

export async function getStudentQuizReview(req, res) {
  let { attempt, quiz } = await ownAttempt(req.user._id, req.params.attemptId)
  if (isActive(attempt)) attempt = await expireIfNeeded(quiz, attempt)
  if (isActive(attempt)) fail(409, 'Submit this quiz before reviewing it')
  if (closedForLeaving(attempt)) fail(403, 'This quiz was submitted by the system because you left the quiz screen, so its questions cannot be reviewed. Ask your teacher if it should be reopened.')
  if (!reviewOpen(quiz, attempt)) fail(403, 'The review opens for everyone when the quiz ends.')
  const detailsReleased = answersReleased(quiz, attempt)
  const scoreReleased = scoreAvailableToStudent(quiz, attempt)
  // Options are shown in their original order here, with the original option the student chose.
  const questions = attemptQuestions(quiz, attempt).map((question) => {
    const answer = attempt.answers.find((item) => String(item.question) === String(question._id))
    const selectedOption = Number.isInteger(answer?.selectedOption) ? answer.selectedOption : null
    const textAnswer = answer?.textAnswer || ''
    const item = { ...safeQuestion(question, detailsReleased), selectedOption, textAnswer }
    if (scoreReleased) { item.marksAwarded = answer?.marksAwarded ?? null; item.feedback = answer?.feedback || '' }
    const answered = question.questionType === 'short_answer' ? Boolean(textAnswer.trim()) : selectedOption !== null
    // correct | wrong | unanswered | pending (written answer not graded yet) | answered (not released)
    if (!answered) item.result = 'unanswered'
    else if (question.questionType === 'short_answer') item.result = !scoreReleased || answer.marksAwarded === null ? 'pending' : answer.marksAwarded >= question.points ? 'correct' : answer.marksAwarded > 0 ? 'partial' : 'wrong'
    else item.result = detailsReleased ? (selectedOption === question.correctOption ? 'correct' : 'wrong') : 'answered'
    return item
  })
  const output = safeAttempt(attempt)
  if (!scoreReleased) { output.score = null; output.maxScore = null }
  return res.json({ success: true, readOnly: true, detailsReleased, scoreReleased, pendingGrading: questions.filter((item) => item.result === 'pending').length, quiz: { _id: quiz._id, title: quiz.title }, attempt: output, questions })
}

export async function gradeTeacherQuizAnswer(req, res) {
  const { attemptId } = req.params
  if (!mongoose.isValidObjectId(attemptId)) fail(400, 'A valid attempt ID is required')
  let attempt = await QuizAttempt.findById(attemptId).exec()
  if (!attempt) return res.status(404).json({ success: false, message: 'Quiz attempt not found' })
  const quiz = await Quiz.findOne({ _id: attempt.quiz, createdBy: req.user._id }).exec()
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz attempt not found' })
  attempt = await expireIfNeeded(quiz, attempt)
  if (isActive(attempt)) fail(409, 'Wait until the student submits before grading')
  const questionId = String(req.body?.questionId || '')
  const question = attemptQuestions(quiz, attempt).find((item) => String(item._id) === questionId)
  if (!question) fail(404, 'Quiz question not found')
  const answer = attempt.answers.find((item) => String(item.question) === questionId)
  if (!answer) fail(409, 'The student has no answer record for this question')
  const marks = Number(req.body?.marksAwarded)
  if (!Number.isFinite(marks) || marks < 0 || marks > question.points) fail(400, `Marks must be between 0 and ${question.points}`)
  answer.marksAwarded = marks
  answer.feedback = String(req.body.feedback || '').trim().slice(0, 3000)
  attempt.score = roundMarks(attempt.answers.reduce((sum, item) => sum + (item.marksAwarded === null ? 0 : Number(item.marksAwarded || 0)), 0))
  if (!pendingManualAnswers(quiz, attempt)) { attempt.status = 'graded'; attempt.gradedAt = new Date() }
  await attempt.save()
  if (attempt.status === 'graded') {
    await createNotification({ recipientId: attempt.student, type: 'quiz_results_released', title: 'Quiz marks are ready', message: `Your marks for ${quiz.title} are ready to view.`, senderId: quiz.createdBy, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-marks-ready:${attempt._id}`)
  }
  return res.json({ success: true, attempt: safeAttempt(attempt, { withAnswers: true }), pendingManualGrading: pendingManualAnswers(quiz, attempt) })
}

const reopenModes = ['continue', 'restart_new', 'restart_mix']

/**
 * Teacher reopens a finished attempt for its student.
 * continue: the same questions, saved answers and the time that was left.
 * restart_new: a fresh attempt with questions this student has not had.
 * restart_mix: a fresh attempt with about half of the previous questions and the rest new.
 */
export async function reopenTeacherQuizAttempt(req, res) {
  const { attemptId } = req.params
  if (!mongoose.isValidObjectId(attemptId)) fail(400, 'A valid attempt ID is required')
  const mode = String(req.body?.mode || '')
  if (!reopenModes.includes(mode)) fail(400, 'Choose continue, restart with new questions, or restart with old and new questions')
  let attempt = await QuizAttempt.findById(attemptId).exec()
  if (!attempt) return res.status(404).json({ success: false, message: 'Quiz attempt not found' })
  const quiz = await Quiz.findOne({ _id: attempt.quiz, createdBy: req.user._id }).exec()
  if (!quiz) return res.status(404).json({ success: false, message: 'Quiz attempt not found' })
  attempt = await expireIfNeeded(quiz, attempt)
  if (isActive(attempt)) fail(409, 'This attempt is still in progress')
  const latest = await QuizAttempt.findOne({ quiz: quiz._id, student: attempt.student }).sort({ startedAt: -1 }).select('_id status').lean()
  if (String(latest?._id) !== String(attempt._id)) fail(409, 'Only the student\'s latest attempt can be reopened')
  const now = new Date()
  const reopen = { mode, at: now, by: req.user._id, previousScore: attempt.score ?? null, previousStatus: attempt.status }
  const common = { status: 'in_progress', submittedAt: null, gradedAt: null, score: null, autoSubmitReason: null, remainingMs: null, strikes: 0, position: 0, lastLeaveAt: null, activeKey: `${quiz._id}:${attempt.student}` }
  let update
  if (mode === 'continue') {
    const remaining = attempt.remainingMs ?? Math.max(0, attempt.endsAt.getTime() - (attempt.submittedAt || attempt.endsAt).getTime())
    if (remaining < 5000) fail(409, 'No time was left on this attempt. Restart it instead.')
    // Drop the empty answers added at submission, and clear marks so they are worked out again.
    const answers = attempt.answers
      .filter((answer) => Number.isInteger(answer.selectedOption) || answer.textAnswer?.trim())
      .map((answer) => ({ ...answer.toObject(), marksAwarded: null, feedback: '' }))
    update = { ...common, answers, position: attempt.position || 0, endsAt: new Date(now.getTime() + remaining) }
  } else {
    const previousIds = attemptQuestions(quiz, attempt).map((question) => String(question._id))
    const otherAttempts = await QuizAttempt.find({ quiz: quiz._id, student: attempt.student }).select('seenQuestions').lean()
    const seen = new Set([...previousIds, ...(attempt.seenQuestions || []).map(String), ...otherAttempts.flatMap((item) => (item.seenQuestions || []).map(String))])
    const counts = countsFor(quiz)
    const bank = bankByType(quiz.questions)
    let keep = []
    if (mode === 'restart_mix') {
      // About half of each type comes back from the previous attempt.
      for (const type of questionTypes) {
        const previousOfType = shuffle(bank[type].filter((question) => previousIds.includes(String(question._id))))
        keep.push(...previousOfType.slice(0, Math.floor(counts[type] / 2)).map((question) => String(question._id)))
      }
    }
    // Without a bank every student gets every question, so a restart simply deals them again.
    if (!quiz.selection?.enabled) { keep = []; seen.clear() }
    for (const type of quiz.selection?.enabled ? questionTypes : []) {
      const unseen = bank[type].filter((question) => !seen.has(String(question._id))).length
      const needed = counts[type] - keep.filter((id) => bank[type].some((question) => String(question._id) === id)).length
      if (needed > unseen) fail(409, mode === 'restart_new'
        ? `Only ${unseen} ${typeLabels[type]} question${unseen === 1 ? '' : 's'} this student has not had are left (${counts[type]} needed). Add questions to the bank or choose "old and new questions".`
        : `Not enough new ${typeLabels[type]} questions for this student (${unseen} left, ${needed} needed). Add questions to the bank.`)
    }
    const draw = await drawQuestionSet(quiz, { exclude: seen, keep })
    update = {
      ...common, answers: [], startedAt: now, endsAt: new Date(now.getTime() + quiz.durationMinutes * 60_000),
      questionSet: draw.questionSet, setKey: draw.setKey, maxScore: draw.maxScore,
      seenQuestions: [...new Set([...seen, ...previousIds, ...draw.questionIds.map(String)])],
    }
  }
  let reopened
  try {
    reopened = await QuizAttempt.findOneAndUpdate(
      { _id: attempt._id, status: { $nin: ['in_progress', 'in-progress'] } },
      { $set: update, $push: { reopens: reopen } },
      { new: true, runValidators: true },
    )
  } catch (error) {
    if (error.code === 11000) fail(409, 'This student already has an attempt in progress for this quiz')
    throw error
  }
  if (!reopened) fail(409, 'This attempt changed while you were reopening it. Refresh and try again.')
  await createNotification({ recipientId: attempt.student, type: 'new_quiz', title: 'Quiz reopened', message: mode === 'continue' ? `Your teacher reopened ${quiz.title}. Continue where you left off.` : `Your teacher restarted ${quiz.title} for you with ${mode === 'restart_new' ? 'new' : 'some new'} questions.`, senderId: req.user._id, relatedEntityType: 'quiz', relatedEntityId: quiz._id }, `quiz-reopened:${attempt._id}:${now.getTime()}`)
  return res.json({ success: true, attempt: safeAttempt(reopened, { withAnswers: true }) })
}

export async function downloadQuizTemplate(req, res) {
  const template = quizTemplate(req.params.type)
  if (!template) return res.status(404).json({ success: false, message: 'Template not found' })
  const file = await template.file
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.attachment(template.filename)
  return res.send(file)
}

/** Reads a filled template and returns its questions for the quiz builder; nothing is saved yet. */
export async function importQuizTemplate(req, res) {
  if (!req.file) fail(400, 'Choose the filled Excel template to upload')
  if (!/\.xlsx$/i.test(req.file.originalname || '')) fail(400, 'Upload the template as an Excel .xlsx file')
  try {
    const { questions, marks } = await importQuizQuestions(req.params.type, req.file.buffer)
    return res.json({ success: true, questions, marks })
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message, errors: error.details?.errors || [] })
    throw error
  }
}
