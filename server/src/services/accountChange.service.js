// Self-service account changes for signed-in users: password (needs the current password) and
// email address (needs the current password, then a confirmation link sent to the new address).
import { createHash, randomBytes } from 'node:crypto'
import User from '../models/User.js'
import { publicAppUrl, sendEmail } from './email/email.service.js'
import { emailChangeConfirmTemplate, emailChangedNoticeTemplate, passwordChangedTemplate } from './email/templates/accountSecurity.templates.js'
import { hashPassword, isPasswordLengthValid, verifyPassword } from './password.service.js'
import { loadSystemSettings } from './systemSettings.service.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex')
const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback)
export const emailChangeTtlMinutes = () => Math.min(positive(process.env.EMAIL_CHANGE_TTL_MINUTES, 60), 24 * 60)

async function timezone() {
  try { return (await loadSystemSettings())?.general?.timezone || 'UTC' } catch { return 'UTC' }
}

/**
 * Returns { ok: true, user } with the updated user (new sessionVersion), or { ok: false, status, message }.
 * Every other session is signed out; the caller re-issues the cookie for the current one.
 */
export async function changePassword(userId, currentPassword, newPassword, now = new Date()) {
  if (typeof currentPassword !== 'string' || !currentPassword) return { ok: false, status: 400, message: 'Enter your current password' }
  if (!isPasswordLengthValid(newPassword)) return { ok: false, status: 400, message: 'New password must be 8 or more characters and no more than 72 bytes' }
  if (newPassword === currentPassword) return { ok: false, status: 400, message: 'Choose a new password that is different from your current one' }
  const user = await User.findById(userId).select('+passwordHash +sessionVersion fullName email isActive').exec()
  if (!user || !user.isActive) return { ok: false, status: 401, message: 'Your session is no longer active' }
  if (!(await verifyPassword(currentPassword, user.passwordHash))) return { ok: false, status: 400, code: 'WRONG_PASSWORD', message: 'Your current password is incorrect' }
  const updated = await User.findOneAndUpdate(
    { _id: user._id, passwordHash: user.passwordHash },
    { $set: { passwordHash: await hashPassword(newPassword) }, $unset: { passwordResetTokenHash: 1, passwordReset: 1, loginLock: 1 }, $inc: { sessionVersion: 1 } },
    { new: true },
  ).select('+sessionVersion').exec()
  if (!updated) return { ok: false, status: 409, message: 'Your password was changed somewhere else. Sign in again and retry.' }
  const notice = passwordChangedTemplate({ fullName: user.fullName, changedAt: now, timezone: await timezone(), loginUrl: publicAppUrl('/login'), forgotUrl: publicAppUrl('/forgot-password') })
  sendEmail({ type: 'password_changed', to: { email: user.email, name: user.fullName, userId: user._id }, customId: `changed-${user._id}-${now.getTime()}`, ...notice }).catch(() => {})
  return { ok: true, user: updated }
}

/** Sends a confirmation link to the new address. Returns { ok, status?, message }. */
export async function requestEmailChange(userId, currentPassword, newEmailInput, now = new Date()) {
  const newEmail = typeof newEmailInput === 'string' ? newEmailInput.trim().toLowerCase() : ''
  if (!newEmail || newEmail.length > 254 || !EMAIL_PATTERN.test(newEmail)) return { ok: false, status: 400, message: 'Enter a valid email address' }
  if (typeof currentPassword !== 'string' || !currentPassword) return { ok: false, status: 400, message: 'Enter your current password' }
  const user = await User.findById(userId).select('+passwordHash fullName email isActive emailChange').exec()
  if (!user || !user.isActive) return { ok: false, status: 401, message: 'Your session is no longer active' }
  if (!(await verifyPassword(currentPassword, user.passwordHash))) return { ok: false, status: 400, code: 'WRONG_PASSWORD', message: 'Your current password is incorrect' }
  if (newEmail === user.email) return { ok: false, status: 400, message: 'This is already your email address' }
  if (await User.exists({ email: newEmail })) return { ok: false, status: 409, message: 'Another account already uses this email address' }
  const cooldownMs = positive(process.env.EMAIL_CHANGE_COOLDOWN_SECONDS, 60) * 1000
  if (user.emailChange?.requestedAt && now.getTime() - new Date(user.emailChange.requestedAt).getTime() < cooldownMs) {
    return { ok: false, status: 429, message: 'Please wait a minute before requesting another confirmation email' }
  }
  const ttl = emailChangeTtlMinutes()
  const token = randomBytes(32).toString('base64url')
  await User.updateOne({ _id: user._id }, { $set: { emailChangeTokenHash: hashToken(token), emailChange: { newEmail, expiresAt: new Date(now.getTime() + ttl * 60000), requestedAt: now } } })
  const message = emailChangeConfirmTemplate({ fullName: user.fullName, confirmUrl: publicAppUrl(`/confirm-email/${token}`), expiresInMinutes: ttl })
  const result = await sendEmail({ type: 'email_change', to: { email: newEmail, name: user.fullName, userId: user._id }, customId: `email-change-${user._id}-${now.getTime()}`, ...message })
  if (!result.ok) {
    await User.updateOne({ _id: user._id }, { $unset: { emailChangeTokenHash: 1, emailChange: 1 } })
    return { ok: false, status: 503, message: 'The confirmation email could not be sent right now. Please try again later.' }
  }
  return { ok: true, message: `We sent a confirmation link to ${newEmail}. Your email changes after you open it.` }
}

/** Returns 'changed' | 'expired' | 'taken' | 'invalid'. */
export async function confirmEmailChange(token, now = new Date()) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return 'invalid'
  const tokenHash = hashToken(token)
  const user = await User.findOne({ emailChangeTokenHash: tokenHash }).select('fullName email emailChange isActive').lean()
  if (!user || !user.isActive || !user.emailChange?.newEmail) return 'invalid'
  const clear = { $unset: { emailChangeTokenHash: 1, emailChange: 1 } }
  if (!user.emailChange.expiresAt || new Date(user.emailChange.expiresAt) <= now) {
    await User.updateOne({ _id: user._id, emailChangeTokenHash: tokenHash }, clear)
    return 'expired'
  }
  const newEmail = user.emailChange.newEmail
  if (await User.exists({ email: newEmail, _id: { $ne: user._id } })) {
    await User.updateOne({ _id: user._id, emailChangeTokenHash: tokenHash }, clear)
    return 'taken'
  }
  try {
    const updated = await User.updateOne(
      { _id: user._id, emailChangeTokenHash: tokenHash },
      // Opening the link proves the new address, so it counts as verified.
      { $set: { email: newEmail, emailVerified: true, emailVerifiedAt: now }, ...clear },
    )
    if (!updated.modifiedCount) return 'invalid'
  } catch (error) {
    if (error?.code === 11000) { await User.updateOne({ _id: user._id }, clear); return 'taken' }
    throw error
  }
  const notice = emailChangedNoticeTemplate({ fullName: user.fullName, newEmail, changedAt: now, timezone: await timezone(), forgotUrl: publicAppUrl('/forgot-password') })
  sendEmail({ type: 'email_changed', to: { email: user.email, name: user.fullName, userId: user._id }, customId: `email-changed-${user._id}-${now.getTime()}`, ...notice }).catch(() => {})
  return 'changed'
}
