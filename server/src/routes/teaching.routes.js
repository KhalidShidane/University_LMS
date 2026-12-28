import { Router } from 'express'
import { exportClassGradebook, listGradebookItems } from '../controllers/gradebook.controller.js'
import multer from 'multer'
import asyncHandler from '../middleware/asyncHandler.js'
import { requireAuth, requireRole } from '../middleware/auth.middleware.js'
import { getTeachingClasses, getTeacherDashboard, getTeacherMetrics, getTeachingClassStudents } from '../controllers/academic.controller.js'
import { teacherAnalyticsClass, teacherAnalyticsOverview, teacherAnalyticsStudent } from '../controllers/analytics.controller.js'
import { listTeacherSubmissions } from '../controllers/learning.controller.js'
import { createLesson, listTeacherLessons, updateLesson } from '../controllers/lessons.controller.js'
import { getCourseCover, listTeacherCourses } from '../controllers/courses.controller.js'
import {
  addAssignmentAttachments, createTeacherAssignment, downloadAssignmentSubmission,
  getTeacherAssignment, getTeacherSubmission, gradeTeacherSubmission,
  listTeacherAssignmentSubmissions, listTeacherAssignments, postAssignmentToClasses,
  updateTeacherAssignment, updateTeacherAssignmentStatus,
} from '../controllers/assignments.controller.js'
import { maxAssignmentAttachments, maxAttachmentBytes } from '../services/assignmentFiles.service.js'
import { auditMutations } from '../middleware/requestSecurity.middleware.js'
import {
  createTeacherQuiz, downloadQuizTemplate, getTeacherQuiz, gradeTeacherQuizAnswer, importQuizTemplate, listTeacherQuizAttempts,
  listTeacherQuizzesV2, postQuizToClasses, reopenTeacherQuizAttempt, updateTeacherQuiz, updateTeacherQuizOpen, setQuizExtensions, updateTeacherQuizStatus, updateQuizResults,
} from '../controllers/quizzes.controller.js'

const router = Router()
const quizTemplateUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } })
const attachmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxAttachmentBytes, files: maxAssignmentAttachments } })
router.use(requireAuth, requireRole('teacher'), auditMutations)
router.get('/overview', asyncHandler(getTeacherMetrics))
router.get('/analytics/overview', asyncHandler(teacherAnalyticsOverview))
router.get('/analytics/classes/:classId', asyncHandler(teacherAnalyticsClass))
router.get('/analytics/students/:studentId', asyncHandler(teacherAnalyticsStudent))
router.get('/dashboard', asyncHandler(getTeacherDashboard))
router.get('/classes', asyncHandler(getTeachingClasses))
router.get('/gradebook/:classId/items', asyncHandler(listGradebookItems))
router.get('/gradebook/:classId/export', asyncHandler(exportClassGradebook))
router.get('/courses', asyncHandler(listTeacherCourses))
router.get('/courses/:id/cover', asyncHandler(getCourseCover))
router.get('/classes/:id/students', asyncHandler(getTeachingClassStudents))
router.get('/lessons', asyncHandler(listTeacherLessons))
router.post('/lessons', asyncHandler(createLesson))
router.patch('/lessons/:id', asyncHandler(updateLesson))
router.get('/assignments', asyncHandler(listTeacherAssignments))
router.post('/assignments', asyncHandler(createTeacherAssignment))
router.get('/assignments/:id', asyncHandler(getTeacherAssignment))
router.put('/assignments/:id', asyncHandler(updateTeacherAssignment))
router.patch('/assignments/:id', asyncHandler(updateTeacherAssignment))
router.patch('/assignments/:id/status', asyncHandler(updateTeacherAssignmentStatus))
router.post('/assignments/:id/classes', asyncHandler(postAssignmentToClasses))
router.get('/assignments/:id/submissions', asyncHandler(listTeacherAssignmentSubmissions))
router.post('/assignments/:id/attachments', attachmentUpload.array('files', maxAssignmentAttachments), asyncHandler(addAssignmentAttachments))
router.get('/submissions', asyncHandler(listTeacherSubmissions))
router.get('/submissions/:id', asyncHandler(getTeacherSubmission))
router.get('/submissions/:id/file', asyncHandler(downloadAssignmentSubmission))
router.get('/submissions/:submissionId/download', asyncHandler(downloadAssignmentSubmission))
router.patch('/submissions/:id/grade', asyncHandler(gradeTeacherSubmission))
router.patch('/submissions/:submissionId/grade', asyncHandler(gradeTeacherSubmission))
router.get('/quizzes/templates/:type', asyncHandler(downloadQuizTemplate))
router.post('/quizzes/import/:type', quizTemplateUpload.single('file'), asyncHandler(importQuizTemplate))
router.get('/quizzes', asyncHandler(listTeacherQuizzesV2))
router.post('/quizzes', asyncHandler(createTeacherQuiz))
router.get('/quizzes/:id', asyncHandler(getTeacherQuiz))
router.put('/quizzes/:id', asyncHandler(updateTeacherQuiz))
router.patch('/quizzes/:id', asyncHandler(updateTeacherQuiz))
router.patch('/quizzes/:id/status', asyncHandler(updateTeacherQuizStatus))
router.patch('/quizzes/:id/open', asyncHandler(updateTeacherQuizOpen))
router.post('/quizzes/:id/extensions', asyncHandler(setQuizExtensions))
router.post('/quizzes/:id/classes', asyncHandler(postQuizToClasses))
router.get('/quizzes/:id/attempts', asyncHandler(listTeacherQuizAttempts))
router.patch('/attempts/:attemptId/grade', asyncHandler(gradeTeacherQuizAnswer))
router.post('/attempts/:attemptId/reopen', asyncHandler(reopenTeacherQuizAttempt))
router.patch('/quizzes/:id/results', asyncHandler(updateQuizResults))
export default router
