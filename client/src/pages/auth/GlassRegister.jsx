import { suggestPassword } from '../../utils/password.js'
import { useState } from 'react'
import { ArrowRight, Building2, Eye, EyeOff, Hash, LoaderCircle, LockKeyhole, Mail, School, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { GlassShell } from './GlassLogin.jsx'

/** Student registration on the same glass backdrop as the sign-in screen. */
export default function GlassRegister({ form, update, options, busy, onSubmit }) {
  const [showPassword, setShowPassword] = useState(false)
  const classes = options?.classes || []
  const departments = (options?.departments || []).filter((item) => String(item.faculty) === form.faculty)
  const availableClasses = classes.filter((item) => String(item.department) === form.department)
  const closed = Boolean(options) && classes.length === 0

  return (
    <GlassShell className="glass-register">
      <section className="glass-login-stage glass-register-stage" aria-labelledby="glass-register-title">
        <img className="glass-login-crest" src="/logo.png" alt="Hormuud University logo" />
        <span className="glass-kicker">Student access</span>
        <h1 id="glass-register-title">Start your learning journey</h1>
        <p className="glass-login-subtitle">Create your student account, verify your email, and access your class.</p>

        <div className="glass-panel">
          {!options ? <div className="glass-loading"><LoaderCircle size={26} className="glass-spin" /><span>Loading classes…</span></div> : (
            <form className="glass-register-form" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
              <label className="glass-label">Full name
                <span className="glass-field"><UserRound size={18} aria-hidden="true" /><input autoComplete="name" required maxLength={160} value={form.fullName} onChange={(event) => update('fullName', event.target.value)} placeholder="Enter your full name" /></span>
              </label>
              <label className="glass-label">Student ID
                <span className="glass-field"><Hash size={18} aria-hidden="true" /><input required type="text" inputMode="numeric" pattern="\d{4}" minLength={4} maxLength={4} title="Student ID must be exactly 4 digits" value={form.studentId} onChange={(event) => update('studentId', event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="e.g. 2041" /></span>
              </label>
              <label className="glass-label glass-span-2">Email
                <span className="glass-field"><Mail size={18} aria-hidden="true" /><input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="name@example.com" /></span>
              </label>
              <label className="glass-label">Faculty
                <span className="glass-field"><Building2 size={18} aria-hidden="true" /><select required value={form.faculty} onChange={(event) => update('faculty', event.target.value)}><option value="">Choose faculty</option>{(options.faculties || []).map((item) => <option key={item._id} value={item._id}>{item.name} · {item.code}</option>)}</select></span>
              </label>
              <label className="glass-label">Department
                <span className="glass-field"><Building2 size={18} aria-hidden="true" /><select required value={form.department} onChange={(event) => update('department', event.target.value)} disabled={!form.faculty}><option value="">Choose department</option>{departments.map((item) => <option key={item._id} value={item._id}>{item.name} · {item.code}</option>)}</select></span>
              </label>
              <label className="glass-label">Academic class
                <span className="glass-field"><School size={18} aria-hidden="true" /><select required value={form.class} onChange={(event) => update('class', event.target.value)} disabled={!form.department}><option value="">Choose your class</option>{availableClasses.map((item) => <option key={item._id} value={item._id}>{item.classCode} · {item.name}</option>)}</select></span>
              </label>
              <label className="glass-label">Password
                <span className="glass-field glass-field-password"><LockKeyhole size={18} aria-hidden="true" /><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={8} maxLength={72} value={form.password} onChange={(event) => update('password', event.target.value)} placeholder="8–72 characters" /><button type="button" className="glass-suggest" onClick={() => { update('password', suggestPassword()); setShowPassword(true) }} title="Suggest a strong password">Suggest</button><button type="button" className="glass-icon-button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>
              </label>
              {closed && <p className="glass-notice glass-span-2" role="status">No active classes are open for registration yet. Contact your university administrator.</p>}
              <button className="glass-wide-submit glass-span-2" type="submit" disabled={busy || closed || !form.class}>{busy ? <><LoaderCircle size={18} className="glass-spin" />Creating account…</> : <>Create student account <ArrowRight size={18} /></>}</button>
              <p className="glass-note glass-span-2">We will email you a link to verify your address before you can sign in.</p>
            </form>
          )}
        </div>

        <p className="glass-login-register">Already have an account? <Link to="/login">Sign in <ArrowRight size={14} /></Link></p>
      </section>
    </GlassShell>
  )
}
