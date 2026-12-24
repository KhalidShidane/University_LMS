import { useEffect, useRef, useState } from 'react'
import { Check, Hourglass, Minus, PenLine, X } from 'lucide-react'
import './QuizReview.css'

const formatDate = (value) => value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : ''
const letter = (index) => String.fromCharCode(65 + index)
const resultLabels = { correct: 'Correct', wrong: 'Wrong', partial: 'Part marks', unanswered: 'Not answered', pending: 'To be graded', answered: 'Answered' }
const resultIcons = { correct: Check, wrong: X, partial: Minus, unanswered: Minus, pending: PenLine, answered: Check }

function verdict(percent) {
  if (percent === null) return 'Your teacher will grade your quiz.'
  if (percent >= 85) return 'Excellent work.'
  if (percent >= 70) return 'Good work.'
  if (percent >= 50) return 'You passed. Look at the questions you missed.'
  return 'Keep practising. The questions below show the right answers.'
}

function Option({ text, index, isCorrect, isChosen, showCorrect }) {
  const state = showCorrect && isCorrect ? 'is-correct' : isChosen && showCorrect ? 'is-wrong' : isChosen ? 'is-chosen' : ''
  return <li className={`qr-option ${state}`}>
    <span className="qr-letter" aria-hidden="true">{showCorrect && isCorrect ? <Check size={14} strokeWidth={2.6} /> : isChosen && showCorrect ? <X size={14} strokeWidth={2.6} /> : letter(index)}</span>
    <span className="qr-option-text">{text}</span>
    {isChosen && <span className="qr-tag">Your answer</span>}
    {showCorrect && isCorrect && !isChosen && <span className="qr-tag">Correct answer</span>}
  </li>
}

function Summary({ question }) {
  const chosen = Number.isInteger(question.selectedOption) ? `${letter(question.selectedOption)}. ${question.options[question.selectedOption]}` : null
  const correct = Number.isInteger(question.correctOption) ? `${letter(question.correctOption)}. ${question.options[question.correctOption]}` : null
  if (question.result === 'wrong' && correct) return <p className="qr-summary">You chose <b>{chosen}</b>. The correct answer is <b>{correct}</b>.</p>
  if (question.result === 'unanswered' && correct) return <p className="qr-summary">You did not answer. The correct answer is <b>{correct}</b>.</p>
  return null
}

/** A student's submitted quiz: score, then every question marked right or wrong with the correct answer. */
export default function QuizReview({ review, onClose }) {
  const [filter, setFilter] = useState('all')
  const [scrolled, setScrolled] = useState(false)
  const scrollRef = useRef(null)
  const listRef = useRef(null)
  useEffect(() => {
    const { body } = document
    const previous = body.style.overflow
    body.style.overflow = 'hidden'
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { body.style.overflow = previous; window.removeEventListener('keydown', onKey) }
  }, [onClose])
  const { attempt, questions, detailsReleased, scoreReleased } = review
  const counts = questions.reduce((sum, question) => ({ ...sum, [question.result]: (sum[question.result] || 0) + 1 }), {})
  const percent = scoreReleased && attempt.maxScore ? Math.round((attempt.score / attempt.maxScore) * 100) : null
  const tone = percent === null ? 'none' : percent >= 70 ? 'good' : percent >= 50 ? 'ok' : 'low'
  const wrong = (counts.wrong || 0) + (counts.partial || 0)
  const toLearn = wrong + (counts.unanswered || 0)
  const shown = questions.map((question, index) => ({ ...question, number: index + 1 }))
    .filter((question) => filter === 'all' || (filter === 'learn' ? ['wrong', 'partial', 'unanswered'].includes(question.result) : question.result === 'correct'))
  const reason = attempt.autoSubmitReason === 'time' ? 'Time ran out' : attempt.autoSubmitReason === 'leaves' ? 'Submitted for leaving the quiz' : 'Submitted'

  function pick(value) {
    setFilter(value)
    const box = scrollRef.current
    const list = listRef.current
    if (!box || !list) return
    const tabs = box.querySelector('.qr-tabs')
    const listTop = box.scrollTop + list.getBoundingClientRect().top - box.getBoundingClientRect().top - (tabs?.offsetHeight || 0)
    if (box.scrollTop > listTop) box.scrollTo({ top: listTop, behavior: 'smooth' })
  }

  return <div className="modal-backdrop qr-backdrop" role="presentation"><section className={`panel qr qr-tone-${tone}`} role="dialog" aria-modal="true" aria-labelledby="qr-title">
    <header className={`qr-bar ${scrolled ? 'is-scrolled' : ''}`}>
      <h2 id="qr-title">{review.quiz.title}</h2>
      <button className="qr-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
    </header>

    <div className="qr-scroll" ref={scrollRef} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}>
      <section className="qr-summary-block" aria-label="Your result">
        <p className="qr-label">Your result</p>
        {scoreReleased
          ? <p className="qr-score"><strong>{attempt.score}</strong><span>/ {attempt.maxScore} marks</span><em>{percent}%</em></p>
          : <p className="qr-score"><strong className="qr-score-pending"><Hourglass size={18} /> Marks pending</strong></p>}
        {percent !== null && <div className="qr-meter" role="presentation"><span style={{ width: `${Math.max(percent, 2)}%` }} /></div>}
        <p className="qr-verdict">{verdict(percent)}</p>
        <p className="qr-meta">{reason} · {formatDate(attempt.submittedAt)}</p>

        <ul className="qr-counts">
          {detailsReleased && <li className="is-correct"><i />{counts.correct || 0} correct</li>}
          {detailsReleased && <li className="is-wrong"><i />{wrong} wrong</li>}
          <li className="is-skip"><i />{counts.unanswered || 0} skipped</li>
          {counts.pending > 0 && <li className="is-pending"><i />{counts.pending} to grade</li>}
        </ul>
        {!detailsReleased && <p className="qr-note"><Hourglass size={14} /> The correct answers will appear here when your teacher releases them.</p>}
        {detailsReleased && review.pendingGrading > 0 && scoreReleased && <p className="qr-note"><PenLine size={14} /> Written answers are graded by your teacher. Your score goes up when they do.</p>}
      </section>

      {detailsReleased && <div className="qr-tabs" role="tablist" aria-label="Show questions">
        {[['all', 'All', questions.length], ['learn', 'To review', toLearn], ['correct', 'Correct', counts.correct || 0]].map(([value, label, count]) => <button key={value} role="tab" aria-selected={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => pick(value)}>{label} <span>{count}</span></button>)}
      </div>}

      <ol className="qr-list" ref={listRef}>{shown.map((question) => {
        const Icon = resultIcons[question.result] || Check
        const showCorrect = detailsReleased && question.questionType !== 'short_answer'
        return <li key={question.id} className={`qr-item qr-${question.result}`}>
          <div className="qr-item-top">
            <span className="qr-status"><Icon size={12} strokeWidth={3} aria-hidden="true" />{resultLabels[question.result]}</span>
            <span className="qr-number">Question {question.number}</span>
            {scoreReleased && <span className="qr-marks">{question.marksAwarded ?? 0}/{question.marks}</span>}
          </div>
          <h3>{question.questionText}</h3>
          {question.questionType === 'short_answer'
            ? <div className="qr-written"><span>Your answer</span><p>{question.textAnswer || 'No answer'}</p></div>
            : <ul className="qr-options">{question.options.map((option, index) => <Option key={index} index={index} text={option} isChosen={question.selectedOption === index} isCorrect={question.correctOption === index} showCorrect={showCorrect} />)}</ul>}
          {showCorrect && <Summary question={question} />}
          {question.feedback && <p className="qr-feedback"><b>Teacher feedback</b>{question.feedback}</p>}
        </li>
      })}</ol>
      {!shown.length && <p className="qr-empty">{filter === 'learn' ? 'Nothing to review: every question is correct.' : 'No questions here.'}</p>}
    </div>

    <footer className="qr-foot"><button className="button-primary" onClick={onClose}>Done</button></footer>
  </section></div>
}
