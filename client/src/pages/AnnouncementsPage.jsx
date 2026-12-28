import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CornerDownRight, Megaphone, MessageCircle, Send, Trash2, Users } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../services/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { PageLoading } from '../components/ui/States.jsx'
import ProfileAvatar from '../components/common/ProfileAvatar.jsx'
import EmojiPicker, { insertAtCursor } from '../components/common/EmojiPicker.jsx'
import './AnnouncementsPage.css'

export default function AnnouncementsPage() {
  const { user } = useAuth()
  const [announcements, setAnnouncements] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const emptyForm = { title: '', message: '', emailAudience: 'none', emailTarget: '', classIds: [], allowComments: true }
  const [teacherClasses, setTeacherClasses] = useState([])
  const [searchParams] = useSearchParams()
  const messageRef = useRef(null)
  const [form, setForm] = useState(emptyForm)
  const [academic, setAcademic] = useState({ faculties: [], departments: [], classes: [] })
  async function load() {
    try { const { data } = await api.get('/announcements'); setAnnouncements(data.announcements || []) }
    catch (error) { toast.error(apiErrorMessage(error)) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (user?.role !== 'teacher') return
    api.get('/teacher/classes').then(({ data }) => { const classes = data.classes || []; setTeacherClasses(classes); if (classes.length === 1) setForm((current) => ({ ...current, classIds: [String(classes[0]._id)] })) }).catch(() => {})
  }, [user?.role])
  useEffect(() => {
    if (user?.role !== 'admin') return
    api.get('/academic/options').then(({ data }) => setAcademic({ faculties: data.faculties || [], departments: data.departments || [], classes: data.classes || [] })).catch(() => {})
  }, [user?.role])
  const targetOptions = form.emailAudience === 'faculty' ? academic.faculties : form.emailAudience === 'department' ? academic.departments : form.emailAudience === 'class' ? academic.classes : []
  async function submit(event) {
    event.preventDefault()
    if (user?.role === 'teacher' && !form.classIds.length) { toast.error('Choose at least one class'); return }
    setSaving(true)
    if (form.emailAudience === 'all_students' && !window.confirm('Email this announcement to every active student? Emails use the shared daily sending quota.')) { setSaving(false); return }
    try {
      const payload = user?.role === 'teacher'
        ? { title: form.title, message: form.message, classIds: form.classIds, allowComments: form.allowComments }
        : { title: form.title, message: form.message, allowComments: form.allowComments, emailAudience: form.emailAudience, ...(targetOptions.length || form.emailTarget ? { emailTarget: form.emailTarget } : {}) }
      const { data } = await api.post('/announcements', payload)
      setAnnouncements((current) => [data.announcement, ...current]); setForm({ ...emptyForm, classIds: teacherClasses.length === 1 ? form.classIds : [] })
      toast.success(user?.role === 'teacher' ? `Posted to ${data.announcement.classes?.map((item) => item.classCode).join(', ') || 'your classes'}` : form.emailAudience === 'none' ? 'Announcement published' : 'Announcement published; emails are being queued')
    }
    catch (error) { toast.error(apiErrorMessage(error)) }
    finally { setSaving(false) }
  }
  async function remove(item) {
    if (!window.confirm(`Remove “${item.title}”? Students will no longer see it or its comments.`)) return
    try { await api.delete(`/announcements/${item._id}`); setAnnouncements((current) => current.filter((entry) => entry._id !== item._id)); toast.success('Announcement removed') } catch (error) { toast.error(apiErrorMessage(error)) }
  }
  const toggleClass = (id) => setForm((current) => ({ ...current, classIds: current.classIds.includes(id) ? current.classIds.filter((item) => item !== id) : [...current.classIds, id] }))
  const focusId = searchParams.get('focus')
  const composer = user?.role === 'teacher'
    ? <form className="panel announcement-compose" onSubmit={submit}><div className="panel-heading"><div><h2>Post to your classes</h2><p>Students in the classes you tick see it and get a notification. They can comment and ask questions.</p></div><Megaphone size={19} /></div>
      <fieldset className="announcement-classes"><legend>Classes</legend><div>{teacherClasses.map((item) => { const id = String(item._id); const checked = form.classIds.includes(id); return <label key={id} className={checked ? 'is-selected' : ''}><input type="checkbox" checked={checked} onChange={() => toggleClass(id)} />{item.classCode} · {item.name}</label> })}{!teacherClasses.length && <small>You have no classes assigned yet.</small>}</div></fieldset>
      <label>Title<input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
      <label>Message<textarea ref={messageRef} required maxLength={5000} rows={5} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /></label>
      <div className="announcement-actions"><EmojiPicker onPick={(emoji) => setForm((current) => ({ ...current, message: insertAtCursor(messageRef, current.message, emoji) }))} /><label className="announcement-toggle"><input type="checkbox" checked={form.allowComments} onChange={(event) => setForm({ ...form, allowComments: event.target.checked })} />Allow comments</label><button className="button-primary" disabled={saving || !form.classIds.length}><Send size={15} />{saving ? 'Posting…' : 'Post'}</button></div></form>
    : null
  return <div className="announcements-page">
    <div className="section-title-row"><div><div className="section-kicker">UNIVERSITY UPDATES</div><h1>Announcements</h1><p>{user?.role === 'student' ? 'Updates from the university and your teachers. Comment or ask a question under any post.' : user?.role === 'teacher' ? 'Post to your classes and answer students’ comments.' : 'Updates from the university administration.'}</p></div></div>
    {composer}
    {user?.role === 'admin' && <form className="panel announcement-compose" onSubmit={submit}><div className="panel-heading"><div><h2>Publish an announcement</h2><p>Teachers and students will be able to view it.</p></div><Megaphone size={19} /></div><label>Title<input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label><label>Message<textarea required maxLength={5000} rows={5} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /></label><div className="announcement-email-row"><label>Email notification<select value={form.emailAudience} onChange={(event) => setForm({ ...form, emailAudience: event.target.value, emailTarget: '' })}><option value="none">Don’t send email (in-app only)</option><option value="class">Email students in a class</option><option value="department">Email students in a department</option><option value="faculty">Email students in a faculty</option><option value="all_students">Email all students</option></select></label>{['class', 'department', 'faculty'].includes(form.emailAudience) && <label>{form.emailAudience[0].toUpperCase() + form.emailAudience.slice(1)}<select required value={form.emailTarget} onChange={(event) => setForm({ ...form, emailTarget: event.target.value })}><option value="">Choose {form.emailAudience}</option>{targetOptions.map((item) => <option key={item._id} value={item._id}>{item.name}{item.code || item.classCode ? ` · ${item.code || item.classCode}` : ''}</option>)}</select></label>}</div><div className="announcement-actions"><label className="announcement-toggle"><input type="checkbox" checked={form.allowComments} onChange={(event) => setForm({ ...form, allowComments: event.target.checked })} />Allow comments</label><button className="button-primary" disabled={saving}><Send size={15} />{saving ? 'Publishing…' : 'Publish'}</button></div></form>}
    {loading ? <PageLoading /> : <div className="announcement-list">{announcements.map((item) => <AnnouncementCard key={item._id} item={item} user={user} focused={focusId === item._id} onRemove={() => remove(item)} />)}{!announcements.length && <div className="panel announcement-empty">There are no announcements yet.</div>}</div>}
  </div>
}

const dateTime = (value) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
const roleLabel = (person) => person?.role === 'teacher' ? 'Teacher' : person?.role === 'admin' ? 'Administration' : null

function AnnouncementCard({ item, user, focused, onRemove }) {
  const [open, setOpen] = useState(focused)
  const [count, setCount] = useState(item.commentsCount || 0)
  const ref = useRef(null)
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [focused])
  return <article ref={ref} className={`panel announcement-card ${focused ? 'is-focused' : ''}`}>
    <div className="announcement-card-heading"><div className="announcement-author"><ProfileAvatar user={item.author} size="normal" /><div><h2>{item.title}</h2><small>{item.author?.fullName || 'Administration'}{roleLabel(item.author) ? ` · ${roleLabel(item.author)}` : ''} · {dateTime(item.createdAt)}</small></div></div>{item.canManage ? <button type="button" className="icon-button" onClick={onRemove} aria-label="Remove announcement" title="Remove announcement"><Trash2 size={16} /></button> : <Megaphone size={18} />}</div>
    {item.classes?.length > 0 && <div className="announcement-class-tags"><Users size={13} />{item.classes.map((entry) => <span key={entry._id}>{entry.classCode}</span>)}</div>}
    <p>{item.message}</p>
    {item.allowComments !== false && <button type="button" className="button-quiet announcement-comments-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}><MessageCircle size={15} /> {count ? `${count} comment${count === 1 ? '' : 's'}` : 'Comment'}</button>}
    {open && item.allowComments !== false && <AnnouncementComments announcement={item} user={user} onCount={setCount} />}
  </article>
}

function AnnouncementComments({ announcement, user, onCount }) {
  const [comments, setComments] = useState(null)
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const [sending, setSending] = useState(false)
  const inputRef = useRef(null)
  async function load() {
    try { const { data } = await api.get(`/announcements/${announcement._id}/comments`); setComments(data.comments); onCount(data.comments.length) } catch (error) { toast.error(apiErrorMessage(error)); setComments([]) }
  }
  useEffect(() => { load(); const timer = setInterval(() => { if (!document.hidden) load() }, 20_000); return () => clearInterval(timer) }, [announcement._id])
  async function send(event) {
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    try {
      const { data } = await api.post(`/announcements/${announcement._id}/comments`, { text, parentId: replyTo?._id })
      setComments((current) => { const next = [...(current || []), data.comment]; onCount(next.length); return next })
      setText(''); setReplyTo(null)
    } catch (error) { toast.error(apiErrorMessage(error)) } finally { setSending(false) }
  }
  async function remove(comment) {
    if (!window.confirm('Remove this comment?')) return
    try { await api.delete(`/announcements/${announcement._id}/comments/${comment._id}`); await load() } catch (error) { toast.error(apiErrorMessage(error)) }
  }
  function reply(comment) { setReplyTo(comment); requestAnimationFrame(() => inputRef.current?.focus()) }
  if (comments === null) return <div className="announcement-comments"><small className="announcement-comments-empty">Loading comments…</small></div>
  const top = comments.filter((comment) => !comment.parent)
  const repliesOf = (id) => comments.filter((comment) => String(comment.parent) === String(id))
  const own = (comment) => String(comment.author?._id) === String(user?.id || user?._id)
  const line = (comment, isReply) => <div key={comment._id} className={`announcement-comment ${isReply ? 'is-reply' : ''}`}>
    <ProfileAvatar user={comment.author} size="small" />
    <div className="announcement-comment-body">
      <div className="announcement-comment-bubble"><b>{comment.author?.fullName || 'Member'}{roleLabel(comment.author) && <em>{roleLabel(comment.author)}</em>}</b><p>{comment.text}</p></div>
      <div className="announcement-comment-meta"><time>{dateTime(comment.createdAt)}</time><button type="button" onClick={() => reply(isReply ? comments.find((entry) => String(entry._id) === String(comment.parent)) || comment : comment)}>Reply</button>{comment.canDelete && <button type="button" onClick={() => remove(comment)}>{own(comment) ? 'Delete' : 'Remove'}</button>}</div>
    </div>
  </div>
  return <div className="announcement-comments">
    {top.length ? top.map((comment) => <div key={comment._id} className="announcement-thread">{line(comment, false)}{repliesOf(comment._id).map((child) => line(child, true))}</div>) : <small className="announcement-comments-empty">No comments yet. Ask a question or say something.</small>}
    <form className="announcement-comment-form" onSubmit={send}>
      {replyTo && <div className="announcement-replying"><CornerDownRight size={13} /> Replying to {replyTo.author?.fullName || 'comment'}<button type="button" onClick={() => setReplyTo(null)}>Cancel</button></div>}
      <div className="announcement-comment-input"><textarea ref={inputRef} rows={1} maxLength={2000} placeholder={replyTo ? 'Write a reply…' : 'Write a comment…'} aria-label="Write a comment" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) send(event) }} /><EmojiPicker align="end" onPick={(emoji) => setText((current) => insertAtCursor(inputRef, current, emoji))} /><button className="button-primary" disabled={!text.trim() || sending} aria-label="Send comment"><Send size={15} /></button></div>
    </form>
  </div>
}
