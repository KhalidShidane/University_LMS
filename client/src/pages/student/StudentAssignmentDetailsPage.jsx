import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowLeft, CalendarClock, CheckCircle2, CheckSquare2, FilePlus2, FileUp } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { apiErrorMessage } from '../../services/api.js'
import { ErrorState, PageLoading } from '../../components/ui/States.jsx'
import FileDropField from '../../components/common/FileDropField.jsx'
import PrivateFilePreview from '../../components/common/PrivateFilePreview.jsx'
import './StudentAssignmentDetailsPage.css'

const maxUploadBytes = Number(import.meta.env.VITE_ASSIGNMENT_MAX_FILE_SIZE) || 10 * 1024 * 1024

const dateTime = (value) => new Intl.DateTimeFormat('en', { timeZone: 'Africa/Nairobi', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value))
const acceptedSubmissionExtensions = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'webp'])

export default function StudentAssignmentDetailsPage() {
  const { id } = useParams(); const [assignment, setAssignment] = useState(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [selectedFile, setSelectedFile] = useState(null); const [uploading, setUploading] = useState(false); const [progress, setProgress] = useState(0)
  async function load() { setLoading(true); setError(''); try { const { data } = await api.get(`/student/assignments/${id}`); setAssignment(data.assignment) } catch (e) { setError(apiErrorMessage(e)) } finally { setLoading(false) } }
  useEffect(() => { load() }, [id])
  async function downloadAttachment(file) {
    try { const { data } = await api.get(`/assignments/${id}/attachments/${file._id}/download`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.originalName; anchor.click(); URL.revokeObjectURL(url) } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function downloadSubmission() {
    try { const { data } = await api.get(`/submissions/${assignment.submission.id}/download`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const anchor = document.createElement('a'); anchor.href = url; anchor.download = assignment.submission.originalName || 'submission.pdf'; anchor.click(); URL.revokeObjectURL(url) } catch (e) { toast.error(apiErrorMessage(e)) }
  }
  async function submit(event) {
    event.preventDefault()
    if (!selectedFile) { toast.error('Choose a file first'); return }
    const extension = selectedFile.name.split('.').pop().toLowerCase()
    if (!acceptedSubmissionExtensions.has(extension)) { toast.error('Choose a PDF, Word, PowerPoint, or image (JPG, PNG, WEBP) file'); return }
    const body = new FormData(); body.append('file', selectedFile); setUploading(true); setProgress(0)
    try { await api.post(`/student/assignments/${id}/submit`, body, { onUploadProgress: (e) => setProgress(Math.round(e.loaded * 100 / (e.total || e.loaded))) }); toast.success('Assignment submitted successfully'); setSelectedFile(null); await load() }
    catch (e) { toast.error(apiErrorMessage(e)) } finally { setUploading(false); setProgress(0) }
  }
  if (loading) return <PageLoading />
  if (error) return <ErrorState message={error} onRetry={load} />
  if (!assignment) return null
  const submission = assignment.submission
  const graded = submission?.marksAwarded !== undefined
  const canSubmit = assignment.status === 'published' && assignment.deadlineState !== 'overdue' && assignment.deadlineState !== 'closed'
  return <><div className="section-title-row"><div><div className="section-kicker">{submission ? 'ASSIGNMENT RESULT' : 'ASSIGNMENT DETAILS'}</div><h1>{assignment.title}</h1><p>{submission ? 'Your submitted work and grade.' : 'Review the requirements, deadline, and any resources from your teacher.'}</p></div><Link className="button-secondary" to="/app/assignments"><ArrowLeft size={15} /> All assignments</Link></div><div className={`assignment-detail-layout ${submission ? 'assignment-result-layout' : ''}`}><div className="assignment-detail-main">{!submission && <article className="panel assignment-detail-panel"><div className="assignment-detail-meta"><span className={`status-pill ${assignment.deadlineState === 'overdue' ? 'status-late' : 'status-pending'}`}>{assignment.deadlineState === 'overdue' ? 'Overdue' : assignment.deadlineState === 'closed' ? 'Closed' : assignment.deadlineState === 'due' ? 'Due soon' : 'Upcoming'}</span><span><CalendarClock size={15} />Due {dateTime(assignment.dueDate)}</span><span>{assignment.totalMarks ?? assignment.maxScore} total marks</span></div>{assignment.description && <div className="assignment-description"><h2>About this assignment</h2><p>{assignment.description}</p></div>}<div className="assignment-description"><h2>Instructions</h2><p>{assignment.instructions || 'No additional instructions were provided.'}</p></div>{assignment.attachments?.length > 0 && <div className="assignment-resources"><h2>Assignment resources</h2>{assignment.attachments.map((file) => <div className="assignment-resource-row" key={file._id}><FilePlus2 size={16} /><span>{file.originalName}</span><PrivateFilePreview src={`/assignments/${id}/attachments/${file._id}/download`} title={file.originalName} mimeType={file.mimeType} /><button aria-label={`Download ${file.originalName}`} onClick={() => downloadAttachment(file)}><ArrowDownToLine size={15} /></button></div>)}</div>}</article>}
      {submission && <section className="panel assignment-submission-panel"><div className="panel-heading"><div><h2>Your submission</h2><p>Submitted {dateTime(submission.submittedAt)}</p></div><span className={`status-pill ${graded ? 'status-complete' : 'status-pending'}`}>{graded ? 'Graded' : 'Submitted'}</span></div><div className="student-submitted-file"><FilePlus2 size={17} /><span>{submission.originalName}</span><button className="button-secondary" onClick={downloadSubmission}><ArrowDownToLine size={15} /> Download file</button></div>{graded ? <div className="assignment-result-card"><div><small>YOUR RESULT</small><strong>{submission.marksAwarded} <span>/ {assignment.totalMarks ?? assignment.maxScore}</span></strong></div><div><small>GRADED</small><b>{submission.gradedAt ? dateTime(submission.gradedAt) : 'Recently'}</b></div>{submission.feedback && <div className="assignment-feedback"><small>TEACHER FEEDBACK</small><p>{submission.feedback}</p></div>}</div> : <div className="grade-waiting">Your teacher has received your work. Your grade and feedback will appear here after marking.</div>}</section>}
      {!submission && canSubmit && <section className="panel assignment-submit-panel"><div className="panel-heading"><div><h2>{submission ? 'Replace your file' : 'Submit your work'}</h2><p>{submission ? 'You can replace your file until the deadline. Replacing a graded file clears the current grade.' : 'Upload one PDF, Word, PowerPoint, or image file. You may replace it before the deadline.'}</p></div><FileUp size={19} /></div><form onSubmit={submit}><FileDropField files={selectedFile ? [selectedFile] : []} onChange={(list) => setSelectedFile(list[0] || null)} maxFiles={1} maxBytes={maxUploadBytes} disabled={uploading} accept="application/pdf,.pdf,application/msword,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx,application/vnd.ms-powerpoint,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation,.pptx,image/jpeg,.jpg,.jpeg,image/png,.png,image/webp,.webp" hint={`PDF, Word, PowerPoint or image · up to ${Math.round(maxUploadBytes / 1024 / 1024)} MB`} /><div className="assignment-upload-footer"><button className="button-primary" disabled={uploading || !selectedFile}>{uploading ? `Uploading ${progress}%` : submission ? 'Replace submission' : 'Submit file'}<ArrowDownToLine size={15} /></button></div>{uploading && <progress className="assignment-upload-progress" max="100" value={progress} />}</form></section>}
      {!canSubmit && !submission && <div className="assignment-deadline-message"><CalendarClock size={17} />The deadline has passed or this assignment is closed. New submissions are no longer accepted.</div>}
    </div>{!submission && <aside className="panel assignment-detail-aside"><span className="assignment-aside-icon"><CheckSquare2 size={20} /></span><h2>Submission checklist</h2><ul><li>Submit your work as a PDF, Word, PowerPoint, or image file.</li><li>Submit before the deadline to ensure it is accepted.</li><li>You may replace your file while submissions remain open.</li></ul>{graded ? <div className="grade-ready"><CheckCircle2 size={16} />Your grade and feedback are ready.</div> : submission ? <div className="grade-waiting">Your teacher has received this submission. Grade details will appear here after marking.</div> : <div className="grade-waiting">Your result will appear here after your teacher grades the work.</div>}</aside>}</div></>
}
