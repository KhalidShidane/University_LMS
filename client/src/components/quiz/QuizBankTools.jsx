import { useRef, useState } from 'react'
import { AlertTriangle, DoorOpen, ListChecks, Undo2, Download, FileSpreadsheet, Lock, RotateCcw, Shuffle, Upload, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../../services/api.js'
import { saveBlob } from '../../utils/download.js'
import './QuizBankTools.css'

export const questionTypes = ['multiple_choice', 'true_false', 'short_answer']
export const typeLabels = { multiple_choice: 'Multiple choice', true_false: 'True / False', short_answer: 'Short answer' }

export const emptySelection = () => ({ enabled: false, counts: { multiple_choice: 0, true_false: 0, short_answer: 0 }, marks: { multiple_choice: 1, true_false: 1, short_answer: 1 } })

export function bankCounts(questions) {
  const counts = { multiple_choice: 0, true_false: 0, short_answer: 0 }
  for (const question of questions) counts[question.questionType || 'multiple_choice'] += 1
  return counts
}

/** Students who can start before any question is shared (0 when nothing is drawn). */
export function distinctStudents(bank, counts) {
  const limits = questionTypes.filter((type) => Number(counts[type]) > 0).map((type) => Math.floor(bank[type] / Number(counts[type])))
  return limits.length ? Math.min(...limits) : 0
}

/** Marks to two decimals: 12 marks over 20 questions is 0.6 each and adds back up to 12. */
export const roundMarks = (value) => Math.round(Number(value || 0) * 100) / 100

export function selectionTotalMarks(selection) {
  return roundMarks(questionTypes.reduce((sum, type) => sum + (Number(selection.counts[type]) || 0) * (Number(selection.marks[type]) || 0), 0))
}

/** The total marks the teacher gave a type: typed in, or questions per student times marks each. */
export const typeTotal = (selection, type) => selection.totals?.[type] ?? roundMarks((Number(selection.counts[type]) || 0) * (Number(selection.marks[type]) || 0))

/** Download a template for one question type, or upload a filled one. */
export function QuizExcelImport({ onImported }) {
  const inputRefs = useRef({})
  const [busy, setBusy] = useState('')
  const [problems, setProblems] = useState(null)

  async function download(type) {
    setBusy(`download:${type}`)
    try { saveBlob(await api.get(`/teacher/quizzes/templates/${type}`, { responseType: 'blob' }), `quiz-${type}-template.xlsx`) } catch (e) { toast.error(apiErrorMessage(e)) } finally { setBusy('') }
  }
  function chooseFile(type) { setProblems(null); inputRefs.current[type]?.click() }
  async function upload(uploadType, event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(`upload:${uploadType}`)
    try {
      const body = new FormData()
      body.append('file', file)
      const { data } = await api.post(`/teacher/quizzes/import/${uploadType}`, body)
      onImported(data.questions, data.marks, uploadType)
      toast.success(`${data.questions.length} ${typeLabels[uploadType].toLowerCase()} question${data.questions.length === 1 ? '' : 's'} added${data.marks ? ` · ${data.marks} mark${data.marks === 1 ? '' : 's'} each` : ''}`)
    } catch (e) {
      const errors = e.response?.data?.errors
      if (errors?.length) setProblems({ type: uploadType, file: file.name, message: apiErrorMessage(e), errors })
      else toast.error(apiErrorMessage(e))
    } finally { setBusy('') }
  }

  return <section className="quiz-bank-section">
    <div className="quiz-bank-section-heading"><FileSpreadsheet size={16} /><div><h3>Import questions from Excel</h3><p>Download the template for a question type, fill one question per row, then upload it. Write the marks once, in the first row, and every question in the file gets them. You can upload several files.</p></div></div>
    <div className="quiz-import-grid">{questionTypes.map((type) => <div className="quiz-import-card" key={type}>
      <b>{typeLabels[type]}</b>
      <div><button type="button" className="button-quiet" disabled={Boolean(busy)} onClick={() => download(type)}><Download size={14} /> {busy === `download:${type}` ? 'Preparing…' : 'Template'}</button><button type="button" className="button-secondary" disabled={Boolean(busy)} onClick={() => chooseFile(type)}><Upload size={14} /> {busy === `upload:${type}` ? 'Reading…' : 'Upload'}</button></div>
      <input ref={(element) => { inputRefs.current[type] = element }} type="file" hidden aria-label={`Upload ${typeLabels[type].toLowerCase()} template`} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => upload(type, event)} />
    </div>)}</div>
    {problems && <div className="quiz-import-problems" role="alert"><div><AlertTriangle size={15} /><b>{problems.file}: {problems.message}</b><button type="button" className="icon-button" onClick={() => setProblems(null)} aria-label="Dismiss"><X size={14} /></button></div><ul>{problems.errors.map((item) => <li key={`${item.row}-${item.message}`}>Row {item.row}: {item.message}</li>)}</ul></div>}
  </section>
}

/** Marks for every question of a type, set once. Changing one sets all questions of that type. */
export function QuizTypeMarks({ marks, questions, onChange }) {
  const bank = bankCounts(questions)
  return <section className="quiz-bank-section quiz-type-marks">
    <div className="quiz-bank-section-heading"><ListChecks size={16} /><div><h3>Marks per question type</h3><p>Set the marks once for each type. Every question of that type gets them, including ones you add or import later.</p></div></div>
    <div className="quiz-type-marks-grid">{questionTypes.map((type) => <label key={type}><span>{typeLabels[type]}<small>{bank[type]} question{bank[type] === 1 ? '' : 's'}</small></span><span className="quiz-type-marks-input"><input type="number" min="0.5" max="1000" step="0.5" aria-label={`Marks for each ${typeLabels[type].toLowerCase()} question`} value={marks[type]} onChange={(e) => onChange(type, e.target.value === '' ? '' : Number(e.target.value))} /><em>each</em></span></label>)}</div>
  </section>
}

/** Per-type questions per student, with how many students the bank covers. */
export function QuizBankSettings({ selection, onChange, questions, classStudents }) {
  const bank = bankCounts(questions)
  // The teacher sets how many questions each student gets and the total marks for them; each
  // question is worth the total divided by that number.
  function change(type, { count = selection.counts[type], total = typeTotal(selection, type) }) {
    const each = Number(count) > 0 && Number(total) > 0 ? Number(total) / Number(count) : selection.marks[type]
    onChange({ ...selection, counts: { ...selection.counts, [type]: count }, totals: { ...(selection.totals || {}), [type]: total }, marks: { ...selection.marks, [type]: each } })
  }
  const capacity = distinctStudents(bank, selection.counts)
  const perStudent = questionTypes.reduce((sum, type) => sum + (Number(selection.counts[type]) || 0), 0)
  const short = classStudents > 0 && perStudent > 0 && capacity < classStudents
  const missing = questionTypes.filter((type) => Number(selection.counts[type]) > 0).map((type) => ({ type, more: Math.max(0, classStudents * Number(selection.counts[type]) - bank[type]) })).filter((item) => item.more > 0)

  return <section className="quiz-bank-section">
    <label className="quiz-bank-toggle"><input type="checkbox" checked={selection.enabled} onChange={(e) => onChange({ ...selection, enabled: e.target.checked, counts: e.target.checked && !perStudent ? { ...bank } : selection.counts })} /><Shuffle size={15} /><span><b>Give each student their own random questions</b><small>The questions above become a bank. Each student gets the number you set for each type, and students share as few questions as the bank allows.</small></span></label>
    {selection.enabled && <>
      <div className="quiz-bank-table" role="table">
        <div role="row" className="quiz-bank-row quiz-bank-head"><span role="columnheader">Type</span><span role="columnheader">In bank</span><span role="columnheader">Per student</span><span role="columnheader">Total marks</span><span role="columnheader">Each</span></div>
        {questionTypes.map((type) => { const count = Number(selection.counts[type]) || 0; return <div role="row" className="quiz-bank-row" key={type}><span role="cell">{typeLabels[type]}</span><span role="cell">{bank[type]}</span><span role="cell"><input type="number" min="0" max={bank[type]} step="1" aria-label={`${typeLabels[type]} questions per student`} value={selection.counts[type]} onChange={(e) => change(type, { count: e.target.value === '' ? '' : Number(e.target.value) })} disabled={!bank[type]} /></span><span role="cell"><input type="number" min="0.01" max="100000" step="any" aria-label={`Total marks for ${typeLabels[type].toLowerCase()} questions`} value={count ? typeTotal(selection, type) : ''} placeholder={count ? '' : '–'} onChange={(e) => change(type, { total: e.target.value === '' ? '' : Number(e.target.value) })} disabled={!count} /></span><span role="cell" className="quiz-bank-each">{count && Number(typeTotal(selection, type)) > 0 ? roundMarks(Number(typeTotal(selection, type)) / count) : '–'}</span></div> })}
      </div>
      <p className={`quiz-bank-capacity ${short ? 'quiz-bank-capacity-short' : ''}`}>
        {!perStudent ? 'Set how many questions each student gets.' : <>Each student gets {perStudent} question{perStudent === 1 ? '' : 's'} worth {selectionTotalMarks(selection)} marks. The bank covers <b>{capacity}</b> student{capacity === 1 ? '' : 's'} with no shared question{classStudents ? <> · the class has <b>{classStudents}</b></> : ''}.</>}
        {short && missing.length > 0 && <> Some students will share questions. To avoid that, add {missing.map((item) => `${item.more} ${typeLabels[item.type].toLowerCase()}`).join(' and ')} question{missing.length === 1 && missing[0].more === 1 ? '' : 's'}.</>}
      </p>
    </>}
  </section>
}

export function QuizLockdownSettings({ lockdown, maxWarnings, waitForTeacher, instantReview, allowBack, scheduled = false, onChange }) {
  return <section className="quiz-bank-section">
    <label className="quiz-bank-toggle"><input type="checkbox" checked={Boolean(allowBack)} onChange={(e) => onChange({ allowBack: e.target.checked })} /><Undo2 size={15} /><span><b>Students can go back to earlier questions</b><small>Off: students see one question at a time, and after "Next" they cannot return to it. On: they can move back and forth until they submit.</small></span></label>
    <label className="quiz-bank-toggle"><input type="checkbox" checked={Boolean(instantReview)} onChange={(e) => onChange({ instantReview: e.target.checked })} /><ListChecks size={15} /><span><b>Show the score when a student finishes</b><small>{scheduled ? 'Each student sees their score as soon as they submit. The questions and correct answers open for everyone at the close time, so nobody can pass them on.' : 'Each student sees their score, and the correct answers, as soon as they submit or their time runs out. Set a close time to keep the questions closed until everyone is done. Written answers show once you grade them.'}</small></span></label>
    <label className={`quiz-bank-toggle ${scheduled ? 'is-disabled' : ''}`}><input type="checkbox" checked={!scheduled && Boolean(waitForTeacher)} disabled={scheduled} onChange={(e) => onChange({ waitForTeacher: e.target.checked })} /><DoorOpen size={15} /><span><b>Students wait until I open the quiz</b><small>{scheduled ? 'Not needed: the quiz opens by itself at the open time.' : 'After you publish, students can see the quiz but cannot start it. Press "Open for students" when you are ready (for example when everyone is in the room).'}</small></span></label>
    <label className="quiz-bank-toggle"><input type="checkbox" checked={lockdown} onChange={(e) => onChange({ lockdown: e.target.checked })} /><Lock size={15} /><span><b>Lock the quiz screen</b><small>The quiz opens full screen. Leaving it (another tab or app, leaving full screen, or Exit) counts as leaving. Students get a warning each time; after the last warning the quiz is submitted automatically. You can reopen it for them.</small></span></label>
    {lockdown && <label className="quiz-bank-warnings">Warnings before automatic submission<select value={maxWarnings} onChange={(e) => onChange({ maxWarnings: Number(e.target.value) })}>{[0, 1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count === 0 ? 'None: submit on first leave' : `${count} warning${count === 1 ? '' : 's'}`}</option>)}</select></label>}
  </section>
}

const leaveLabels = { tab_hidden: 'switched tab or app', window_blur: 'left the window', fullscreen_exit: 'left full screen', exit_button: 'pressed Exit', page_leave: 'closed or reloaded the page' }
export const describeLeave = (reason) => leaveLabels[reason] || reason

/** Teacher chooses how to reopen a student's finished attempt. */
export function ReopenAttemptDialog({ attempt, bankMode, onClose, onReopened }) {
  // Same rule as the server: the time left when the attempt was submitted.
  const remaining = attempt.remainingMs ?? Math.max(0, new Date(attempt.endsAt).getTime() - new Date(attempt.submittedAt || attempt.endsAt).getTime())
  const canContinue = remaining >= 5000
  const [mode, setMode] = useState(canContinue && attempt.autoSubmitReason === 'leaves' ? 'continue' : bankMode ? 'restart_new' : 'restart_mix')
  const [saving, setSaving] = useState(false)
  const minutes = remaining ? Math.max(1, Math.round(remaining / 60000)) : null
  async function submit() {
    setSaving(true)
    try { await api.post(`/teacher/attempts/${attempt.id}/reopen`, { mode }); toast.success(`Quiz reopened for ${attempt.student?.fullName || 'the student'}`); onReopened() } catch (e) { toast.error(apiErrorMessage(e)) } finally { setSaving(false) }
  }
  const options = [
    { value: 'continue', title: 'Continue where they left off', text: minutes ? `Same questions and saved answers, with the ${minutes} minute${minutes === 1 ? '' : 's'} that were left.` : 'Same questions and saved answers, with the time that was left.', disabled: !canContinue },
    ...(bankMode ? [
      { value: 'restart_new', title: 'Restart with new questions', text: 'A fresh attempt and full time, with questions this student has not had.' },
      { value: 'restart_mix', title: 'Restart with old and new questions', text: 'A fresh attempt and full time: about half of the previous questions, the rest new.' },
    ] : [{ value: 'restart_mix', title: 'Restart the quiz', text: 'A fresh attempt with full time and the questions in a new order. Saved answers are cleared.' }]),
  ]
  return <div className="modal-backdrop quiz-reopen-backdrop" role="presentation"><section className="panel quiz-reopen-dialog" role="dialog" aria-modal="true" aria-labelledby="reopen-title">
    <div className="panel-heading"><div><span className="section-kicker"><RotateCcw size={11} /> REOPEN QUIZ</span><h2 id="reopen-title">{attempt.student?.fullName || 'Student'}</h2><p>{attempt.autoSubmitReason === 'leaves' ? `Submitted automatically after leaving the quiz screen ${attempt.strikes} time${attempt.strikes === 1 ? '' : 's'}.` : attempt.autoSubmitReason === 'time' ? 'Submitted automatically when the time ran out.' : 'Submitted by the student.'}</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <div className="quiz-reopen-options">{options.map((option) => <label key={option.value} className={`${mode === option.value ? 'quiz-reopen-selected' : ''} ${option.disabled ? 'quiz-reopen-disabled' : ''}`}><input type="radio" name="reopen-mode" value={option.value} checked={mode === option.value} disabled={option.disabled} onChange={() => setMode(option.value)} /><span><b>{option.title}</b><small>{option.disabled ? 'No time was left on this attempt.' : option.text}</small></span></label>)}</div>
    <p className="quiz-reopen-note">Warnings start again from zero.{mode !== 'continue' ? ' The previous answers and marks of this attempt are replaced.' : ''}</p>
    <div className="quiz-reopen-actions"><button type="button" className="button-secondary" onClick={onClose}>Cancel</button><button type="button" className="button-primary" disabled={saving} onClick={submit}><RotateCcw size={14} /> {saving ? 'Reopening…' : 'Reopen quiz'}</button></div>
  </section></div>
}
