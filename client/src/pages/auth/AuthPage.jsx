import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext.jsx'
import api, { apiErrorMessage } from '../../services/api.js'
import './AuthPage.css'
import TwoFactorLoginStep from './TwoFactorLoginStep.jsx'
import GlassLogin from './GlassLogin.jsx'
import GlassRegister from './GlassRegister.jsx'

export default function AuthPage({ mode }) {
  const isRegister = mode === 'register'
  const { login, registerStudent, completeTwoFactor } = useAuth()
  const [challenge, setChallenge] = useState('')
  const navigate = useNavigate()
  const location = useLocation()
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [options, setOptions] = useState(null)
  const [form, setForm] = useState({ fullName: '', email: '', password: '', studentId: '', faculty: '', department: '', class: '' })

  useEffect(() => {
    if (!isRegister) return
    api.get('/academic/options').then(({ data }) => setOptions(data)).catch(() => setOptions({ classes: [], departments: [], faculties: [] }))
  }, [isRegister])

  function update(field, value) {
    setForm((current) => field === 'faculty'
      ? { ...current, faculty: value, department: '', class: '' }
      : field === 'department'
        ? { ...current, department: value, class: '' }
        : { ...current, [field]: value })
  }

  async function submit(event, { remember = false } = {}) {
    event?.preventDefault()
    setBusy(true)
    try {
      if (isRegister) {
        const result = await registerStudent(form)
        toast.success(result.emailSent ? 'Account created. Check your email to verify it.' : 'Account created')
        navigate('/verify-email', { replace: true, state: { email: form.email.trim(), emailSent: result.emailSent } })
      } else {
        const result = await login({ email: form.email, password: form.password, remember })
        if (result.twoFactorRequired) { setChallenge(result.challengeToken); return }
        toast.success(`Welcome back, ${result.user.fullName.split(' ')[0]}`)
        navigate(location.state?.from?.pathname || '/app/dashboard', { replace: true })
      }
    } catch (error) {
      const code = error.response?.data?.code
      if (code === 'EMAIL_NOT_VERIFIED' || code === 'EMAIL_PENDING_VERIFICATION') {
        toast.error(apiErrorMessage(error))
        navigate('/verify-email', { state: { email: form.email.trim(), reason: 'login' } })
        return
      }
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (challenge) {
    return <TwoFactorLoginStep challengeToken={challenge} completeTwoFactor={completeTwoFactor} onCancel={() => setChallenge('')} onSignedIn={(user) => { toast.success(`Welcome back, ${user.fullName.split(' ')[0]}`); navigate(location.state?.from?.pathname || '/app/dashboard', { replace: true }) }} />
  }

  if (!isRegister) return <GlassLogin form={form} update={update} busy={busy} onSubmit={(settings) => submit(null, settings)} />
  return <GlassRegister form={form} update={update} options={options} busy={busy} onSubmit={() => submit(null)} />
}
