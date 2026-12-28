import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import asyncHandler from '../middleware/asyncHandler.js'
import { requireAuth, requireRole } from '../middleware/auth.middleware.js'
import { auditMutations } from '../middleware/requestSecurity.middleware.js'
import { createAnnouncement, createAnnouncementComment, deleteAnnouncement, deleteAnnouncementComment, listAnnouncementComments, listAnnouncements } from '../controllers/announcements.controller.js'

const commentLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `announcement-comment:${req.user._id}`,
  skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many comments in a short time. Please wait a moment.' },
})

const router = Router()
router.use(requireAuth, requireRole('admin', 'teacher', 'student'))
router.get('/', asyncHandler(listAnnouncements))
router.post('/', requireRole('admin', 'teacher'), auditMutations, asyncHandler(createAnnouncement))
router.delete('/:id', requireRole('admin', 'teacher'), auditMutations, asyncHandler(deleteAnnouncement))
router.get('/:id/comments', asyncHandler(listAnnouncementComments))
router.post('/:id/comments', commentLimiter, asyncHandler(createAnnouncementComment))
router.delete('/:id/comments/:commentId', asyncHandler(deleteAnnouncementComment))
export default router
