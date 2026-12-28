import { useEffect, useRef, useState } from 'react'
import { AlarmClock, AlertTriangle, ArrowLeft, ArrowRight, Check, Clock3, FileQuestion, Lock, Maximize, Play, Send, ShieldAlert, Timer, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../../services/api.js'
import { EmptyState, ErrorState, PageLoading } from '../../components/ui/States.jsx'
import { enterFullscreen, exitFullscreen, fullscreenSupported, useQuizLockdown } from '../../hooks/useQuizLockdown.js'
import QuizReview from '../../components/quiz/QuizReview.jsx'
import './StudentQuizzesPage.css'
import './FocusQuiz.css'

const formatDate = (value) => value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : 'No end time'
// Reminders before the time runs out (in seconds), so students can check and submit.
const timeWarnings = [600, 300, 60]
const answersFromAttempt = (attempt) => Object.fromEntries((attempt.answers || []).map((answer) => [answer.questionId, answer.selectedOption ?? answer.textAnswer ?? '']))

export default function StudentQuizzesPage() {
  const [quizzes, setQuizzes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [details, setDetails] = useState(null)
  const [activeQuiz, setActiveQuiz] = useState(null)
  const [answers, setAnswers] = useState({})
  const [questionIndex, setQuestionIndex] = useState(0)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [timerReady, setTimerReady] = useState(false)
  const [savingState, setSavingState] = useState('saved')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState(null)
  const [review, setReview] = useState(null)
  const [serverOffset, setServerOffset] = useState(0)
  const saveTimer = useRef(null)
  const submitLock = useRef(false)
  const [confirming, setConfirming] = useState(null)
  const [timeWarning, setTimeWarning] = useState(null)
  const [movingOn, setMovingOn] = useState(false)
  const warnedRef = useRef({ attemptId: null, fired: new Set() })
  const inProgress = Boolean(activeQuiz && ['in_progress', 'in-progress'].includes(activeQuiz.attempt.status))
  const locked = Boolean(inProgress && activeQuiz.attempt.lockdown?.enabled)
  const lock = useQuizLockdown({ attemptId: inProgress ? activeQuiz.attempt.id : null, enabled: locked, onReport: handleLeaveReport })

  // The server counted a leave of the locked screen, or submitted the attempt because of it.
  async function handleLeaveReport(data) {
    if (data.submitted) {
      lock.release(); exitFullscreen()
      clearTimeout(saveTimer.current)
      setConfirming(null); setActiveQuiz(null); setAnswers({})
      toast.error('Your quiz was submitted because you left the quiz screen too many times. Ask your teacher if it should be reopened.', { duration: 8000 })
      await load({ resume: false })
      return
    }
    if (data.attempt?.lockdown) setActiveQuiz((current) => current && current.attempt.id === data.attempt.id ? { ...current, attempt: { ...current.attempt, lockdown: data.attempt.lockdown } } : current)
  }

  async function load({ resume = true } = {}) {
    setLoading(true); setError('')
    try {
      const { data } = await api.get('/student/quizzes')
      setQuizzes(data.quizzes)
      if (resume && !activeQuiz) {
        const current = data.quizzes.find((quiz) => quiz.attempt?.status === 'in_progress')
        if (current) await openAttempt(current)
      }
    } catch (e) { setError(apiErrorMessage(e)) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  // While a quiz waits for the teacher to open it, check every 10 seconds so it opens here by itself.
  const waiting = quizzes.some((quiz) => quiz.status === 'published' && quiz.isOpen === false && quiz.attempt?.status !== 'in_progress')
  useEffect(() => {
    if (!waiting || activeQuiz) return undefined
    const timer = setInterval(async () => {
      try {
        const { data } = await api.get('/student/quizzes')
        const opened = data.quizzes.filter((quiz) => quiz.isOpen && quizzes.some((before) => before._id === quiz._id && before.isOpen === false))
        setQuizzes(data.quizzes)
        for (const quiz of opened) toast.success(`${quiz.title} is open. You can start it now.`, { duration: 6000 })
      } catch { /* try again on the next tick */ }
    }, 10_000)
    return () => clearInterval(timer)
  }, [waiting, activeQuiz, quizzes])

  useEffect(() => {
    if (!activeQuiz) return undefined
    setTimerReady(false)
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((new Date(activeQuiz.attempt.expiresAt).getTime() - (Date.now() + serverOffset)) / 1000)))
    update()
    setTimerReady(true)
    const interval = setInterval(update, 1000)
    return () => clearInterval(interval)
  }, [activeQuiz, serverOffset])

  function openAttemptPayload(data) {
    setActiveQuiz({ ...data.quiz, attempt: data.attempt })
    setAnswers(answersFromAttempt(data.attempt))
    // Going back off: resume at the furthest question reached, never earlier.
    setQuestionIndex(data.attempt.navigation?.allowBack === false ? Math.min(data.attempt.navigation.position || 0, Math.max(0, data.quiz.questions.length - 1)) : 0)
    setServerOffset(new Date(data.serverNow).getTime() - Date.now())
    setSavingState('saved')
    setDetails(null)
    setResult(null)
  }

  async function openAttempt(quiz) {
    // Full screen must be asked for during the click itself, before waiting for the server.
    if (quiz.lockdown) enterFullscreen()
    try {
      let response
      if (quiz.attempt?.status === 'in_progress') response = await api.get(`/student/quizzes/${quiz._id}/attempt`)
      else response = await api.post(`/student/quizzes/${quiz._id}/start`)
      if (response.data.attempt.status !== 'in_progress') {
        exitFullscreen()
        toast('This attempt has ended. Check your attempt history for its status.')
        await load({ resume: false })
        return
      }
      openAttemptPayload(response.data)
    } catch (e) { exitFullscreen(); toast.error(apiErrorMessage(e)); await load({ resume: false }) }
  }

  async function viewDetails(quiz) {
    try { const { data } = await api.get(`/student/quizzes/${quiz._id}`); setDetails(data.quiz) } catch (e) { toast.error(apiErrorMessage(e)) }
  }

  const answerPayload = () => activeQuiz.questions.flatMap((question) => {
    const value = answers[question.id]
    if (question.questionType === 'short_answer') return [{ questionId: question.id, textAnswer: value || '' }]
    return Number.isInteger(value) ? [{ questionId: question.id, selectedOption: value }] : []
  })

  async function saveAnswers(position = questionIndex) {
    if (!activeQuiz || !['in_progress', 'in-progress'].includes(activeQuiz.attempt.status)) return
    setSavingState('saving')
    try {
      const { data } = await api.put(`/student/attempts/${activeQuiz.attempt.id}/answers`, { answers: answerPayload(), position })
      setActiveQuiz((current) => current ? { ...current, attempt: data.attempt } : current)
      setServerOffset(new Date(data.serverNow).getTime() - Date.now())
      setSavingState('saved')
    } catch (e) { setSavingState('error'); toast.error(apiErrorMessage(e)) }
  }

  useEffect(() => {
    if (!activeQuiz || !['in_progress', 'in-progress'].includes(activeQuiz.attempt.status)) return undefined
    setSavingState('saving')
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { saveAnswers() }, 450)
    return () => clearTimeout(saveTimer.current)
  }, [answers])

  useEffect(() => {
    const reconnect = () => { if (navigator.onLine) saveAnswers() }
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [activeQuiz, answers])

  async function submitAttempt(automatic = false, confirmed = false) {
    if (!activeQuiz || submitting || submitLock.current) return
    // An in-page dialog: a browser dialog would take focus away and count as leaving the quiz.
    if (!automatic && !confirmed) { setConfirming('submit'); return }
    setConfirming(null)
    submitLock.current = true; setSubmitting(true)
    lock.release()
    try {
      clearTimeout(saveTimer.current)
      await saveAnswers()
      const { data } = await api.post(`/student/attempts/${activeQuiz.attempt.id}/submit`)
      exitFullscreen()
      toast.success(automatic ? 'Time is up. Your quiz has been submitted.' : 'Quiz submitted successfully.')
      setActiveQuiz(null); setAnswers({}); await load({ resume: false })
      // Before the quiz end time only the score is shown; the review opens for everyone at the end.
      if (data.attempt?.autoSubmitReason !== 'leaves') await (data.reviewOpen === false ? openResult(data.attempt.id) : openReview(data.attempt.id))
    } catch (e) {
      toast.error(apiErrorMessage(e))
      if (e.response?.status === 409) { exitFullscreen(); setActiveQuiz(null); await load({ resume: false }) } else lock.rearm()
    } finally { submitLock.current = false; setSubmitting(false) }
  }

  async function exitQuiz() {
    setConfirming(null)
    lock.release()
    clearTimeout(saveTimer.current)
    await saveAnswers()
    if (locked) {
      const data = await lock.reportLeave('exit_button')
      if (data?.submitted) return // handleLeaveReport closed the quiz
    }
    exitFullscreen()
    setActiveQuiz(null); load({ resume: false })
  }

  useEffect(() => {
    if (timerReady && activeQuiz && secondsLeft === 0 && activeQuiz.attempt.status === 'in_progress' && !submitLock.current) submitAttempt(true)
  }, [secondsLeft, activeQuiz, timerReady])

  // 10, 5 and 1 minute before the end: a reminder to check answers and submit. A warning is only
  // given when the quiz was longer than it (an 8 minute quiz gets the 5 and 1 minute ones).
  useEffect(() => {
    if (!timerReady || !inProgress || secondsLeft <= 0) return
    const attempt = activeQuiz.attempt
    if (warnedRef.current.attemptId !== attempt.id) { warnedRef.current = { attemptId: attempt.id, fired: new Set() }; setTimeWarning(null) }
    const total = Math.round((new Date(attempt.expiresAt).getTime() - new Date(attempt.startedAt).getTime()) / 1000)
    const due = timeWarnings.filter((limit) => secondsLeft <= limit && total > limit && !warnedRef.current.fired.has(limit))
    if (!due.length) return
    for (const limit of due) warnedRef.current.fired.add(limit)
    const limit = Math.min(...due)
    setTimeWarning(limit)
    navigator.vibrate?.([200, 100, 200])
  }, [secondsLeft, timerReady, inProgress])

  async function openReview(attemptId) {
    try { const { data } = await api.get(`/student/attempts/${attemptId}/review`); setResult(null); setReview(data) } catch (e) { toast.error(apiErrorMessage(e)) }
  }

  async function openResult(attemptId) {
    try { const { data } = await api.get(`/student/attempts/${attemptId}/result`); setResult(data) } catch (e) { toast.error(apiErrorMessage(e)) }
  }

  // While a quiz is open: no copying, cutting, dragging or right-click menu on the question text.
  // Students can still copy inside their own answer box.
  useEffect(() => {
    if (!activeQuiz) return undefined
    const inAnswer = (event) => event.target instanceof Element && Boolean(event.target.closest('input, textarea'))
    const block = (event) => { if (!inAnswer(event)) event.preventDefault() }
    const events = ['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart']
    for (const name of events) document.addEventListener(name, block)
    window.getSelection()?.removeAllRanges()
    return () => { for (const name of events) document.removeEventListener(name, block) }
  }, [activeQuiz])

  // A scheduled quiz opens by itself: reload the list when the next start time comes.
  const nextStart = quizzes.map((quiz) => quiz.status === 'published' && quiz.startDate ? new Date(quiz.startDate).getTime() : 0).filter((time) => time > Date.now()).sort((a, b) => a - b)[0]
  useEffect(() => {
    if (!nextStart || activeQuiz) return undefined
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get('/student/quizzes')
        setQuizzes(data.quizzes)
        for (const quiz of data.quizzes.filter((item) => item.startDate && new Date(item.startDate).getTime() === nextStart && item.isOpen !== false)) toast.success(`${quiz.title} is open. You can start it now.`, { duration: 6000 })
      } catch { /* the page still opens it on the next load */ }
    }, Math.min(2_000_000_000, Math.max(0, nextStart - Date.now()) + 1000))
    return () => clearTimeout(timer)
  }, [nextStart, activeQuiz])

  if (loading && !quizzes.length) return <PageLoading />
  if (error && !quizzes.length) return <ErrorState message={error} onRetry={() => load()} />

  const currentQuestion = activeQuiz?.questions[questionIndex]
  const forwardOnly = activeQuiz?.attempt?.navigation?.allowBack === false
  // Going back off: save, tell the server this question is now closed, then show the next one.
  async function nextQuestion() {
    const next = Math.min(activeQuiz.questions.length - 1, questionIndex + 1)
    if (!forwardOnly) { setQuestionIndex(next); return }
    setMovingOn(true)
    clearTimeout(saveTimer.current)
    await saveAnswers(next)
    setMovingOn(false)
    setQuestionIndex(next)
  }
    const answeredCount = activeQuiz ? activeQuiz.questions.filter((question) => question.questionType === 'short_answer' ? Boolean(String(answers[question.id] || '').trim()) : Number.isInteger(answers[question.id])).length : 0

  const lockState = activeQuiz?.attempt.lockdown
  const warningsLeft = lockState?.warningsLeft ?? 0
  const warningText = (left) => left > 0 ? `${left} warning${left === 1 ? '' : 's'} left. After that, your quiz is submitted automatically.` : 'No warnings left: if you leave the quiz screen again, your quiz is submitted automatically.'
  const screenBlocked = locked && (lock.away || lock.needsFullscreen)

  if (activeQuiz && currentQuestion) return <div className={`student-active-quiz fq ${locked ? 'student-quiz-locked' : ''}`}>
    <header className="fq-top">
      <button className="fq-exit" onClick={() => setConfirming('exit')}><X size={16} /><span>Exit</span></button>
      <div className="fq-title"><span>{activeQuiz.title}</span></div>
      <div className="fq-top-side">
        {locked && <span className={`fq-chip fq-chip-lock ${warningsLeft === 0 ? 'fq-chip-danger' : ''}`} title={warningText(warningsLeft)}><ShieldAlert size={13} /><span>{warningsLeft}<span className="fq-hide-sm"> warning{warningsLeft === 1 ? '' : 's'} left</span></span></span>}
        <span className={`fq-chip fq-timer ${secondsLeft <= 300 ? 'fq-timer-low' : secondsLeft <= 600 ? 'fq-timer-warn' : ''}`}><Clock3 size={14} /><b>{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</b></span>
      </div>
    </header>
    <nav className="fq-steps" aria-label="Questions">{activeQuiz.questions.map((question, index) => { const done = question.questionType === 'short_answer' ? Boolean(String(answers[question.id] || '').trim()) : Number.isInteger(answers[question.id]); return <button key={question.id} className={`fq-step ${index === questionIndex ? 'fq-step-current' : done ? 'fq-step-done' : index < questionIndex ? 'fq-step-passed' : ''}`} onClick={() => setQuestionIndex(index)} disabled={forwardOnly} aria-label={`Question ${index + 1}${done ? ', answered' : ''}`} aria-current={index === questionIndex ? 'step' : undefined} /> })}</nav>
    {screenBlocked && <div className="quiz-lock-overlay" role="alertdialog" aria-modal="true" aria-labelledby="quiz-lock-title"><section className="panel quiz-lock-card">{lock.away ? <ShieldAlert size={30} /> : <Maximize size={30} />}<h2 id="quiz-lock-title">{lock.away ? 'You left the quiz screen' : 'Continue in full screen'}</h2><p>{lock.away ? 'Leaving the quiz screen counts as a warning.' : 'This quiz runs in full screen. Leaving full screen, switching tabs or apps, or closing the page counts as leaving the quiz.'}</p><p className={warningsLeft === 0 ? 'quiz-lock-last' : ''}><AlertTriangle size={14} /> {warningText(warningsLeft)}</p><button className="button-primary" onClick={() => lock.returnToQuiz()}><Play size={15} /> Return to quiz</button><small>The timer keeps running while you are away.</small></section></div>}
    {timeWarning && secondsLeft > 0 && secondsLeft <= timeWarning && <div className={`fq-alert ${secondsLeft <= 300 ? 'fq-alert-urgent' : ''}`} role="alert"><AlarmClock size={18} className="fq-alert-icon" aria-hidden="true" /><span className="fq-alert-text"><b>{secondsLeft >= 60 ? `${Math.ceil(secondsLeft / 60)} min left` : `${secondsLeft} sec left`}</b>{answeredCount < activeQuiz.questions.length ? <span> · {activeQuiz.questions.length - answeredCount}<span className="fq-long"> not answered</span><span className="fq-short"> to go</span></span> : <span> · all answered</span>}</span><button className="button-primary fq-alert-submit" onClick={() => submitAttempt(false)} disabled={submitting}>Submit</button><button className="fq-alert-close" onClick={() => setTimeWarning(null)} aria-label="Hide reminder"><X size={15} /></button></div>}
    {confirming && <div className="quiz-lock-overlay" role="dialog" aria-modal="true" aria-labelledby="quiz-confirm-title"><section className="panel quiz-lock-card quiz-confirm-card"><h2 id="quiz-confirm-title">{confirming === 'submit' ? 'Submit your quiz now?' : 'Leave the quiz?'}</h2><p>{confirming === 'submit' ? `You answered ${answeredCount} of ${activeQuiz.questions.length} questions. You will not be able to change your answers.` : locked ? `Exiting counts as leaving the quiz screen. ${warningsLeft > 0 ? `You will have ${warningsLeft - 1} warning${warningsLeft - 1 === 1 ? '' : 's'} left` : 'You have no warnings left, so your quiz will be submitted now'}. The timer keeps running.` : 'Your saved answers will be available when you return. The timer keeps running.'}</p><div className="quiz-confirm-actions"><button className="button-secondary" onClick={() => setConfirming(null)}>Stay in quiz</button>{confirming === 'submit' ? <button className="button-primary" disabled={submitting} onClick={() => submitAttempt(false, true)}><Send size={15} /> Submit quiz</button> : <button className="button-primary quiz-exit-confirm" onClick={exitQuiz}><ArrowLeft size={15} /> {locked && warningsLeft === 0 ? 'Submit now' : 'Exit quiz'}</button>}</div></section></div>}
    <main className={`fq-main ${screenBlocked ? 'active-quiz-hidden' : ''}`} aria-hidden={screenBlocked || undefined}>
      <div className="fq-meta"><span>Question {questionIndex + 1} of {activeQuiz.questions.length}</span>{forwardOnly && <span className="fq-oneway-wrap"><span className="fq-dot" /><span className="fq-oneway"><Lock size={11} /> No going back</span></span>}</div>
      <h2 className="fq-question">{currentQuestion.questionText}</h2>
      {currentQuestion.questionType === 'short_answer'
        ? <label className="fq-written"><span>Your answer</span><textarea rows="7" maxLength="10000" placeholder="Write your answer here" value={answers[currentQuestion.id] || ''} onChange={(e) => setAnswers((state) => ({ ...state, [currentQuestion.id]: e.target.value }))} /></label>
        : <div className="fq-options" role="radiogroup">{currentQuestion.options.map((option, index) => { const selected = answers[currentQuestion.id] === index; return <label key={index} className={`fq-option ${selected ? 'fq-option-selected' : ''}`}><input type="radio" name={currentQuestion.id} checked={selected} onChange={() => setAnswers((state) => ({ ...state, [currentQuestion.id]: index }))} /><span className="fq-letter">{selected ? <Check size={15} strokeWidth={3} /> : String.fromCharCode(65 + index)}</span><span className="fq-option-text">{option}</span></label> })}</div>}
    </main>
    <footer className={`fq-bar ${screenBlocked ? 'active-quiz-hidden' : ''}`}>
      <div className="fq-bar-inner">
        {forwardOnly ? <span className="fq-saved">{savingState === 'saving' ? 'Saving…' : savingState === 'error' ? <span className="fq-saved-error">Not saved</span> : <><Check size={13} /> Saved</>}</span> : <button className="button-secondary fq-back" onClick={() => setQuestionIndex((index) => Math.max(0, index - 1))} disabled={questionIndex === 0} aria-label="Previous question"><ArrowLeft size={17} /><span>Previous</span></button>}
        {!forwardOnly && <span className="fq-saved fq-hide-sm">{savingState === 'saving' ? 'Saving…' : savingState === 'error' ? <span className="fq-saved-error">Not saved</span> : <><Check size={13} /> Saved</>}</span>}
        {questionIndex < activeQuiz.questions.length - 1
          ? <button className="button-primary fq-next" onClick={nextQuestion} disabled={movingOn}>{movingOn ? 'Saving…' : 'Next question'}<ArrowRight size={17} /></button>
          : <button className="button-primary fq-next" onClick={() => submitAttempt(false)} disabled={submitting}>{submitting ? 'Submitting…' : 'Submit quiz'}<Send size={16} /></button>}
      </div>
    </footer>
  </div>

  return <div className="student-quizzes-page">
    <div className="section-title-row"><div><div className="section-kicker">CHECK YOUR UNDERSTANDING</div><h1>Quizzes & exams</h1><p>Review the instructions, take timed assessments, and see released results.</p></div></div>
    {error && <p role="alert" className="inline-error">{error}</p>}
    <div className="student-quiz-list">{quizzes.length ? quizzes.map((quiz) => {
      const latest = quiz.attempt
      const isActive = latest?.status === 'in_progress'
      const isWaiting = quiz.status === 'published' && quiz.isOpen === false
      const isAvailable = quiz.status === 'published' && !isWaiting && (!quiz.startDate || new Date(quiz.startDate) <= new Date()) && (!quiz.endDate || new Date(quiz.endDate) > new Date())
      const canRetake = (quiz.attempts?.length || 0) < (quiz.attemptLimit || 1)
      const notYet = quiz.status === 'published' && quiz.startDate && new Date(quiz.startDate) > new Date()
      return <article className="panel student-quiz-card" key={quiz._id}><div className="student-quiz-mark"><FileQuestion size={20} /></div><div className="student-quiz-main"><div className="student-quiz-heading"><h2>{quiz.title}</h2><span className={`status-pill ${isActive || isWaiting ? 'status-pending' : quiz.status === 'closed' ? 'status-inactive' : 'status-complete'}`}>{isActive ? 'In progress' : isWaiting ? 'Waiting for teacher' : notYet ? `Opens ${formatDate(quiz.startDate)}` : quiz.status}</span></div><p>{quiz.description || quiz.instructions || 'Timed class assessment'}</p><div className="content-card-meta"><span>{quiz.questionCount} questions</span><span>{quiz.totalMarks} marks</span>{quiz.lockdown && <span><Lock size={12} /> Locked screen</span>}<span><Clock3 size={13} /> {quiz.durationMinutes} minutes</span>{quiz.endDate && <span>Closes {formatDate(quiz.endDate)}</span>}</div>{quiz.attempts?.length > 0 && <div className="student-attempt-history"><b>Your attempts</b>{quiz.attempts.map((attempt, index) => { const scoreAvailable = attempt.scoreAvailable ?? (quiz.resultsReleased && attempt.score !== null); return <span key={attempt.id}><span className="student-attempt-label">Attempt {quiz.attempts.length - index}: {attempt.status.replace('_', ' ')}{scoreAvailable && attempt.score !== null ? ` · ${attempt.score}/${attempt.maxScore}` : ''}</span>{scoreAvailable && <button className="student-view-marks" onClick={() => openResult(attempt.id)}>View marks</button>}{attempt.status !== 'in_progress' && (attempt.autoSubmitReason === 'leaves' ? <span className="student-review-closed" title="Submitted by the system because you left the quiz screen"><Lock size={12} /> Review closed</span> : attempt.reviewOpen === false ? <span className="student-review-closed" title="Everyone's review opens together when the quiz ends"><Clock3 size={12} /> Review opens {formatDate(quiz.endDate)}</span> : <button className="student-view-marks" onClick={() => openReview(attempt.id)}>Review answers</button>)}</span> })}</div>}</div><div className="student-quiz-actions"><button className="button-secondary" onClick={() => viewDetails(quiz)}><FileQuestion size={14} /> Instructions</button>{isActive ? <button className="button-primary" onClick={() => openAttempt(quiz)}><Play size={14} /> Continue</button> : <button className="button-primary" disabled={!isAvailable || !canRetake} onClick={() => openAttempt(quiz)}><Play size={14} /> {isWaiting && canRetake ? 'Waiting for teacher' : notYet && canRetake ? `Opens ${formatDate(quiz.startDate)}` : latest ? canRetake ? 'Retake quiz' : 'Completed' : isAvailable ? 'Start quiz' : 'Not available'}</button>}</div></article>
    }) : <EmptyState title="No quizzes available" description="Published quizzes for your class will appear here." icon={Timer} />}</div>
    {details && <div className="modal-backdrop" role="presentation"><section className="panel student-quiz-details" role="dialog" aria-modal="true" aria-labelledby="student-quiz-title"><div className="panel-heading"><div><span className="section-kicker">QUIZ INSTRUCTIONS</span><h2 id="student-quiz-title">{details.title}</h2></div><button className="icon-button" onClick={() => setDetails(null)} aria-label="Close"><X size={18} /></button></div><p>{details.description}</p>{details.instructions && <div className="student-quiz-instructions">{details.instructions}</div>}{details.lockdown && <div className="quiz-lock-notice"><Lock size={15} /><p><b>This quiz locks your screen.</b> It opens in full screen{fullscreenSupported() ? '' : ' where your device allows it'}. Switching to another tab or app, leaving full screen, closing the page, or pressing Exit counts as leaving. {details.maxWarnings > 0 ? `You get ${details.maxWarnings} warning${details.maxWarnings === 1 ? '' : 's'}; the next time, your quiz is submitted automatically.` : 'The first time you leave, your quiz is submitted automatically.'}</p></div>}<div className="student-quiz-detail-meta"><span>{details.questionCount} questions</span><span>{details.totalMarks} marks</span><span>{details.durationMinutes} minutes</span>{details.startDate && <span>Starts {formatDate(details.startDate)}</span>}{details.endDate && <span>Closes {formatDate(details.endDate)}</span>}</div><div className="student-quiz-details-actions"><button className="button-secondary" onClick={() => setDetails(null)}>Close</button>{(() => { const quiz = quizzes.find((item) => item._id === details._id); const inProgress = quiz?.attempt?.status === 'in_progress'; const waitingForTeacher = quiz?.status === 'published' && quiz?.isOpen === false && !inProgress; const used = !inProgress && (quiz?.attempts?.length || 0) >= (quiz?.attemptLimit || 1); return <button className="button-primary" disabled={waitingForTeacher || used} onClick={() => { setDetails(null); openAttempt(quiz) }}><Play size={14} /> {used ? 'Completed' : waitingForTeacher ? 'Waiting for teacher' : inProgress ? 'Continue' : 'Begin quiz'}</button> })()}</div></section></div>}
    {review && <QuizReview review={review} onClose={() => setReview(null)} />}
    {result && <div className="modal-backdrop" role="presentation"><section className="panel student-result-modal" role="dialog" aria-modal="true" aria-labelledby="student-result-title"><div className="panel-heading"><div><span className="section-kicker">ASSESSMENT RESULT</span><h2 id="student-result-title">{result.released ? `${result.result.score} / ${result.result.maxScore} marks` : 'Marks pending'}</h2><p>{result.released ? `Submitted ${formatDate(result.result.submittedAt)}` : 'Your quiz was submitted. Your teacher will grade any written answers.'}</p></div><button className="icon-button" onClick={() => setResult(null)} aria-label="Close"><X size={18} /></button></div>{result.released && !result.detailsReleased && <p className="student-result-pending-details">{result.reviewOpensAt ? `Your marks are ready. The review with the questions and correct answers opens for everyone when the quiz ends, ${formatDate(result.reviewOpensAt)}.` : 'Your marks are ready. Detailed answers and feedback will appear when your teacher releases them.'}</p>}{result.released && result.result.questions?.length > 0 && <div className="student-result-answers">{result.result.questions.map((question, index) => <article key={question.id}><div><b>{index + 1}. {question.questionText}</b><span>{question.marksAwarded ?? 'Pending'} / {question.marks} marks</span></div>{result.detailsReleased && <><p>Your answer: {question.questionType === 'short_answer' ? question.textAnswer || 'No response' : question.options[question.selectedOption] || 'No response'}</p>{question.feedback && <small>{question.feedback}</small>}{question.questionType !== 'short_answer' && <small>Correct answer: {question.questionType === 'true_false' ? question.correctAnswer ? 'True' : 'False' : question.options[question.correctOption]}</small>}</>}</article>)}</div>}</section></div>}
  </div>
}

