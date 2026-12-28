import mongoose from 'mongoose'

// A comment on an announcement. A reply points at the top-level comment it answers (one level deep).
const announcementCommentSchema = new mongoose.Schema({
  announcement: { type: mongoose.Schema.Types.ObjectId, ref: 'Announcement', required: true, index: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  parent: { type: mongoose.Schema.Types.ObjectId, ref: 'AnnouncementComment', default: null },
  text: { type: String, trim: true, required: true, minlength: 1, maxlength: 2000 },
}, { timestamps: true, versionKey: false })

announcementCommentSchema.index({ announcement: 1, createdAt: 1 })

export default mongoose.models.AnnouncementComment || mongoose.model('AnnouncementComment', announcementCommentSchema)
