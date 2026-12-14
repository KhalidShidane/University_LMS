import { ArrowRight, LockKeyhole } from 'lucide-react'
import { Link } from 'react-router-dom'
import { GlassShell } from './GlassLogin.jsx'

/**
 * Small glass page for the secondary auth screens (forgot/reset password, verify email, two-step
 * sign-in): icon badge, title, text, a glass panel for the form, and an optional link below.
 * tone: '' | 'success' | 'warning' | 'error'
 */
export default function GlassCardPage({ icon, tone = '', title, text, note, footerLink, children, titleId = 'glass-card-title' }) {
  return (
    <GlassShell className="glass-card-page">
      <section className="glass-login-stage glass-card-stage" aria-labelledby={titleId}>
        <span className={`glass-badge ${tone ? `glass-badge-${tone}` : ''}`} aria-hidden="true">{icon}</span>
        <h1 id={titleId}>{title}</h1>
        {text && <p className="glass-login-subtitle" aria-live="polite">{text}</p>}
        {children && <div className="glass-panel">{children}</div>}
        {note && <p className="glass-trust"><LockKeyhole size={14} aria-hidden="true" />{note}</p>}
        {footerLink && <p className="glass-login-register">{footerLink.prompt} <Link to={footerLink.to}>{footerLink.label} <ArrowRight size={14} /></Link></p>}
      </section>
    </GlassShell>
  )
}
