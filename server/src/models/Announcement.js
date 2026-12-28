import mongoose from 'mongoose'
import User from './User.js'

const announcementSchema = new mongoose.Schema({
  title: { type: String, trim: true, required: true, maxlength: 160 },
  message: { type: String, trim: true, required: true, maxlength: 5000 },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  isActive: { type: Boolean, default: true, index: true },
  // Email delivery chosen explicitly by the administrator; 'none' sends no email.
  emailAudience: { type: String, enum: ['none', 'all_students', 'faculty', 'department', 'class'], default: 'none' },
  emailTarget: { type: mongoose.Schema.Types.ObjectId, default: null },
  emailQueuedCount: { type: Number, default: 0, min: 0 },
  // Empty: everyone (administration). A teacher posts to the classes they choose.
  classes: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }], default: [] },
  allowComments: { type: Boolean, default: true },
  commentsCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true, versionKey: false })

announcementSchema.index({ isActive: 1, createdAt: -1 })
announcementSchema.index({ classes: 1, isActive: 1, createdAt: -1 })
announcementSchema.pre('validate', async function validateAuthor() {
  if (!this.author) return
  const author = await User.findById(this.author).select('role assignedClasses').lean()
  if (author?.role === 'admin') return
  if (author?.role !== 'teacher') return this.invalidate('author', 'Announcement author must be an administrator or teacher')
  const assigned = new Set((author.assignedClasses || []).map(String))
  if (!this.classes?.length || this.classes.some((id) => !assigned.has(String(id)))) this.invalidate('classes', 'Teachers can only post announcements to their own classes')
})

export default mongoose.models.Announcement || mongoose.model('Announcement', announcementSchema)
