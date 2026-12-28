import PasswordInput from './PasswordInput.jsx'
import { useState } from 'react'
import { KeyRound, Mail, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../../services/api.js'

const MIN_PASSWORD = 8

/** Change your own password (current password required) or email (confirmed through a link). */
export default function AccountSecurityPanel({ email }) {
  const [mode, setMode] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '', newEmail: '' })
  const [notice, setNotice] = useState('')
  const update = (field) => (event) => setForm((value) => ({ ...value, [field]: event.target.value }))
  const close = () => { setMode(''); setForm({ currentPassword: '', newPassword: '', confirmPassword: '', newEmail: '' }) }

  async function savePassword(event) {
    event.preventDefault()
    if (form.newPassword !== form.confirmPassword) return toast.error('The new passwords do not match')
    setBusy(true)
    try {
      const { data } = await api.post('/auth/change-password', { currentPassword: form.currentPassword, newPassword: form.newPassword })
      toast.success(data.message)
      close()
    } catch (error) { toast.error(apiErrorMessage(error)) } finally { setBusy(false) }
  }

  async function requestEmail(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const { data } = await api.post('/auth/change-email', { currentPassword: form.currentPassword, newEmail: form.newEmail })
      setNotice(data.message)
      close()
    } catch (error) { toast.error(apiErrorMessage(error)) } finally { setBusy(false) }
  }

  return <section className="panel two-factor-panel account-security-panel">
    <div className="panel-heading"><div><h2>Sign-in &amp; security</h2><p>Change the password or email address you use to sign in.</p></div><ShieldCheck size={18} className="panel-heading-icon" /></div>
    {notice && <p className="two-factor-state is-on" role="status"><Mail size={18} /><span>{notice}</span></p>}
    {!mode && <div className="two-factor-actions">
      <button type="button" className="button-secondary" onClick={() => { setNotice(''); setMode('password') }}><KeyRound size={15} /> Change password</button>
      <button type="button" className="button-secondary" onClick={() => { setNotice(''); setMode('email') }}><Mail size={15} /> Change email</button>
    </div>}
    {mode === 'password' && <form className="two-factor-setup" onSubmit={savePassword}>
      <label>Current password<PasswordInput required autoFocus autoComplete="current-password" value={form.currentPassword} onChange={(value) => setForm((current) => ({ ...current, currentPassword: value }))} /></label>
      <label>New password<PasswordInput required minLength={MIN_PASSWORD} maxLength={72} value={form.newPassword} onChange={(value) => setForm((current) => ({ ...current, newPassword: value }))} onSuggest={(value) => setForm((current) => ({ ...current, newPassword: value, confirmPassword: value }))} /></label>
      <label>Confirm new password<PasswordInput required minLength={MIN_PASSWORD} maxLength={72} value={form.confirmPassword} onChange={(value) => setForm((current) => ({ ...current, confirmPassword: value }))} /></label>
      <p className="two-factor-muted">At least {MIN_PASSWORD} characters. Other devices signed in to your account will be signed out.</p>
      <div className="two-factor-actions"><button type="button" className="button-secondary" onClick={close} disabled={busy}>Cancel</button><button className="button-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button></div>
    </form>}
    {mode === 'email' && <form className="two-factor-setup" onSubmit={requestEmail}>
      <p className="two-factor-muted">Current email: <b>{email}</b></p>
      <label>New email address<input type="email" required autoFocus maxLength={254} autoComplete="email" value={form.newEmail} onChange={update('newEmail')} /></label>
      <label>Current password<input type="password" required autoComplete="current-password" value={form.currentPassword} onChange={update('currentPassword')} /></label>
      <p className="two-factor-muted">We will send a confirmation link to the new address. Your email changes only after you open it.</p>
      <div className="two-factor-actions"><button type="button" className="button-secondary" onClick={close} disabled={busy}>Cancel</button><button className="button-primary" disabled={busy}>{busy ? 'Sending…' : 'Send confirmation link'}</button></div>
    </form>}
  </section>
}
