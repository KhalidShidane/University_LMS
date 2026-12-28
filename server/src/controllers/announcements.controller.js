import Announcement from '../models/Announcement.js'
import AnnouncementComment from '../models/AnnouncementComment.js'
import Class from '../models/Class.js'
import User from '../models/User.js'
import mongoose from 'mongoose'
import { ANNOUNCEMENT_AUDIENCES, announcementAudienceFilter, emailAnnouncement, queueEmailTask } from '../services/emailNotifications.service.js'
import { createNotification, notifyUsers } from '../services/notifications.service.js'

const badRequest = (message) => Object.assign(new Error(message), { status: 400 })
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const cleanText = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
const authorFields = 'fullName role profileImage studentId'
// Posted to everyone (no classes), as administration announcements are.
const forEveryone = { 'classes.0': { $exists: false } }

/** Announcements this user may read: everyone's, and those posted to their class(es). */
function visibleFilter(user) {
  if (user.role === 'admin') return { isActive: true }
  if (user.role === 'teacher') return { isActive: true, $or: [forEveryone, { author: user._id }, { classes: { $in: user.assignedClasses || [] } }] }
  return { isActive: true, $or: [forEveryone, ...(user.class ? [{ classes: user.class }] : [])] }
}
const canManage = (user, announcement) => user.role === 'admin' || String(announcement.author?._id || announcement.author) === String(user._id)

async function visibleAnnouncement(user, id) {
  if (!mongoose.isValidObjectId(id)) fail(400, 'A valid announcement ID is required')
  const announcement = await Announcement.findOne({ _id: id, ...visibleFilter(user) }).exec()
  if (!announcement) fail(404, 'Announcement not found')
  return announcement
}

export async function listAnnouncements(req, res) {
  const announcements = await Announcement.find(visibleFilter(req.user))
    .sort({ createdAt: -1 })
    .limit(200)
    .populate('author', 'fullName role profileImage')
    .populate('classes', 'name classCode')
    .lean()
  return res.json({ success: true, announcements: announcements.map((item) => ({ ...item, canManage: canManage(req.user, item) })) })
}

export async function createAnnouncement(req, res) {
  const { title, message } = req.body || {}
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) throw badRequest('Enter an announcement title (up to 160 characters)')
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 5000) throw badRequest('Enter announcement details (up to 5000 characters)')
  const allowComments = req.body?.allowComments !== false
  if (req.user.role === 'teacher') {
    const classIds = [...new Set((Array.isArray(req.body?.classIds) ? req.body.classIds : []).map(String))]
    if (!classIds.length) throw badRequest('Choose at least one class')
    const assigned = new Set((req.user.assignedClasses || []).map(String))
    if (!classIds.every((id) => mongoose.isValidObjectId(id) && assigned.has(id))) fail(403, 'You can only post to your own classes')
    const activeClasses = await Class.countDocuments({ _id: { $in: classIds }, isActive: true })
    if (activeClasses !== classIds.length) throw badRequest('Choose active classes')
    const announcement = await Announcement.create({ title: title.trim(), message: message.trim(), author: req.user._id, classes: classIds, allowComments })
    await announcement.populate([{ path: 'author', select: 'fullName role profileImage' }, { path: 'classes', select: 'name classCode' }])
    const students = await User.find({ role: 'student', class: { $in: classIds }, isActive: true }).select('_id').lean()
    await notifyUsers(students.map((student) => student._id), { type: 'system_announcement', title: `Announcement from ${req.user.fullName}`, message: announcement.title, senderId: req.user._id, relatedEntityType: 'announcement', relatedEntityId: announcement._id }, `announcement:${announcement._id}`)
    return res.status(201).json({ success: true, announcement: { ...announcement.toObject(), canManage: true } })
  }
  const emailAudience = req.body?.emailAudience || 'none'
  if (!ANNOUNCEMENT_AUDIENCES.includes(emailAudience)) throw badRequest('Choose a valid email audience')
  const needsTarget = ['faculty', 'department', 'class'].includes(emailAudience)
  const emailTarget = needsTarget ? req.body?.emailTarget : null
  if (needsTarget && (!mongoose.isValidObjectId(emailTarget) || !(await announcementAudienceFilter(emailAudience, emailTarget)))) throw badRequest(`Choose an active ${emailAudience} for the email audience`)
  const announcement = await Announcement.create({ title: title.trim(), message: message.trim(), author: req.user._id, emailAudience, emailTarget, allowComments })
  await announcement.populate('author', 'fullName role profileImage')
  if (emailAudience !== 'none') queueEmailTask('announcement', () => emailAnnouncement(announcement._id))
  return res.status(201).json({ success: true, announcement: { ...announcement.toObject(), canManage: true } })
}

export async function deleteAnnouncement(req, res) {
  const announcement = await visibleAnnouncement(req.user, req.params.id)
  if (!canManage(req.user, announcement)) fail(403, 'Only the author can remove this announcement')
  announcement.isActive = false
  await announcement.save()
  return res.json({ success: true })
}

export async function listAnnouncementComments(req, res) {
  const announcement = await visibleAnnouncement(req.user, req.params.id)
  const comments = await AnnouncementComment.find({ announcement: announcement._id }).sort({ createdAt: 1 }).limit(1000).populate('author', authorFields).lean()
  const manager = canManage(req.user, announcement)
  return res.json({ success: true, comments: comments.map((comment) => ({ ...comment, canDelete: manager || String(comment.author?._id) === String(req.user._id) })) })
}

export async function createAnnouncementComment(req, res) {
  const announcement = await visibleAnnouncement(req.user, req.params.id)
  if (!announcement.allowComments) fail(403, 'Comments are turned off for this announcement')
  const text = cleanText(req.body?.text)
  if (!text || text.length > 2000) throw badRequest('Write a comment of up to 2,000 characters')
  let parent = null
  if (req.body?.parentId) {
    if (!mongoose.isValidObjectId(req.body.parentId)) throw badRequest('Choose a valid comment to reply to')
    parent = await AnnouncementComment.findOne({ _id: req.body.parentId, announcement: announcement._id }).lean()
    if (!parent) throw badRequest('That comment no longer exists')
  }
  const topLevel = parent ? (parent.parent || parent._id) : null
  const comment = await AnnouncementComment.create({ announcement: announcement._id, author: req.user._id, parent: topLevel, text })
  await Announcement.updateOne({ _id: announcement._id }, { $inc: { commentsCount: 1 } })
  await comment.populate('author', authorFields)
  const notify = new Set()
  if (String(announcement.author) !== String(req.user._id)) notify.add(String(announcement.author))
  if (parent && String(parent.author) !== String(req.user._id)) notify.add(String(parent.author))
  await Promise.all([...notify].map((recipientId) => createNotification({
    recipientId, senderId: req.user._id, type: 'announcement_comment',
    title: recipientId === String(parent?.author) ? `${req.user.fullName} replied to your comment` : `${req.user.fullName} commented on “${announcement.title}”`,
    message: text.slice(0, 220), relatedEntityType: 'announcement', relatedEntityId: announcement._id, dedupeKey: `announcement-comment:${comment._id}:${recipientId}`,
  })))
  return res.status(201).json({ success: true, comment: { ...comment.toObject(), canDelete: true } })
}

export async function deleteAnnouncementComment(req, res) {
  const announcement = await visibleAnnouncement(req.user, req.params.id)
  if (!mongoose.isValidObjectId(req.params.commentId)) throw badRequest('A valid comment ID is required')
  const comment = await AnnouncementComment.findOne({ _id: req.params.commentId, announcement: announcement._id }).lean()
  if (!comment) fail(404, 'Comment not found')
  if (!canManage(req.user, announcement) && String(comment.author) !== String(req.user._id)) fail(403, 'You can only remove your own comments')
  const result = await AnnouncementComment.deleteMany({ announcement: announcement._id, $or: [{ _id: comment._id }, { parent: comment._id }] })
  await Announcement.updateOne({ _id: announcement._id }, { $inc: { commentsCount: -(result.deletedCount || 0) } })
  return res.json({ success: true, removed: result.deletedCount || 0 })
}
