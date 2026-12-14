import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Clock3, LockKeyhole, XCircle } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import api, { apiErrorMessage } from '../../services/api.js'
import './AuthPage.css'

export default function ConfirmEmailChangePage() {
  const { token = '' } = useParams()
  const [status, setStatus] = useState(token ? 'working' : 'invalid')
  const [message, setMessage] = useState(token ? '' : 'This confirmation link is incomplete.')
  const started = useRef(false)

  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    // Keep the single-use token out of browser history once it has been read.
    window.history.replaceState(null, '', '/confirm-email')
    api.post('/auth/confirm-email-change', { token })
      .then(({ data }) => { setStatus('changed'); setMessage(data.message) })
      .catch((error) => { setStatus(error.response?.data?.status === 'expired' ? 'expired' : 'invalid'); setMessage(apiErrorMessage(error)) })
  }, [token])

  const content = {
    working: { icon: <Clock3 size={26} />, title: 'Confirming your new email…', text: 'Please wait a moment.' },
    changed: { icon: <CheckCircle2 size={26} />, title: 'Email changed', text: message },
    expired: { icon: <Clock3 size={26} />, title: 'Link expired', text: message },
    invalid: { icon: <XCircle size={26} />, title: 'Link not valid', text: message },
  }[status]

  return (
    <main className="auth-screen auth-screen-login">
      <header className="auth-topbar">
        <Link className="auth-wordmark" to="/" aria-label="Learning Management System home"><img className="auth-brand-logo" src="/logo.png" alt="" /><span>Hormuud University<small>LEARNING MANAGEMENT SYSTEM</small></span></Link>
      </header>
      <section className="auth-stage" aria-labelledby="confirm-email-title">
        <div className="auth-card verify-email-card" aria-live="polite">
          <div className="auth-login-card-heading">
            <span className={`verify-email-icon verify-email-${status === 'changed' ? 'verified' : status === 'working' ? 'verifying' : status}`}>{content.icon}</span>
            <h1 id="confirm-email-title">{content.title}</h1>
            <p>{content.text}</p>
          </div>
          {status !== 'working' && <Link className="button-primary auth-submit" to="/login">Go to sign in <ArrowRight size={17} /></Link>}
        </div>
        <div className="auth-trust-note"><LockKeyhole size={14} /><span>Confirmation links expire and can only be used once.</span></div>
      </section>
    </main>
  )
}
