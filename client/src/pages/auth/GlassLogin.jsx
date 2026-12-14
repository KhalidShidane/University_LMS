import { useEffect, useState } from 'react'
import { ArrowRight, Camera, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, ShieldCheck, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import './GlassLogin.css'

const BACKDROP_KEY = 'lms-login-backdrop'
const REMEMBER_KEY = 'lms-login-remember'

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(timer)
  }, [])
  return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

const readSetting = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback } catch { return fallback } }
const saveSetting = (key, value) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }

/** Shared glass page: campus photo (or frosted glass) backdrop, top bar with background switch and clock. */
export function GlassShell({ className = '', children }) {
  const [backdrop, setBackdrop] = useState(() => (readSetting(BACKDROP_KEY, 'photo') === 'glass' ? 'glass' : 'photo'))
  const time = useClock()
  function chooseBackdrop(value) { setBackdrop(value); saveSetting(BACKDROP_KEY, value) }

  return (
    <main className={`glass-login glass-login-${backdrop} ${className}`}>
      <div className="glass-login-backdrop" aria-hidden="true" />

      <header className="glass-login-topbar">
        <Link className="glass-login-brand" to="/" aria-label="Hormuud University Learning Management System home">
          <img src="/logo.png" alt="" />
          <span>Hormuud University<small>Learning Management System</small></span>
        </Link>
        <div className="glass-login-tools">
          <div className="glass-segment" role="radiogroup" aria-label="Background style">
            <button type="button" role="radio" aria-checked={backdrop === 'photo'} className={backdrop === 'photo' ? 'is-active' : ''} onClick={() => chooseBackdrop('photo')}><Camera size={15} />Photo</button>
            <button type="button" role="radio" aria-checked={backdrop === 'glass'} className={backdrop === 'glass' ? 'is-active' : ''} onClick={() => chooseBackdrop('glass')}><Sparkles size={15} />Glass</button>
          </div>
          <span className="glass-login-clock"><ShieldCheck size={17} aria-hidden="true" /><time>{time}</time></span>
        </div>
      </header>

      {children}

      <footer className="glass-login-footer">© {new Date().getFullYear()} Hormuud University · Secure university access</footer>
    </main>
  )
}

/** Sign-in screen with floating glass controls. */
export default function GlassLogin({ form, update, busy, onSubmit }) {
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(() => readSetting(REMEMBER_KEY, '0') === '1')

  function toggleRemember() { setRemember((value) => { saveSetting(REMEMBER_KEY, value ? '0' : '1'); return !value }) }
  function submit(event) { event.preventDefault(); onSubmit({ remember }) }

  return (
    <GlassShell>
      <section className="glass-login-stage" aria-labelledby="glass-login-title">
        <img className="glass-login-crest" src="/logo.png" alt="Hormuud University logo" />
        <h1 id="glass-login-title">Learning Portal</h1>
        <p className="glass-login-subtitle">Sign in with your university email</p>

        <form className="glass-login-form" onSubmit={submit}>
          <label className="glass-field">
            <span className="glass-visually-hidden">University email</span>
            <Mail size={19} aria-hidden="true" />
            <input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="University email" />
          </label>
          <label className="glass-field glass-field-password">
            <span className="glass-visually-hidden">Password</span>
            <LockKeyhole size={19} aria-hidden="true" />
            <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required minLength={8} maxLength={72} value={form.password} onChange={(event) => update('password', event.target.value)} placeholder="Password" />
            <button type="button" className="glass-icon-button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button>
            <button type="submit" className="glass-submit" disabled={busy} aria-label={busy ? 'Signing in' : 'Sign in'}>{busy ? <LoaderCircle size={19} className="glass-spin" /> : <ArrowRight size={19} />}</button>
          </label>

          <div className="glass-login-options">
            <button type="button" role="switch" aria-checked={remember} className={`glass-switch ${remember ? 'is-on' : ''}`} onClick={toggleRemember}><span className="glass-switch-track"><span className="glass-switch-thumb" /></span>Keep me signed in</button>
            <Link className="glass-link" to="/forgot-password">Forgot password?</Link>
          </div>
        </form>

        <p className="glass-login-register">New to your class? <Link to="/register">Create account <ArrowRight size={14} /></Link></p>
      </section>
    </GlassShell>
  )
}
