import './PostToClasses.css'

const classLabel = (item) => `${item.classCode} · ${item.name}`

/** A row of tickable classes. `locked` is always included and cannot be unticked. */
export function ClassChips({ legend, items, selected, onChange, locked, hint }) {
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id])
  return <fieldset className="post-to-classes">
    <legend>{legend}</legend>
    <div className="post-to-classes-options">
      {locked && <label className="post-to-class is-selected"><input type="checkbox" checked disabled />{classLabel(locked)}</label>}
      {items.map((item) => { const id = String(item._id); const checked = selected.includes(id); return <label key={id} className={`post-to-class ${checked ? 'is-selected' : ''}`}><input type="checkbox" checked={checked} onChange={() => toggle(id)} />{classLabel(item)}</label> })}
    </div>
    {hint && <small>{hint}</small>}
  </fieldset>
}

/** Other classes that share at least one of the teacher's courses with this class (from /teacher/courses). */
export function classesTaughtTogether(courses, classId) {
  const classOf = (item) => String(item.assignmentClassId || item.class?._id || '')
  const courseIds = new Set(courses.filter((item) => classOf(item) === String(classId)).map((item) => item._id))
  return [...new Set(courses.filter((item) => courseIds.has(item._id)).map(classOf))].filter((id) => id && id !== String(classId))
}

/**
 * Lets a teacher send one lesson, assignment or quiz to several classes at once.
 * `current` always receives it; `others` are optional and each gets its own copy.
 */
export default function PostToClasses({ current, others, selected, onChange, editing = false }) {
  if (!others.length) return null
  return <ClassChips legend="Post to" locked={current} items={others} selected={selected} onChange={onChange} hint={editing ? 'Tick a class to post a copy there too. Classes that already have it are skipped, and their copy is not changed.' : 'Posted once to every ticked class. Publishing or closing it later applies to all of them; submissions and text edits stay separate per class.'} />
}

/** Success text for a status change that also reached the copies in other classes. */
export const statusMessage = (message, copiesUpdated) => copiesUpdated ? `${message} · also in ${copiesUpdated} more ${copiesUpdated === 1 ? 'class' : 'classes'}` : message

/** Success text that names how many classes received the item. */
export const postedMessage = (message, result) => {
  if (!result) return message
  const { posted, skipped } = result
  const parts = [message]
  if (posted.length) parts.push(`posted to ${posted.length} more ${posted.length === 1 ? 'class' : 'classes'}`)
  if (skipped.length) parts.push(`${skipped.length} ${skipped.length === 1 ? 'class' : 'classes'} already had it`)
  return parts.join(' · ')
}
