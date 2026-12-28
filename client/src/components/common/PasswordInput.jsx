import { useState } from 'react'
import { Eye, EyeOff, Sparkles } from 'lucide-react'
import { suggestPassword } from '../../utils/password.js'
import './PasswordInput.css'

/**
 * A password box with a show / hide button. With `onSuggest` (or `suggest`) it also offers a
 * strong password, shown in clear text so the person can see and copy it.
 */
export default function PasswordInput({ value, onChange, suggest = false, onSuggest, autoComplete = 'new-password', ...props }) {
  const [show, setShow] = useState(false)
  function fill() {
    const password = suggestPassword()
    if (onSuggest) onSuggest(password); else onChange(password)
    setShow(true)
  }
  return <span className="password-input">
    <input {...props} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)} />
    {(suggest || onSuggest) && <button type="button" className="password-input-suggest" onClick={fill} title="Suggest a strong password"><Sparkles size={14} /> Suggest</button>}
    <button type="button" className="password-input-eye" onClick={() => setShow((current) => !current)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
  </span>
}
