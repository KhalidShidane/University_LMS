import { useState } from 'react'
import { ArrowLeft, ArrowRight, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { apiErrorMessage } from '../../services/api.js'
import GlassCardPage from './GlassCard.jsx'

/** Second sign-in step for accounts with two-step verification. */
export default function TwoFactorLoginStep({ challengeToken, completeTwoFactor, onSignedIn, onCancel }) {
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const result = await completeTwoFactor({ challengeToken, code })
      if (result.recoveryCodesLeft !== undefined) toast(`Recovery code used. ${result.recoveryCodesLeft} left. Create new codes in your profile.`, { icon: '🔑', duration: 7000 })
      onSignedIn(result.user)
    } catch (requestError) {
      const errorCode = requestError.response?.data?.code
      if (errorCode === 'CHALLENGE_EXPIRED' || errorCode === 'ACCOUNT_LOCKED') { toast.error(apiErrorMessage(requestError)); onCancel(); return }
      setError(apiErrorMessage(requestError))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return <GlassCardPage
    titleId="two-factor-title"
    icon={useRecovery ? <KeyRound size={30} /> : <ShieldCheck size={30} />}
    title="Two-step verification"
    text={useRecovery ? 'Enter one of the recovery codes you saved when you turned on two-step verification.' : 'Open your authenticator app and enter the 6-digit code for Dersi.'}
    note="Two-step verification protects your account even if your password is known."
  >
    <form className="glass-form" onSubmit={submit}>
      <label className="glass-label">{useRecovery ? 'Recovery code' : 'Authentication code'}
        <span className="glass-field"><LockKeyhole size={18} aria-hidden="true" />
          {useRecovery
            ? <input key="recovery" autoFocus required autoComplete="one-time-code" maxLength={9} value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="XXXX-XXXX" />
            : <input key="totp" autoFocus required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} className="glass-code-input" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} placeholder="123456" />}
        </span>
      </label>
      {error && <p role="alert" className="glass-error">{error}</p>}
      <button className="glass-wide-submit" type="submit" disabled={busy || (useRecovery ? code.length < 8 : code.length !== 6)}>{busy ? <><LoaderCircle size={18} className="glass-spin" />Checking…</> : <>Verify and sign in <ArrowRight size={18} /></>}</button>
      <button type="button" className="glass-ghost" onClick={() => { setUseRecovery((value) => !value); setCode(''); setError('') }}>{useRecovery ? 'Use the authenticator app instead' : 'Lost your phone? Use a recovery code'}</button>
      <button type="button" className="glass-ghost" onClick={onCancel}><ArrowLeft size={15} /> Back to sign in</button>
    </form>
  </GlassCardPage>
}
