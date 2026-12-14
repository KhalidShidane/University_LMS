import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, Clock3, LoaderCircle, XCircle } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import api, { apiErrorMessage } from '../../services/api.js'
import GlassCardPage from './GlassCard.jsx'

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
    working: { icon: <LoaderCircle size={30} className="glass-spin" />, tone: '', title: 'Confirming your new email…', text: 'Please wait a moment.' },
    changed: { icon: <CheckCircle2 size={30} />, tone: 'success', title: 'Email changed', text: message },
    expired: { icon: <Clock3 size={30} />, tone: 'warning', title: 'Link expired', text: message },
    invalid: { icon: <XCircle size={30} />, tone: 'error', title: 'Link not valid', text: message },
  }[status]

  return <GlassCardPage titleId="confirm-email-title" icon={content.icon} tone={content.tone} title={content.title} text={content.text} note="Confirmation links expire and can only be used once.">
    {status !== 'working' && <Link className="glass-wide-submit" to="/login">Go to sign in <ArrowRight size={18} /></Link>}
  </GlassCardPage>
}
