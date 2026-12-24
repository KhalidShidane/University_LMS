import { useRef, useState } from 'react'
import { FileText, Upload, X } from 'lucide-react'
import toast from 'react-hot-toast'
import './FileDropField.css'

const size = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** Drop zone plus a list of the chosen files; replaces the browser's plain file input. */
export default function FileDropField({ label, files, onChange, accept, hint, maxFiles = 8, maxBytes = 10 * 1024 * 1024, disabled = false }) {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)
  const room = Math.max(0, maxFiles - files.length)

  function addFiles(list) {
    const incoming = [...list]
    const tooBig = incoming.filter((file) => file.size > maxBytes)
    if (tooBig.length) toast.error(`${tooBig.map((file) => file.name).join(', ')}: files must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller`)
    const fresh = incoming.filter((file) => file.size <= maxBytes && !files.some((item) => item.name === file.name && item.size === file.size))
    if (fresh.length > room) toast.error(maxFiles > 1 ? `You can add up to ${maxFiles} files at once` : 'Choose one file')
    if (fresh.length) onChange([...files, ...fresh.slice(0, room)])
  }

  return <div className="file-drop-field">
    {label && <span className="file-drop-label">{label}</span>}
    {room > 0 && <button type="button" disabled={disabled} className={`add-materials-drop ${dragging ? 'is-dragging' : ''}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files) }}>
      <Upload size={20} /><b>{files.length ? 'Add more files' : maxFiles > 1 ? 'Choose files or drag them here' : 'Choose a file or drag it here'}</b>{hint && <small>{hint}</small>}
    </button>}
    <input ref={inputRef} type="file" multiple={maxFiles > 1} accept={accept} hidden onChange={(event) => { addFiles(event.target.files); event.target.value = '' }} />
    {files.length > 0 && <ul className="add-materials-list">{files.map((file) => <li key={`${file.name}-${file.size}`}><FileText size={16} /><span>{file.name}</span><small>{size(file.size)}</small><button type="button" className="icon-button" disabled={disabled} onClick={() => onChange(files.filter((item) => item !== file))} aria-label={`Remove ${file.name}`}><X size={14} /></button></li>)}</ul>}
  </div>
}
