import mongoose from 'mongoose'
import Class from '../models/Class.js'
import Course from '../models/Course.js'
import Note from '../models/Note.js'
import { sanitizeNoteContent } from '../services/noteContent.service.js'
import Conversation from '../models/Conversation.js'
import Message from '../models/Message.js'
import User from '../models/User.js'
import { createNotification } from '../services/notifications.service.js'

const pageSettings = (query) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1)
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 30))
  return { page, limit, skip: (page - 1) * limit }
}
function fail(status, message) { const error = new Error(message); error.status = status; throw error }
function conversationKey(participants, classId) { return `${[...participants.map(String)].sort().join(':')}:${String(classId || 'none')}` }

/**
 * Classes whose students may chat with this class's students: the class itself and every class
 * that takes a course with it (for example BSE and BDS sharing a subject), with those courses' names.
 */
const linkedCache = new Map()
async function linkedClasses(classId) {
  const key = String(classId || '')
  const hit = linkedCache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value
  const value = await findLinkedClasses(classId)
  if (linkedCache.size > 500) linkedCache.clear()
  linkedCache.set(key, { value, expires: Date.now() + 30_000 })
  return value
}

async function findLinkedClasses(classId) {
  const linked = new Map()
  if (!classId) return linked
  linked.set(String(classId), [])
  const courses = await Course.find({ isActive: true, $or: [{ class: classId }, { 'teachingAssignments.class': classId }] }).select('name class teachingAssignments.class').lean()
  for (const course of courses) {
    for (const id of [course.class, ...(course.teachingAssignments || []).map((item) => item.class)].filter(Boolean).map(String)) {
      if (id === String(classId)) continue
      if (!linked.has(id)) linked.set(id, [])
      if (!linked.get(id).includes(course.name)) linked.get(id).push(course.name)
    }
  }
  return linked
}

async function allowedPair(user, target, requestedClassId) {
  if (!target || !target.isActive) fail(404, 'An authorized contact was not found')
  const supportPair = (user.role === 'teacher' && target.role === 'admin') || (user.role === 'admin' && target.role === 'teacher')
  if (supportPair) {
    if (requestedClassId) fail(400, 'Support conversations do not use a class')
    return null
  }
  if (user.role === 'student' && target.role === 'student') {
    // Classmates, and students of classes that share a course with this class.
    if (String(target._id) === String(user._id) || requestedClassId) fail(404, 'An authorized classmate was not found')
    const linked = await linkedClasses(user.class)
    if (!target.class || !linked.has(String(target.class))) fail(404, 'An authorized classmate was not found')
    const activeClasses = await Class.countDocuments({ _id: { $in: [user.class, target.class] }, isActive: true })
    if (activeClasses < (String(user.class) === String(target.class) ? 1 : 2)) fail(404, 'An authorized classmate was not found')
    return null
  }
  if (!['teacher', 'student'].includes(target.role) || target.role === user.role) fail(404, 'An authorized classmate was not found')
  let academicClass
  if (user.role === 'student') {
    academicClass = await Class.findOne({ _id: user.class, isActive: true }).select('_id').lean()
    if (!academicClass || String(target.role) !== 'teacher' || !target.assignedClasses.some((id) => String(id) === String(academicClass._id))) fail(404, 'An authorized class teacher was not found')
    if (requestedClassId && String(requestedClassId) !== String(academicClass._id)) fail(400, 'Conversations are limited to your assigned class')
  } else if (user.role === 'teacher') {
    if (target.role !== 'student' || !user.assignedClasses.some((id) => String(id) === String(target.class))) fail(404, 'An authorized student was not found')
    const classId = requestedClassId || target.class
    if (String(classId) !== String(target.class) || !user.assignedClasses.some((id) => String(id) === String(classId))) fail(404, 'An authorized student was not found')
    academicClass = await Class.findOne({ _id: classId, isActive: true }).select('_id').lean()
    if (!academicClass) fail(404, 'An authorized student was not found')
  } else fail(403, 'Messaging is available to teachers, students, and support administrators')
  return academicClass._id
}

async function ownedConversation(user, conversationId) {
  if (!mongoose.isValidObjectId(conversationId)) fail(400, 'A valid conversation ID is required')
  const conversation = await Conversation.findOne({ _id: conversationId, participants: user._id }).exec()
  if (!conversation) fail(404, 'Conversation not found')
  const otherId = conversation.participants.find((participant) => String(participant) !== String(user._id))
  const other = await User.findOne({ _id: otherId, isActive: true }).select('_id role class assignedClasses isActive').exec()
  try { await allowedPair(user, other, conversation.classId) } catch { fail(404, 'Conversation not found') }
  return conversation
}

export async function listConversations(req, res) {
  const { page, limit, skip } = pageSettings(req.query)
  const filter = { participants: req.user._id }
  const [conversations, total] = await Promise.all([
    Conversation.find(filter).populate('participants', 'fullName role studentId profileImage class assignedClasses isActive').sort({ lastMessageAt: -1, updatedAt: -1 }).skip(skip).limit(limit).lean(),
    Conversation.countDocuments(filter),
  ])
  const authorizedConversations = []
  for (const conversation of conversations) {
    const other = conversation.participants.find((participant) => String(participant._id) !== String(req.user._id))
    try { await allowedPair(req.user, other, conversation.classId); authorizedConversations.push(conversation) } catch { /* Hide conversations after class permissions change. */ }
  }
  const unread = authorizedConversations.length ? await Message.aggregate([
    { $match: { conversationId: { $in: authorizedConversations.map((item) => item._id) }, senderId: { $ne: req.user._id }, isRead: false } },
    { $group: { _id: '$conversationId', count: { $sum: 1 } } },
  ]) : []
  const unreadByConversation = new Map(unread.map((item) => [String(item._id), item.count]))
  return res.json({ success: true, conversations: authorizedConversations.map((conversation) => ({ ...conversation, unreadCount: unreadByConversation.get(String(conversation._id)) || 0, otherParticipant: conversation.participants.find((participant) => String(participant._id) !== String(req.user._id)) || null })), pagination: { page, limit, total, pages: Math.ceil(total / limit) } })
}

export async function listConversationContacts(req, res) {
  let contacts
  if (req.user.role === 'student') {
    const academicClass = await Class.findById(req.user.class).select('_id isActive classCode').lean()
    if (!academicClass?.isActive) contacts = []
    else {
      const linked = await linkedClasses(academicClass._id)
      const classes = await Class.find({ _id: { $in: [...linked.keys()] }, isActive: true }).select('_id classCode name').lean()
      const classById = new Map(classes.map((item) => [String(item._id), item]))
      const [teachers, students] = await Promise.all([
        User.find({ role: 'teacher', assignedClasses: academicClass._id, isActive: true }).select('fullName role profileImage department').sort({ fullName: 1 }).lean(),
        User.find({ role: 'student', class: { $in: classes.map((item) => item._id) }, isActive: true, _id: { $ne: req.user._id } }).select('fullName role studentId profileImage class').sort({ fullName: 1 }).limit(2000).lean(),
      ])
      contacts = [
        ...teachers.map((teacher) => ({ ...teacher, group: 'Teachers' })),
        ...students.map((student) => {
          const own = String(student.class) === String(academicClass._id)
          const studentClass = classById.get(String(student.class))
          return { ...student, classCode: studentClass?.classCode || '', group: own ? `Classmates · ${academicClass.classCode}` : `${studentClass?.classCode || 'Class'} · shares ${linked.get(String(student.class)).join(', ')}` }
        }),
      ]
    }
  } else if (req.user.role === 'teacher' && req.query.support === '1') {
    contacts = await User.find({ role: 'admin', isActive: true }).select('fullName role profileImage').sort({ fullName: 1 }).lean()
  } else if (req.user.role === 'teacher') {
    const classes = await Class.find({ _id: { $in: req.user.assignedClasses }, isActive: true }).select('_id').lean()
    contacts = classes.length ? await User.find({ role: 'student', class: { $in: classes.map((item) => item._id) }, isActive: true }).select('fullName role studentId profileImage class').sort({ fullName: 1 }).lean() : []
  } else {
    contacts = await User.find({ role: 'teacher', isActive: true }).select('fullName role profileImage').sort({ fullName: 1 }).lean()
  }
  const conversations = await Conversation.find({ participants: req.user._id }).select('participants classId').lean()
  const existingKeys = new Set(conversations.map((item) => `${[...item.participants.map(String)].sort().join(':')}:${String(item.classId || 'none')}`))
  return res.json({ success: true, contacts: contacts.map((contact) => {
    const classId = req.user.role === 'student' ? (contact.role === 'student' ? null : req.user.class) : req.user.role === 'teacher' && contact.role === 'student' ? contact.class : null
    const participants = [req.user._id, contact._id]
    return { ...contact, classId, conversationExists: existingKeys.has(conversationKey(participants, classId)) }
  }) })
}

export async function createConversation(req, res) {
  const targetId = req.body?.targetUserId || req.body?.teacherId || req.body?.studentId
  if (!mongoose.isValidObjectId(targetId)) fail(400, 'Choose a valid conversation contact')
  const target = await User.findById(targetId).select('fullName role class assignedClasses isActive studentId profileImage').exec()
  const classId = await allowedPair(req.user, target, req.body?.classId)
  const participants = [req.user._id, target._id]
  const participantKey = conversationKey(participants, classId)
  let conversation = await Conversation.findOne({ participantKey }).exec()
  if (!conversation) {
    try { conversation = await Conversation.create({ participants, classId, participantKey }) } catch (error) {
      if (error.code !== 11000) throw error
      conversation = await Conversation.findOne({ participantKey }).exec()
    }
  }
  await conversation.populate('participants', 'fullName role studentId profileImage')
  return res.status(201).json({ success: true, conversation, created: conversation.createdAt.getTime() === conversation.updatedAt.getTime() })
}

export async function listConversationMessages(req, res) {
  const conversation = await ownedConversation(req.user, req.params.id)
  const { page, limit, skip } = pageSettings(req.query)
  const [messages, total] = await Promise.all([
    Message.find({ conversationId: conversation._id }).select('-sharedNote.content').sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Message.countDocuments({ conversationId: conversation._id }),
  ])
  return res.json({ success: true, conversationId: conversation._id, messages: messages.reverse(), pagination: { page, limit, total, pages: Math.ceil(total / limit) } })
}

function sanitizeText(value) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
}

export async function sendConversationMessage(req, res) {
  const conversation = await ownedConversation(req.user, req.params.id)
  let sharedNote
  if (req.body?.noteId) {
    // Students share one of their own notes; the chat keeps a copy of it.
    if (req.user.role !== 'student' || !mongoose.isValidObjectId(req.body.noteId)) fail(400, 'Choose one of your notes to share')
    const note = await Note.findOne({ _id: req.body.noteId, student: req.user._id }).select('title content contentText wordCount').lean()
    if (!note) fail(404, 'Note not found')
    if (Buffer.byteLength(JSON.stringify(note.content || {}), 'utf8') > 600 * 1024) fail(413, 'This note is too large to share in a message. Split it into smaller notes.')
    // Older notes kept plain text in `content`; share those as a simple document.
    const plain = typeof note.content === 'string' ? note.content : null
    const content = plain === null ? note.content : { type: 'doc', content: plain.split(/\n/).map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })) }
    const contentText = (note.contentText || plain || '').slice(0, 200_000)
    sharedNote = { title: note.title || 'Untitled note', content, contentText, wordCount: note.wordCount || contentText.split(/\s+/).filter(Boolean).length }
  }
  const text = sanitizeText(req.body?.messageText) || (sharedNote ? `📝 Shared a note: ${sharedNote.title}` : '')
  if (!text || text.length > 5000) fail(400, 'Message must contain between 1 and 5,000 characters')
  const created = await Message.create({ conversationId: conversation._id, senderId: req.user._id, messageText: text, ...(sharedNote ? { sharedNote } : {}) })
  const message = created.toObject()
  if (message.sharedNote) delete message.sharedNote.content
  conversation.lastMessage = text
  conversation.lastMessageAt = message.createdAt
  await conversation.save()
  const recipientId = conversation.participants.find((participant) => String(participant) !== String(req.user._id))
  await createNotification({ recipientId, senderId: req.user._id, type: 'new_message', title: `Message from ${req.user.fullName}`, message: text.slice(0, 220), relatedEntityType: 'conversation', relatedEntityId: conversation._id, dedupeKey: `message:${message._id}` })
  return res.status(201).json({ success: true, message })
}

async function sharedNoteMessage(req) {
  const conversation = await ownedConversation(req.user, req.params.id)
  if (!mongoose.isValidObjectId(req.params.messageId)) fail(400, 'A valid message ID is required')
  const message = await Message.findOne({ _id: req.params.messageId, conversationId: conversation._id, 'sharedNote.title': { $exists: true } }).lean()
  if (!message) fail(404, 'Shared note not found')
  return message
}

export async function getSharedNote(req, res) {
  const message = await sharedNoteMessage(req)
  return res.json({ success: true, note: message.sharedNote, sharedBy: message.senderId, sharedAt: message.createdAt })
}

/** The student who received a shared note keeps their own copy of it in My notes. */
export async function saveSharedNote(req, res) {
  if (req.user.role !== 'student') fail(403, 'Only students keep notes')
  const message = await sharedNoteMessage(req)
  if (await Note.countDocuments({ student: req.user._id }) >= 5000) fail(409, 'You can keep up to 5000 notes. Delete some notes to add new ones.')
  // Older notes may hold content in another shape: then rebuild it from the note's plain text.
  let cleaned
  try { cleaned = sanitizeNoteContent(message.sharedNote.content || undefined) } catch {
    const paragraphs = String(message.sharedNote.contentText || '').split(/\n/).map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }))
    cleaned = sanitizeNoteContent({ type: 'doc', content: paragraphs.length ? paragraphs : [{ type: 'paragraph' }] })
  }
  const { content, text, wordCount } = cleaned
  const first = await Note.findOne({ student: req.user._id }).sort({ order: 1 }).select('order').lean()
  const note = await Note.create({ student: req.user._id, title: (message.sharedNote.title || 'Shared note').slice(0, 200), content, contentText: text, wordCount, tags: ['shared'], order: first ? first.order - 1 : 0 })
  return res.status(201).json({ success: true, noteId: note._id })
}

export async function markConversationRead(req, res) {
  const conversation = await ownedConversation(req.user, req.params.id)
  const result = await Message.updateMany({ conversationId: conversation._id, senderId: { $ne: req.user._id }, isRead: false }, { $set: { isRead: true, readAt: new Date() } })
  return res.json({ success: true, updatedCount: result.modifiedCount })
}
