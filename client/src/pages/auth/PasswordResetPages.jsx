import { suggestPassword } from '../../utils/password.js'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, Mail, MailCheck, XCircle } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import api, { apiErrorMessage } from '../../services/api.js'
import GlassCardPage from './GlassCard.jsx'

const NOTE = 'Reset links expire after one hour and work only once.'
const SIGN_IN = { prompt: 'Remembered it?', to: '/login', label: 'Sign in' }

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState('')
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const { data } = await api.post('/auth/forgot-password', { email })
      setSent(data.message)
    } catch (requestError) {
      setError(apiErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return <GlassCardPage icon={<MailCheck size={30} />} tone="success" title="Check your email" text={sent} note={NOTE}>
      <Link className="glass-ghost" to="/login"><ArrowLeft size={16} /> Back to sign in</Link>
    </GlassCardPage>
  }
  return <GlassCardPage icon={<KeyRound size={30} />} title="Forgot your password?" text="Enter your account email and we will send you a link to choose a new password." note={NOTE} footerLink={SIGN_IN}>
    <form className="glass-form" onSubmit={submit}>
      <label className="glass-label">Email
        <span className="glass-field"><Mail size={18} aria-hidden="true" /><input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@university.edu" /></span>
      </label>
      {error && <p role="alert" className="glass-error">{error}</p>}
      <button className="glass-wide-submit" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={18} className="glass-spin" />Sending…</> : <>Send reset link <ArrowRight size={18} /></>}</button>
    </form>
  </GlassCardPage>
}

export function ResetPasswordPage() {
  const params = useParams()
  const token = useRef(params.token || '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  // Keep the single-use token out of browser history.
  useEffect(() => { if (params.token) window.history.replaceState(null, '', '/reset-password') }, [params.token])

  const tooShort = password.length > 0 && password.length < 8
  const mismatch = confirm.length > 0 && confirm !== password

  async function submit(event) {
    event.preventDefault()
    if (password.length < 8 || password !== confirm) return
    setBusy(true)
    try {
      const { data } = await api.post('/auth/reset-password', { token: token.current, password })
      setResult({ ok: true, message: data.message })
    } catch (requestError) {
      setResult({ ok: false, message: apiErrorMessage(requestError) })
    } finally {
      setBusy(false)
    }
  }

  const requestNew = <Link className="glass-wide-submit" to="/forgot-password">Request a new link <ArrowRight size={18} /></Link>
  if (!token.current) {
    return <GlassCardPage icon={<XCircle size={30} />} tone="error" title="Link not valid" text="Open the reset link from your email, or request a new one." note={NOTE} footerLink={SIGN_IN}>{requestNew}</GlassCardPage>
  }
  if (result?.ok) {
    return <GlassCardPage icon={<CheckCircle2 size={30} />} tone="success" title="Password changed" text={result.message}>
      <Link className="glass-wide-submit" to="/login">Sign in <ArrowRight size={18} /></Link>
    </GlassCardPage>
  }
  if (result && !result.ok) {
    return <GlassCardPage icon={<XCircle size={30} />} tone="error" title="Could not reset password" text={result.message} note={NOTE} footerLink={SIGN_IN}>{requestNew}</GlassCardPage>
  }
  return <GlassCardPage icon={<KeyRound size={30} />} title="Choose a new password" text="Use at least 8 characters. You will be signed out of all other devices." note={NOTE}>
    <form className="glass-form" onSubmit={submit}>
      <label className="glass-label">New password
        <span className="glass-field glass-field-password"><LockKeyhole size={18} aria-hidden="true" /><input type={show ? 'text' : 'password'} autoComplete="new-password" required minLength={8} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="8–72 characters" /><button type="button" className="glass-suggest" onClick={() => { const value = suggestPassword(); setPassword(value); setConfirm(value); setShow(true) }} title="Suggest a strong password">Suggest</button><button type="button" className="glass-icon-button" onClick={() => setShow((value) => !value)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>
      </label>
      <label className="glass-label">Confirm new password
        <span className="glass-field"><LockKeyhole size={18} aria-hidden="true" /><input type={show ? 'text' : 'password'} autoComplete="new-password" required minLength={8} maxLength={72} value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Type it again" /></span>
      </label>
      {(tooShort || mismatch) && <p role="alert" className="glass-error">{tooShort ? 'Use at least 8 characters.' : 'The passwords do not match.'}</p>}
      <button className="glass-wide-submit" type="submit" disabled={busy || password.length < 8 || password !== confirm}>{busy ? <><LoaderCircle size={18} className="glass-spin" />Saving…</> : <>Change password <ArrowRight size={18} /></>}</button>
    </form>
  </GlassCardPage>
}
