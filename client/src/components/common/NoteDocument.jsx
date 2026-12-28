import './NoteDocument.css'

/** Shows a saved note (rich-text JSON) read-only. React escapes all text; links only open http(s) and mailto. */
export default function NoteDocument({ doc, fallbackText = '' }) {
  if (!doc || doc.type !== 'doc' || !Array.isArray(doc.content)) return <div className="note-document"><p style={{ whiteSpace: 'pre-wrap' }}>{fallbackText}</p></div>
  return <div className="note-document">{doc.content.map((node, index) => renderNode(node, index))}</div>
}

const safeLink = (href) => (typeof href === 'string' && /^(https?:|mailto:)/i.test(href) ? href : null)

function renderMarks(text, marks = [], key) {
  return marks.reduce((child, mark, index) => {
    const k = `${key}-${index}`
    if (mark.type === 'bold') return <strong key={k}>{child}</strong>
    if (mark.type === 'italic') return <em key={k}>{child}</em>
    if (mark.type === 'underline') return <u key={k}>{child}</u>
    if (mark.type === 'strike') return <s key={k}>{child}</s>
    if (mark.type === 'code') return <code key={k}>{child}</code>
    if (mark.type === 'highlight') return <mark key={k}>{child}</mark>
    if (mark.type === 'link' && safeLink(mark.attrs?.href)) return <a key={k} href={safeLink(mark.attrs.href)} target="_blank" rel="noopener noreferrer">{child}</a>
    return child
  }, text)
}

function children(node, key) { return (node.content || []).map((child, index) => renderNode(child, `${key}-${index}`)) }

function renderNode(node, key) {
  if (!node || typeof node !== 'object') return null
  const align = node.attrs?.textAlign && node.attrs.textAlign !== 'left' ? { textAlign: node.attrs.textAlign } : undefined
  switch (node.type) {
    case 'text': return <span key={key}>{renderMarks(node.text, node.marks, key)}</span>
    case 'paragraph': return <p key={key} style={align}>{children(node, key)}</p>
    case 'heading': { const Tag = `h${Math.min(6, Math.max(1, Number(node.attrs?.level) || 2))}`; return <Tag key={key} style={align}>{children(node, key)}</Tag> }
    case 'bulletList': return <ul key={key}>{children(node, key)}</ul>
    case 'orderedList': return <ol key={key} start={node.attrs?.start || 1}>{children(node, key)}</ol>
    case 'listItem': return <li key={key}>{children(node, key)}</li>
    case 'blockquote': return <blockquote key={key}>{children(node, key)}</blockquote>
    case 'codeBlock': return <pre key={key}><code>{(node.content || []).map((child) => child.text || '').join('')}</code></pre>
    case 'horizontalRule': return <hr key={key} />
    case 'hardBreak': return <br key={key} />
    case 'table': return <div key={key} className="note-document-table"><table><tbody>{children(node, key)}</tbody></table></div>
    case 'tableRow': return <tr key={key}>{children(node, key)}</tr>
    case 'tableHeader': return <th key={key} colSpan={node.attrs?.colspan || 1} rowSpan={node.attrs?.rowspan || 1}>{children(node, key)}</th>
    case 'tableCell': return <td key={key} colSpan={node.attrs?.colspan || 1} rowSpan={node.attrs?.rowspan || 1}>{children(node, key)}</td>
    case 'inlineMath': return <code key={key} className="note-document-math">{node.attrs?.latex || ''}</code>
    case 'blockMath': return <pre key={key} className="note-document-math">{node.attrs?.latex || ''}</pre>
    default: return node.content ? <div key={key}>{children(node, key)}</div> : null
  }
}
