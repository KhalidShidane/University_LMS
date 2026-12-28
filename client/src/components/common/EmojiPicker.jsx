import { useEffect, useRef, useState } from 'react'
import { Smile } from 'lucide-react'
import './EmojiPicker.css'

const groups = [
  { label: 'Smileys', items: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😎', '🤓', '🧐', '🤔', '🤗', '😴', '😮', '😢', '😭', '😤', '😡', '🥳', '😬', '🙄', '😌'] },
  { label: 'Hands', items: ['👍', '👎', '👏', '🙌', '🙏', '🤝', '👋', '✌️', '🤞', '👌', '💪', '☝️', '👉', '✋', '🫡'] },
  { label: 'Study', items: ['📚', '📖', '📝', '✏️', '📌', '📎', '📅', '⏰', '💡', '🎓', '🧠', '💻', '📊', '✅', '❌', '❓', '❗', '⭐', '🔥', '🎯'] },
  { label: 'Hearts', items: ['❤️', '💚', '💙', '💛', '🧡', '💜', '🤍', '💯', '🎉', '✨', '🌟', '☕', '🍀', '🌙', '☀️'] },
]

/** A small emoji panel; `onPick` gets the chosen emoji. */
export default function EmojiPicker({ onPick, label = 'Add emoji', align = 'start' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [open])
  return <span className="emoji-picker" ref={ref}>
    <button type="button" className="icon-button emoji-picker-toggle" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Smile size={18} /></button>
    {open && <div className={`emoji-picker-panel emoji-picker-${align}`} role="dialog" aria-label="Emoji">
      {groups.map((group) => <div key={group.label} className="emoji-picker-group"><small>{group.label}</small><div>{group.items.map((emoji) => <button type="button" key={emoji} onClick={() => { onPick(emoji); setOpen(false) }} aria-label={emoji}>{emoji}</button>)}</div></div>)}
    </div>}
  </span>
}

/** Puts text at the cursor of a textarea or input held in `ref`, and returns the new value. */
export function insertAtCursor(ref, value, insert) {
  const element = ref.current
  if (!element || typeof element.selectionStart !== 'number') return value + insert
  const start = element.selectionStart
  const end = element.selectionEnd
  const next = value.slice(0, start) + insert + value.slice(end)
  requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + insert.length, start + insert.length) })
  return next
}
