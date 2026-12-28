import { useEffect, useMemo, useState } from 'react'
import GradebookExport from '../../components/common/GradebookExport.jsx'
import { postedMessage, statusMessage } from '../../components/common/PostToClasses.jsx'
import '../../components/common/PostToClasses.css'
import { ArrowDown, ArrowLeft, ArrowUp, BookOpenCheck, CalendarClock, ChevronRight, Check, ClipboardList, Clock3, Eye, EyeOff, DoorClosed, DoorOpen, Lock, LogOut, Pencil, Plus, RotateCcw, Send, Timer, Trash2, UserPlus, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../../services/api.js'
import { EmptyState, ErrorState, PageLoading } from '../../components/ui/States.jsx'
import GradeScalePicker, { ratingFor } from '../../components/common/GradeScalePicker.jsx'
import { QuizBankSettings, QuizExcelImport, QuizLockdownSettings, QuizTypeMarks, ReopenAttemptDialog, describeLeave, emptySelection, roundMarks, selectionTotalMarks } from '../../components/quiz/QuizBankTools.jsx'
import './TeacherQuizzesPage.css'

const emptyQuestion = () => ({ questionType: 'multiple_choice', questionText: '', options: ['', ''], correctAnswer: 0, marks: 1 })
/** Marks per type for an existing quiz: the bank's when drawing, otherwise those of the first question of each type. */
function typeMarksOf(quiz) {
  const marks = { ...emptySelection().marks, ...(quiz.selection?.marks || {}) }
  if (quiz.selection?.enabled) return marks
  for (const type of Object.keys(marks)) {
    const first = quiz.questions.find((question) => question.questionType === type)
    if (first) marks[type] = Number(first.marks ?? first.points) || 1
  }
  return marks
}
const emptyForm = (classIds = []) => ({ title: '', description: '', instructions: '', classIds, startAt: '', endAt: '', durationMinutes: 30, status: 'draft', showResults: false, questions: [emptyQuestion()], selection: emptySelection(), lockdown: true, maxWarnings: 2, waitForTeacher: true, instantReview: true, allowBack: false })
const pageSize = 20
/** A date as the value of a datetime-local input, in the teacher's own time zone. */
const toLocalInput = (value) => { if (!value) return ''; const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
/** Minutes between the open and close times, or null when the schedule does not set both. */
function scheduleMinutes(form) {
  if (!form.startAt || !form.endAt) return null
  const minutes = Math.round((new Date(form.endAt) - new Date(form.startAt)) / 60000)
  return minutes > 0 ? Math.min(600, minutes) : null
}
const classIdOf = (quiz) => String(quiz.class?._id || quiz.classId?._id || quiz.classId || quiz.class || '')
const classCodeOf = (quiz) => quiz.class?.classCode || quiz.classId?.classCode || ''
/** Copies of one quiz posted to several classes are shown and managed as one quiz. */
function groupQuizzes(quizzes) {
  const groups = new Map()
  for (const quiz of quizzes) {
    const key = quiz.postGroup ? `group:${quiz.postGroup}` : `quiz:${quiz._id}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(quiz)
  }
  return [...groups.values()].map((items) => {
    const copies = [...items].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    return { ...copies[0], copies, attemptsCount: copies.reduce((sum, quiz) => sum + (quiz.attemptsCount || 0), 0) }
  })
}
const isBlankQuestion = (question) => !String(question.questionText || '').trim() && (question.options || []).every((option) => !String(option).trim())
const dateLabel = (value) => value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : 'No end date'

export default function TeacherQuizzesPage() {
  const [quizzes, setQuizzes] = useState([])
  const [classes, setClasses] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [attemptsFor, setAttemptsFor] = useState(null)
  const [attempts, setAttempts] = useState([])
  const [grading, setGrading] = useState(null)
  const [picker, setPicker] = useState(null)
  const [page, setPage] = useState(0)
  const [reopening, setReopening] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [reopenQuiz, setReopenQuiz] = useState(null)
  const [accessQuiz, setAccessQuiz] = useState(null)

  async function load() {
    setLoading(true); setError('')
    try {
      const [quizResponse, classResponse] = await Promise.all([api.get('/teacher/quizzes'), api.get('/teacher/classes')])
      setQuizzes(quizResponse.data.quizzes); setClasses(classResponse.data.classes)
    } catch (e) { setError(apiErrorMessage(e)) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const totalMarks = useMemo(() => !form ? 0 : form.selection.enabled ? selectionTotalMarks(form.selection) : form.questions.reduce((sum, question) => sum + (Number(question.marks) || 0), 0), [form])
  const pageCount = form ? Math.max(1, Math.ceil(form.questions.length / pageSize)) : 1
  const currentPage = Math.min(page, pageCount - 1)
  const groups = useMemo(() => groupQuizzes(quizzes), [quizzes])
  // Only a teacher with a single class gets it ticked; otherwise they choose the classes.
  function beginCreate() { setEditing(null); setPage(0); setForm(emptyForm(classes.length === 1 ? [String(classes[0]._id)] : [])) }
  function toggleClass(id) { setForm((current) => ({ ...current, classIds: current.classIds.includes(id) ? current.classIds.filter((item) => item !== id) : [...current.classIds, id] })) }
  /** Open and close times: with both set, the time limit is the time between them. */
  function changeSchedule(field, value) {
    setForm((current) => {
      const next = { ...current, [field]: value }
      const minutes = scheduleMinutes(next)
      if (minutes !== null) next.durationMinutes = minutes
      return next
    })
  }
  /** Imported questions keep the marks written in the file; with none written they get the type's marks. */
  function addImported(imported, fileMarks, type) {
    setForm((current) => {
      const typeMarks = fileMarks || current.selection.marks[type] || 1
      const added = imported.map((question) => ({ ...emptyQuestion(), ...question, options: question.options || [], marks: fileMarks ? question.marks : typeMarks }))
      const selection = fileMarks ? { ...current.selection, marks: { ...current.selection.marks, [type]: fileMarks } } : current.selection
      return { ...current, selection, questions: [...current.questions.filter((question) => !isBlankQuestion(question)), ...added] }
    })
    // Show the first page of the new questions.
    setPage(Math.floor(form.questions.filter((question) => !isBlankQuestion(question)).length / pageSize))
  }
  function beginEdit(quiz) {
    if (quiz.attemptsCount > 0) return toast.error('Questions are locked because students have started this quiz.')
    setEditing(quiz); setPage(0)
    setForm({ selection: { ...(quiz.selection ? { enabled: quiz.selection.enabled, counts: { ...quiz.selection.counts } } : emptySelection()), marks: typeMarksOf(quiz) }, lockdown: quiz.lockdown !== false, maxWarnings: quiz.maxWarnings ?? 2, waitForTeacher: Boolean(quiz.waitForTeacher), instantReview: Boolean(quiz.instantReview), allowBack: Boolean(quiz.allowBack), title: quiz.title, description: quiz.description || '', instructions: quiz.instructions || '', classIds: (quiz.copies || [quiz]).map(classIdOf), startAt: toLocalInput(quiz.startDate), endAt: toLocalInput(quiz.endDate), durationMinutes: quiz.durationMinutes, status: quiz.status, showResults: quiz.showResults, questions: quiz.questions.map((q) => ({ questionType: q.questionType || 'multiple_choice', questionText: q.questionText || q.prompt, options: q.options || [], correctAnswer: q.correctAnswer ?? q.correctOption ?? 0, marks: q.marks || q.points || 1 })) })
  }
  function changeQuestion(index, field, value) {
    // A question moved to another type takes that type's marks.
    setForm((current) => ({ ...current, questions: current.questions.map((q, i) => i !== index ? q : field === 'questionType' ? { ...q, questionType: value, marks: current.selection.marks[value] || q.marks } : { ...q, [field]: value }) }))
  }
  /** Sets the marks of a type once: stored for the quiz and given to every question of that type. */
  function changeTypeMarks(type, value) {
    setForm((current) => ({ ...current, selection: { ...current.selection, marks: { ...current.selection.marks, [type]: value } }, questions: value === '' ? current.questions : current.questions.map((q) => q.questionType === type ? { ...q, marks: value } : q) }))
  }
  function changeOption(index, optionIndex, value) { setForm((current) => ({ ...current, questions: current.questions.map((q, i) => i === index ? { ...q, options: q.options.map((option, j) => j === optionIndex ? value : option) } : q) })) }
  function moveQuestion(index, shift) {
    const target = index + shift
    if (target < 0 || target >= form.questions.length) return
    const questions = [...form.questions]; [questions[index], questions[target]] = [questions[target], questions[index]]
    setForm((current) => ({ ...current, questions }))
  }
  async function saveQuiz(event) {
    event.preventDefault()
    if (!form.classIds.length) return toast.error('Tick at least one class')
    if (form.startAt && form.endAt && new Date(form.endAt) <= new Date(form.startAt)) return toast.error('The close time must be after the open time')
    setSaving(true)
    const selection = { enabled: form.selection.enabled, counts: Object.fromEntries(Object.entries(form.selection.counts).map(([type, value]) => [type, Number(value) || 0])), marks: Object.fromEntries(Object.entries(form.selection.marks).map(([type, value]) => [type, Number(value) || 1])) }
    if (selection.enabled && Object.values(selection.marks).some((value) => value < 0.01)) { setSaving(false); return toast.error('Each question needs at least 0.01 marks: raise the total marks') }
    const { classIds, startAt, endAt, ...fields } = form
    const payload = { ...fields, selection, waitForTeacher: startAt ? false : form.waitForTeacher, maxWarnings: Number(form.maxWarnings), durationMinutes: scheduleMinutes(form) ?? Number(form.durationMinutes), startDate: startAt ? new Date(startAt).toISOString() : new Date().toISOString(), endDate: endAt ? new Date(endAt).toISOString() : null, questions: form.questions.map((q, order) => ({ ...q, order, marks: Number(q.marks), correctAnswer: q.questionType === 'true_false' ? q.correctAnswer === true || q.correctAnswer === 'true' : Number(q.correctAnswer) })) }
    try {
      // Editing a quiz in several classes saves the same changes to each class's copy.
      const copies = editing ? (editing.copies || [editing]) : []
      let saved = null
      for (const copy of copies) { const updated = (await api.put(`/teacher/quizzes/${copy._id}`, { ...payload, classId: classIdOf(copy) })).data.quiz; saved = saved || updated }
      if (!editing) saved = (await api.post('/teacher/quizzes', { ...payload, classId: classIds[0] })).data.quiz
      setEditing({ ...saved, copies: copies.length ? copies : [saved] }) // if posting to more classes fails, saving again retries instead of creating a duplicate
      const existing = new Set((copies.length ? copies : [saved]).map(classIdOf))
      const more = classIds.filter((id) => !existing.has(id))
      const shared = more.length ? (await api.post(`/teacher/quizzes/${saved._id}/classes`, { classIds: more })).data : null
      toast.success(postedMessage(editing ? 'Quiz updated' : 'Quiz created', shared))
      setEditing(null); setForm(null); await load()
    } catch (e) { toast.error(apiErrorMessage(e)) } finally { setSaving(false) }
  }
  async function setStatus(quiz, status) {
    if (status === 'published' && quiz.status === 'closed') { setReopenQuiz(quiz); return }
    try { const { data } = await api.patch(`/teacher/quizzes/${quiz._id}/status`, { status }); toast.success(statusMessage(`Quiz ${status}`, data.copiesUpdated)); await load() } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  /** Reopens a closed quiz until the close time the teacher chose (or with no close time). */
  async function reopen(quiz, endDate) {
    try {
      const { data } = await api.patch(`/teacher/quizzes/${quiz._id}/status`, { status: 'published', endDate })
      toast.success(statusMessage(endDate ? `Quiz reopened until ${dateLabel(endDate)}` : 'Quiz reopened with no close time', data.copiesUpdated))
      setReopenQuiz(null); await load()
    } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function setOpen(quiz, open) {
    try { for (const copy of (quiz.copies || [quiz]).filter((item) => item.status === 'published')) await api.patch(`/teacher/quizzes/${copy._id}/open`, { open }); toast.success(open ? 'Quiz is open: students can start it now' : 'New starts stopped: students wait until you open it again'); await load() } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function toggleResults(quiz) {
    try { for (const copy of quiz.copies || [quiz]) await api.patch(`/teacher/quizzes/${copy._id}/results`, { showResults: !quiz.showResults }); toast.success(quiz.showResults ? 'Results hidden from students' : 'Results released to students'); await load() } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function viewAttempts(quiz) {
    // Attempts from every class the quiz was posted to, newest first, each with its class.
    try {
      const copies = quiz.copies || [quiz]
      const results = await Promise.all(copies.map((copy) => api.get(`/teacher/quizzes/${copy._id}/attempts`)))
      const questions = results.flatMap(({ data }) => data.quiz.questions)
      const merged = results.flatMap(({ data }, index) => data.attempts.map((attempt) => ({ ...attempt, classCode: classCodeOf(copies[index]), copyQuestions: data.quiz.questions })))
      merged.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
      setAttemptsFor({ ...results[0].data.quiz, questions, group: quiz, classCount: copies.length }); setAttempts(merged)
    } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function gradeAnswer(attempt, questionId) {
    if (!grading || grading.attemptId !== attempt.id || grading.questionId !== questionId) return
    if (grading.marks === '' || grading.marks === null) return toast.error('Choose a grade first')
    try {
      await api.patch(`/teacher/attempts/${attempt.id}/grade`, { questionId, marksAwarded: Number(grading.marks), feedback: grading.feedback })
      toast.success('Answer graded'); setGrading(null); await viewAttempts(attemptsFor.group)
    } catch (e) { toast.error(apiErrorMessage(e)) }
  }

  const attemptQuestionsById = new Map((attemptsFor?.questions || []).map((question) => [question.id, question]))
  // Only each student's latest attempt can be reopened.
  const latestAttemptIds = new Set()
  { const seenStudents = new Set(); for (const attempt of attempts) { const key = String(attempt.student?._id || attempt.studentId); if (!seenStudents.has(key)) { seenStudents.add(key); latestAttemptIds.add(attempt.id) } } }

  if (loading) return <PageLoading />
  if (error) return <ErrorState message={error} onRetry={load} />

  return <div className="teacher-quizzes-page">
    <div className="section-title-row"><div><div className="section-kicker">ASSESSMENT MANAGEMENT</div><h1>Quizzes & exams</h1><p>Create timed assessments, review attempts, and release results to your classes.</p></div><div className="section-title-actions"><GradebookExport type="quizzes" /><button className="button-primary" onClick={beginCreate}><Plus size={16} /> Build a quiz</button></div></div>
    {form && <section className="panel quiz-builder-panel"><div className="panel-heading"><div><span className="section-kicker">QUESTION BUILDER</span><h2>{editing ? 'Edit quiz' : 'Create a quiz'}</h2><p>Choose a class, set a time limit, then add questions and marks.</p></div><button className="icon-button" onClick={() => { setForm(null); setEditing(null) }} aria-label="Close builder"><X size={18} /></button></div>
      <form className="quiz-builder-form" onSubmit={saveQuiz}>
        <div className="quiz-builder-grid"><label>Quiz title<input required maxLength="160" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label><label>Save status<select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="draft">Draft</option><option value="published">Publish now</option><option value="closed">Closed</option></select></label>{(() => { const fromSchedule = scheduleMinutes(form); return <label>Time limit (minutes)<input required type="number" min="1" max="600" value={fromSchedule ?? form.durationMinutes} disabled={fromSchedule !== null} title={fromSchedule !== null ? 'Set by the open and close times' : undefined} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} />{fromSchedule !== null && <small className="quiz-limit-note">From the schedule: {fromSchedule} minute{fromSchedule === 1 ? '' : 's'}</small>}</label> })()}</div>
        <fieldset className="quiz-schedule"><legend><CalendarClock size={15} /> Schedule</legend><div className="quiz-schedule-fields"><label>Opens at<input type="datetime-local" value={form.startAt} onChange={(e) => changeSchedule('startAt', e.target.value)} /></label><label>Closes at<input type="datetime-local" value={form.endAt} min={form.startAt || undefined} onChange={(e) => changeSchedule('endAt', e.target.value)} /></label></div><small>{form.startAt ? `The quiz opens for students by itself at ${dateLabel(form.startAt)}${form.endAt ? ` and closes at ${dateLabel(form.endAt)}. Students see their score when they finish; the questions and correct answers open for everyone at the close time.` : '.'}` : 'Leave "Opens at" empty to open it when you publish (or when you press "Open for students").'}</small></fieldset>
        <fieldset className="post-to-classes"><legend>Classes</legend><div className="post-to-classes-options">{classes.map((item) => { const id = String(item._id); const posted = Boolean(editing) && (editing.copies || [editing]).some((copy) => classIdOf(copy) === id); const checked = posted || form.classIds.includes(id); return <label key={id} className={`post-to-class ${checked ? 'is-selected' : ''}`}><input type="checkbox" checked={checked} disabled={posted} onChange={() => toggleClass(id)} />{item.classCode} · {item.name}</label> })}</div><small>{editing ? 'Classes that already have this quiz stay ticked. Tick another class to add the quiz there too.' : 'Tick every class that takes this quiz. It shows as one quiz; each student only sees their own class.'}</small></fieldset>
        <label>Description<textarea rows="2" maxLength="5000" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><label>Student instructions<textarea rows="3" maxLength="5000" value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></label>
        <QuizExcelImport onImported={addImported} />
        {!form.selection.enabled && <QuizTypeMarks marks={form.selection.marks} questions={form.questions} onChange={changeTypeMarks} />}
        <div className="quiz-question-builder-heading"><div><h3>{form.selection.enabled ? 'Question bank' : 'Questions'}</h3><p>{form.questions.length} question{form.questions.length === 1 ? '' : 's'}{form.selection.enabled ? ' in the bank' : ''} · {totalMarks} total marks{form.selection.enabled ? ' per student' : ''}</p></div><button className="button-secondary" type="button" onClick={() => { setForm({ ...form, questions: [...form.questions, { ...emptyQuestion(), marks: form.selection.marks.multiple_choice || 1 }] }); setPage(Math.floor(form.questions.length / pageSize)) }}><Plus size={15} /> Add question</button></div>
        {pageCount > 1 && <div className="quiz-bank-pager"><button type="button" className="button-quiet" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ArrowUp size={13} /> Previous</button><span>Questions {currentPage * pageSize + 1}–{Math.min(form.questions.length, (currentPage + 1) * pageSize)} of {form.questions.length}</span><button type="button" className="button-quiet" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next <ArrowDown size={13} /></button></div>}
        <div className="quiz-question-builder">{form.questions.map((question, index) => (index < currentPage * pageSize || index >= (currentPage + 1) * pageSize) ? null : <article className="quiz-question-editor" key={index}><div className="quiz-question-editor-top"><b>Question {index + 1}</b><div><button type="button" className="icon-button" onClick={() => moveQuestion(index, -1)} disabled={index === 0} aria-label="Move question up"><ArrowUp size={15} /></button><button type="button" className="icon-button" onClick={() => moveQuestion(index, 1)} disabled={index === form.questions.length - 1} aria-label="Move question down"><ArrowDown size={15} /></button><button type="button" className="icon-button danger-icon" onClick={() => setForm({ ...form, questions: form.questions.filter((_, i) => i !== index) })} disabled={form.questions.length === 1} aria-label="Remove question"><Trash2 size={15} /></button></div></div>
          <div className="quiz-question-fields"><label>Question text<textarea required rows="2" maxLength="2000" value={question.questionText} onChange={(e) => changeQuestion(index, 'questionText', e.target.value)} /></label><label>Type<select value={question.questionType} onChange={(e) => changeQuestion(index, 'questionType', e.target.value)}><option value="multiple_choice">Multiple choice</option><option value="true_false">True / False</option><option value="short_answer">Short answer</option></select></label>{form.selection.enabled ? <label>Marks<input disabled value={roundMarks(form.selection.marks[question.questionType] ?? 1)} title="Set as total marks per type in the bank settings below" /></label> : <label>Marks<input type="number" min="0.5" max="1000" step="0.5" value={question.marks} onChange={(e) => changeQuestion(index, 'marks', e.target.value)} /></label>}</div>
          {question.questionType === 'multiple_choice' && <><div className="quiz-option-builder">{question.options.map((option, optionIndex) => <label key={optionIndex}>Option {optionIndex + 1}<input required maxLength="500" value={option} onChange={(e) => changeOption(index, optionIndex, e.target.value)} /></label>)}</div><div className="quiz-answer-row"><label>Correct option<select value={question.correctAnswer} onChange={(e) => changeQuestion(index, 'correctAnswer', e.target.value)}>{question.options.map((_, i) => <option value={i} key={i}>Option {i + 1}</option>)}</select></label>{question.options.length < 8 && <button className="button-quiet" type="button" onClick={() => changeQuestion(index, 'options', [...question.options, ''])}><Plus size={14} /> Add option</button>}{question.options.length > 2 && <button className="button-quiet" type="button" onClick={() => changeQuestion(index, 'options', question.options.slice(0, -1))}>Remove last option</button>}</div></>}
          {question.questionType === 'true_false' && <label className="quiz-correct-bool">Correct answer<select value={String(question.correctAnswer === true || question.correctAnswer === 'true')} onChange={(e) => changeQuestion(index, 'correctAnswer', e.target.value === 'true')}><option value="true">True</option><option value="false">False</option></select></label>}
          {question.questionType === 'short_answer' && <p className="quiz-manual-note">Students type a response. You will grade it after they submit.</p>}
        </article>)}</div>
        <QuizBankSettings selection={form.selection} onChange={(selection) => setForm((current) => ({ ...current, selection }))} questions={form.questions} classStudents={classes.find((item) => String(item._id) === String(form.classId))?.studentsCount || 0} />
        <QuizLockdownSettings scheduled={Boolean(form.startAt)} lockdown={form.lockdown} maxWarnings={form.maxWarnings} waitForTeacher={form.waitForTeacher} instantReview={form.instantReview} allowBack={form.allowBack} onChange={(value) => setForm((current) => ({ ...current, ...value }))} />
        <div className="quiz-builder-footer"><span><Timer size={15} /> {form.durationMinutes || 0} min · {totalMarks} marks</span><div><button type="button" className="button-secondary" onClick={() => { setForm(null); setEditing(null) }}>Cancel</button><button className="button-primary" disabled={saving || !classes.length}>{saving ? 'Saving…' : editing ? 'Save changes' : form.status === 'published' ? 'Create and publish' : 'Save quiz'}<Send size={15} /></button></div></div>
      </form></section>}
    <div className="teacher-quiz-list">{groups.length ? groups.map((quiz) => { const notYet = quiz.status === 'published' && quiz.startDate && new Date(quiz.startDate) > new Date(); return <article className="panel teacher-quiz-card" key={quiz._id}><div className="teacher-quiz-icon"><ClipboardList size={19} /></div><div className="teacher-quiz-content"><div className="teacher-quiz-title"><h2>{quiz.title}</h2><span className={`status-pill ${quiz.status === 'published' ? 'status-complete' : quiz.status === 'closed' ? 'status-inactive' : 'status-pending'}`}>{quiz.status}</span></div><p>{quiz.description || quiz.instructions || 'Timed class assessment'}</p><div className="content-card-meta"><span className="teacher-quiz-classes">{quiz.copies.map(classCodeOf).join(' · ')}</span><span>{quiz.selection?.enabled ? `Bank of ${quiz.questions.length} · ${quiz.selection.perStudent} per student` : `${quiz.questions.length} questions`} · {quiz.totalMarks} marks</span>{quiz.lockdown && <span><Lock size={12} /> Locked screen</span>}{notYet && <span className="quiz-open-state"><CalendarClock size={12} /> Opens {dateLabel(quiz.startDate)}</span>}{quiz.endDate && <span><CalendarClock size={12} /> Closes {dateLabel(quiz.endDate)}</span>}{(() => { const open = quiz.copies.flatMap((copy) => copy.extensions || []).filter((item) => new Date(item.until) > new Date()).length; return open > 0 && <span className="quiz-open-state quiz-open-state-open"><UserPlus size={12} /> Open for {open} student{open === 1 ? '' : 's'}</span> })()}{quiz.waitForTeacher && quiz.status === 'published' && <span className={`quiz-open-state ${quiz.openedAt ? 'quiz-open-state-open' : ''}`}><DoorOpen size={12} /> {quiz.openedAt ? `Open since ${dateLabel(quiz.openedAt)}` : 'Waiting for you to open it'}</span>}<span><Clock3 size={13} /> {quiz.durationMinutes} min</span></div></div><div className="teacher-quiz-actions">{quiz.waitForTeacher && quiz.status === 'published' && (quiz.openedAt ? <button className="button-secondary" onClick={() => setOpen(quiz, false)}><DoorClosed size={14} /> Stop new starts</button> : <button className="button-primary" onClick={() => setOpen(quiz, true)}><DoorOpen size={14} /> Open for students</button>)}{quiz.status !== 'draft' && <button className="button-secondary" onClick={() => setAccessQuiz(quiz)} title="Let chosen students take this quiz, for example after it closed"><UserPlus size={14} /> Open for a student</button>}<button className="button-secondary" onClick={() => { setViewing(null); viewAttempts(quiz) }}><Eye size={14} /> Attempts ({quiz.attemptsCount || 0})</button>{quiz.status === 'draft' ? <button className="button-primary" onClick={() => setStatus(quiz, 'published')}>Publish</button> : quiz.status === 'published' ? <button className="button-secondary" onClick={() => setStatus(quiz, 'closed')}>Close</button> : <button className="button-secondary" onClick={() => setStatus(quiz, 'published')}>Reopen</button>}{quiz.attemptsCount === 0 && <button className="icon-button" onClick={() => beginEdit(quiz)} title="Edit quiz"><Pencil size={16} /></button>}<button className="button-quiet" onClick={() => toggleResults(quiz)}>{quiz.showResults ? <><EyeOff size={14} /> Hide results</> : <><Check size={14} /> Release results</>}</button></div></article> }) : <EmptyState title="No quizzes yet" description="Build a timed quiz or exam and assign it to one of your classes." icon={BookOpenCheck} />}</div>
    {accessQuiz && <StudentAccessDialog quiz={accessQuiz} onClose={(changed) => { setAccessQuiz(null); if (changed) load() }} />}
    {reopenQuiz && <ReopenQuizDialog quiz={reopenQuiz} onClose={() => setReopenQuiz(null)} onReopen={(endDate) => reopen(reopenQuiz, endDate)} />}
    {attemptsFor && <div className="modal-backdrop" role="presentation"><section className="panel quiz-attempts-modal" role="dialog" aria-modal="true" aria-labelledby="attempts-title">{(() => { const attempt = viewing && attempts.find((item) => item.id === viewing); const close = <button className="icon-button" onClick={() => { setAttemptsFor(null); setViewing(null); setGrading(null); setPicker(null) }} aria-label="Close attempts"><X size={18} /></button>
      if (attempt) return <><div className="panel-heading quiz-attempt-detail-heading"><div><button type="button" className="button-quiet quiz-attempt-back" onClick={() => { setViewing(null); setGrading(null) }}><ArrowLeft size={14} /> All students</button><h2 id="attempts-title">{attempt.student?.fullName || 'Student'}</h2><p>{[attempt.student?.studentId || attempt.student?.email, attempt.classCode, `started ${dateLabel(attempt.startedAt)}`].filter(Boolean).join(' · ')}</p></div><div className="quiz-attempt-detail-score"><span className={`status-pill ${attempt.pendingManualGrading ? 'status-pending' : 'status-complete'}`}>{attempt.pendingManualGrading ? 'Needs grading' : attempt.status.replace('_', ' ')}</span><strong>{attempt.score ?? 0} / {attempt.maxScore}</strong>{close}</div></div><div className="quiz-attempt-list quiz-attempt-detail"><article className="quiz-attempt-row">{(attempt.leaves?.length > 0 || attempt.autoSubmitReason || attempt.reopens?.length > 0 || latestAttemptIds.has(attempt.id)) && <div className="quiz-attempt-flags">{attempt.autoSubmitReason === 'leaves' && <span className="quiz-attempt-leave"><LogOut size={12} /> Submitted automatically for leaving the quiz screen</span>}{attempt.autoSubmitReason === 'time' && <span>Submitted when time ran out</span>}{attempt.leaves?.length > 0 && <span title={attempt.leaves.map((leave) => `${dateLabel(leave.at)}: ${describeLeave(leave.reason)}`).join('\n')}>Left the screen {attempt.leaves.length} time{attempt.leaves.length === 1 ? '' : 's'} (last: {describeLeave(attempt.leaves.at(-1).reason)})</span>}{attempt.reopens?.length > 0 && <span>Reopened {attempt.reopens.length} time{attempt.reopens.length === 1 ? '' : 's'}</span>}{latestAttemptIds.has(attempt.id) && !['in_progress', 'in-progress'].includes(attempt.status) && <button type="button" className="button-secondary" onClick={() => setReopening(attempt)}><RotateCcw size={12} /> Reopen for student</button>}</div>}<div className="quiz-attempt-answers">{(attempt.questionIds ? attempt.questionIds.map((id) => attemptQuestionsById.get(id)).filter(Boolean) : attempt.copyQuestions).map((question) => { const answer = attempt.answers.find((item) => item.questionId === question.id); return <div className="quiz-graded-answer" key={question.id}><div><b>{question.questionText}</b><p>{question.questionType === 'short_answer' ? answer?.textAnswer || 'No response' : answer ? question.options[answer.selectedOption] : 'No response'}</p>{answer?.feedback && <small>{answer.feedback}</small>}</div>{answer && <div className="quiz-grade-fields">{(() => { const active = grading?.attemptId === attempt.id && grading.questionId === question.id; const marks = active ? grading.marks : answer.marksAwarded ?? ''; const label = active ? grading.label : ratingFor(answer.marksAwarded, question.marks); return <button type="button" className="button-secondary grade-choice-button" aria-label="Choose grade" disabled={attempt.status === 'in_progress' || attempt.status === 'in-progress'} onClick={() => setPicker({ attemptId: attempt.id, questionId: question.id, maxMarks: question.marks, student: attempt.student?.fullName, feedback: active ? grading.feedback : answer.feedback || '' })}>{marks === '' || marks === null ? 'Choose grade' : `${label ? `${label} · ` : ''}${marks} / ${question.marks}`}</button> })()}<input aria-label="Feedback" placeholder="Feedback for student" value={grading?.attemptId === attempt.id && grading.questionId === question.id ? grading.feedback : answer.feedback || ''} onChange={(e) => setGrading({ attemptId: attempt.id, questionId: question.id, marks: grading?.attemptId === attempt.id && grading.questionId === question.id ? grading.marks : answer.marksAwarded ?? '', label: grading?.attemptId === attempt.id && grading.questionId === question.id ? grading.label : ratingFor(answer.marksAwarded, question.marks), feedback: e.target.value })} /><button className="button-primary" onClick={() => gradeAnswer(attempt, question.id)} disabled={attempt.status === 'in_progress' || attempt.status === 'in-progress' || !grading || grading.attemptId !== attempt.id || grading.questionId !== question.id}>Save grade</button></div>}</div>})}</div></article></div></>
      return <><div className="panel-heading"><div><span className="section-kicker">STUDENT WORK</span><h2 id="attempts-title">{attemptsFor.title} · attempts</h2><p>{attempts.length} student attempt{attempts.length === 1 ? '' : 's'}{attemptsFor.classCount > 1 ? ` · ${attemptsFor.group.copies.map(classCodeOf).join(', ')}` : ''}</p></div>{close}</div>{attempts.length ? <div className="quiz-attempt-table" role="list">{attempts.map((item) => <div className="quiz-attempt-line" role="listitem" key={item.id}><div className="quiz-attempt-student"><b>{item.student?.fullName || 'Student'}</b><small>{[item.student?.studentId || item.student?.email, attemptsFor.classCount > 1 ? item.classCode : '', dateLabel(item.startedAt)].filter(Boolean).join(' · ')}</small>{(item.leaves?.length > 0 || item.autoSubmitReason === 'leaves') && <small className="quiz-attempt-line-flag"><LogOut size={11} /> {item.autoSubmitReason === 'leaves' ? 'Submitted for leaving the screen' : `Left the screen ${item.leaves.length} time${item.leaves.length === 1 ? '' : 's'}`}</small>}</div><span className={`status-pill ${item.pendingManualGrading ? 'status-pending' : 'status-complete'}`}>{item.pendingManualGrading ? 'Needs grading' : item.status.replace('_', ' ')}</span><strong>{item.score ?? 0} / {item.maxScore}</strong><button type="button" className="button-secondary" onClick={() => setViewing(item.id)}>View answers <ChevronRight size={14} /></button></div>)}</div> : <EmptyState title="No attempts received" description="Student attempts will appear here after they begin the quiz." icon={Timer} />}</>
    })()}</section></div>}
    {reopening && <ReopenAttemptDialog attempt={reopening} bankMode={Boolean(attemptsFor?.selection?.enabled)} onClose={() => setReopening(null)} onReopened={async () => { setReopening(null); await viewAttempts(attemptsFor.group); await load() }} />}
    {picker && <GradeScalePicker maxMarks={picker.maxMarks} studentName={picker.student} onClose={() => setPicker(null)} onPick={({ label, marks }) => { setGrading({ attemptId: picker.attemptId, questionId: picker.questionId, marks, label, feedback: picker.feedback }); setPicker(null) }} />}
  </div>
}

const reopenChoices = [15, 30, 60, 120]
/** Teacher picks how long a closed quiz opens again: a few minutes, a close time, or no close time. */
function ReopenQuizDialog({ quiz, onClose, onReopen }) {
  const [choice, setChoice] = useState('30')
  const [until, setUntil] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60000)))
  const [minutes, setMinutes] = useState(5)
  const [saving, setSaving] = useState(false)
  const endDate = choice === 'none' ? null : choice === 'custom' ? (until ? new Date(until) : null) : choice === 'minutes' ? (Number(minutes) >= 1 ? new Date(Date.now() + Number(minutes) * 60000) : null) : new Date(Date.now() + Number(choice) * 60000)
  const invalid = (choice === 'custom' && (!endDate || endDate <= new Date())) || (choice === 'minutes' && !endDate)
  async function submit(event) { event.preventDefault(); if (invalid) return; setSaving(true); await onReopen(endDate ? endDate.toISOString() : null); setSaving(false) }
  return <div className="modal-backdrop" role="presentation"><form className="panel quiz-reopen-modal" role="dialog" aria-modal="true" aria-labelledby="reopen-title" onSubmit={submit}>
    <div className="panel-heading"><div><span className="section-kicker">REOPEN QUIZ</span><h2 id="reopen-title">{quiz.title}</h2><p>Students who have not finished can start it again. Existing attempts and results are kept.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <fieldset className="quiz-reopen-choices"><legend>Keep it open for</legend>
      {reopenChoices.map((minutes) => <label key={minutes} className={choice === String(minutes) ? 'is-selected' : ''}><input type="radio" name="reopen" value={minutes} checked={choice === String(minutes)} onChange={() => setChoice(String(minutes))} />{minutes < 60 ? `${minutes} minutes` : `${minutes / 60} hour${minutes === 60 ? '' : 's'}`}</label>)}
      <label className={`quiz-reopen-minutes is-wide ${choice === 'minutes' ? 'is-selected' : ''}`}><input type="radio" name="reopen" value="minutes" checked={choice === 'minutes'} onChange={() => setChoice('minutes')} />Minutes I choose<input type="number" min="1" max="10080" step="1" aria-label="Minutes to keep the quiz open" value={minutes} onFocus={() => setChoice('minutes')} onChange={(e) => { setChoice('minutes'); setMinutes(e.target.value) }} /><span>min</span></label>
      <label className={`is-wide ${choice === 'custom' ? 'is-selected' : ''}`}><input type="radio" name="reopen" value="custom" checked={choice === 'custom'} onChange={() => setChoice('custom')} />Until a time I choose</label>
      <label className={`is-wide ${choice === 'none' ? 'is-selected' : ''}`}><input type="radio" name="reopen" value="none" checked={choice === 'none'} onChange={() => setChoice('none')} />No close time (I close it myself)</label>
    </fieldset>
    {choice === 'custom' && <label className="quiz-reopen-until">Closes at<input type="datetime-local" required value={until} min={toLocalInput(new Date())} onChange={(e) => setUntil(e.target.value)} /></label>}
    <p className="quiz-reopen-summary">{invalid ? (choice === 'minutes' ? 'Enter at least 1 minute.' : 'Choose a close time in the future.') : endDate ? `It closes by itself at ${dateLabel(endDate)}. Each student still has at most ${quiz.durationMinutes} minutes.` : 'It stays open until you press Close.'}</p>
    <div className="quiz-reopen-actions"><button type="button" className="button-secondary" onClick={onClose} disabled={saving}>Cancel</button><button className="button-primary" disabled={saving || invalid}><DoorOpen size={14} /> {saving ? 'Reopening…' : 'Reopen quiz'}</button></div>
  </form></div>
}

const accessChoices = [15, 30, 60]
const finishedStatuses = ['submitted', 'auto_submitted', 'graded', 'expired']
/** Teacher opens the quiz for chosen students only (for example ones who missed it), each for the time chosen. */
function StudentAccessDialog({ quiz, onClose }) {
  const copies = quiz.copies || [quiz]
  const [students, setStudents] = useState(null)
  const [selected, setSelected] = useState([])
  const [search, setSearch] = useState('')
  const [choice, setChoice] = useState('30')
  const [minutes, setMinutes] = useState(10)
  const [until, setUntil] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60000)))
  const [saving, setSaving] = useState(false)
  const [changed, setChanged] = useState(false)
  const [extensions, setExtensions] = useState(() => copies.flatMap((copy) => copy.extensions || []))
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const lists = await Promise.all(copies.map(async (copy) => {
          const rows = []
          for (let page = 1; page <= 20; page += 1) {
            const { data } = await api.get(`/teacher/classes/${classIdOf(copy)}/students`, { params: { page, limit: 100 } })
            rows.push(...data.students.map((student) => ({ ...student, classCode: classCodeOf(copy) })))
            if (page >= (data.pagination?.pages || 1)) break
          }
          const { data } = await api.get(`/teacher/quizzes/${copy._id}/attempts`)
          const finished = new Set(data.attempts.filter((attempt) => finishedStatuses.includes(attempt.status)).map((attempt) => String(attempt.student?._id || attempt.student?.id || attempt.student)))
          return rows.map((student) => ({ ...student, finished: finished.has(String(student._id)) }))
        }))
        if (alive) setStudents(lists.flat())
      } catch (e) { if (alive) { toast.error(apiErrorMessage(e)); setStudents([]) } }
    })()
    return () => { alive = false }
  }, [quiz._id])
  const openUntil = (id) => { const item = extensions.find((entry) => String(entry.student) === String(id) && new Date(entry.until) > new Date()); return item ? new Date(item.until) : null }
  const endDate = choice === 'custom' ? (until ? new Date(until) : null) : choice === 'minutes' ? (Number(minutes) >= 1 ? new Date(Date.now() + Number(minutes) * 60000) : null) : new Date(Date.now() + Number(choice) * 60000)
  const invalid = !endDate || endDate <= new Date()
  const term = search.trim().toLowerCase()
  const shown = (students || []).filter((student) => !term || [student.fullName, student.studentId, student.email].some((value) => String(value || '').toLowerCase().includes(term)))
  const toggle = (id) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  async function send(studentIds, untilValue) {
    setSaving(true)
    try {
      const { data } = await api.post(`/teacher/quizzes/${quiz._id}/extensions`, { studentIds, until: untilValue })
      setExtensions(data.extensions)
      toast.success(untilValue ? `Opened for ${studentIds.length} student${studentIds.length === 1 ? '' : 's'} until ${dateLabel(untilValue)}` : 'Access removed')
      setSelected([]); setChanged(true)
    } catch (e) { toast.error(apiErrorMessage(e)) } finally { setSaving(false) }
  }
  return <div className="modal-backdrop" role="presentation"><form className="panel quiz-reopen-modal quiz-access-modal" role="dialog" aria-modal="true" aria-labelledby="access-title" onSubmit={(event) => { event.preventDefault(); if (!invalid && selected.length) send(selected, endDate.toISOString()) }}>
    <div className="panel-heading"><div><span className="section-kicker">OPEN FOR A STUDENT</span><h2 id="access-title">{quiz.title}</h2><p>Only the students you tick can start the quiz, even if it is closed. Everyone else keeps the quiz times.</p></div><button type="button" className="icon-button" onClick={() => onClose(changed)} aria-label="Close"><X size={18} /></button></div>
    <input type="search" className="quiz-access-search" placeholder="Search name or ID" aria-label="Search students" value={search} onChange={(e) => setSearch(e.target.value)} />
    <div className="quiz-access-list" role="list">{students === null ? <p className="quiz-reopen-summary">Loading students…</p> : shown.length ? shown.map((student) => { const id = String(student._id); const opened = openUntil(id); return <label key={id} role="listitem" className={`quiz-access-row ${selected.includes(id) ? 'is-selected' : ''} ${student.finished ? 'is-finished' : ''}`}><input type="checkbox" checked={selected.includes(id)} disabled={student.finished} onChange={() => toggle(id)} /><span className="quiz-access-name"><b>{student.fullName}</b><small>{[student.studentId || student.email, copies.length > 1 ? student.classCode : ''].filter(Boolean).join(' · ')}</small></span>{student.finished ? <small className="quiz-access-tag">Finished: use Reopen for student in Attempts</small> : opened ? <span className="quiz-access-tag is-open">Open until {dateLabel(opened)}<button type="button" className="button-quiet" disabled={saving} onClick={(event) => { event.preventDefault(); send([id], null) }}>Remove</button></span> : null}</label> }) : <p className="quiz-reopen-summary">No students found.</p>}</div>
    <fieldset className="quiz-reopen-choices"><legend>Keep it open for them for</legend>
      {accessChoices.map((value) => <label key={value} className={choice === String(value) ? 'is-selected' : ''}><input type="radio" name="access" checked={choice === String(value)} onChange={() => setChoice(String(value))} />{value < 60 ? `${value} minutes` : '1 hour'}</label>)}
      <label className={`quiz-reopen-minutes is-wide ${choice === 'minutes' ? 'is-selected' : ''}`}><input type="radio" name="access" checked={choice === 'minutes'} onChange={() => setChoice('minutes')} />Minutes I choose<input type="number" min="1" max="10080" step="1" aria-label="Minutes to keep the quiz open for them" value={minutes} onFocus={() => setChoice('minutes')} onChange={(e) => { setChoice('minutes'); setMinutes(e.target.value) }} /><span>min</span></label>
      <label className={`is-wide ${choice === 'custom' ? 'is-selected' : ''}`}><input type="radio" name="access" checked={choice === 'custom'} onChange={() => setChoice('custom')} />Until a time I choose</label>
    </fieldset>
    {choice === 'custom' && <label className="quiz-reopen-until">Closes at<input type="datetime-local" required value={until} min={toLocalInput(new Date())} onChange={(e) => setUntil(e.target.value)} /></label>}
    <p className="quiz-reopen-summary">{invalid ? 'Choose a time in the future.' : `They can start it until ${dateLabel(endDate)}, with at most ${quiz.durationMinutes} minutes each.`}</p>
    <div className="quiz-reopen-actions"><button type="button" className="button-secondary" onClick={() => onClose(changed)} disabled={saving}>Done</button><button className="button-primary" disabled={saving || invalid || !selected.length}><UserPlus size={14} /> {saving ? 'Opening…' : `Open for ${selected.length || ''} student${selected.length === 1 ? '' : 's'}`.replace('  ', ' ')}</button></div>
  </form></div>
}
