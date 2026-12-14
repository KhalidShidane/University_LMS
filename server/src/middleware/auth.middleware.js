import jwt from 'jsonwebtoken'
import User from '../models/User.js'

function jwtSecret() {
  const secret = process.env.JWT_SECRET
  if (!secret || secret.length < 32 || secret.startsWith('replace_with_')) {
    const error = new Error('Authentication is not configured')
    error.status = 503
    throw error
  }
  return secret
}

export function sessionCookieOptions() {
  const configuredExpiration = process.env.JWT_EXPIRES_IN || '12h'
  const durationSeconds = typeof configuredExpiration === 'number'
    ? configuredExpiration
    : (() => {
      const match = String(configuredExpiration).match(/^(\d+)(s|m|h|d)$/)
      if (!match) return 12 * 60 * 60
      const units = { s: 1, m: 60, h: 60 * 60, d: 24 * 60 * 60 }
      return Number(match[1]) * units[match[2]]
    })()
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: durationSeconds * 1000,
  }
}

/**
 * persistent: true keeps the cookie after the browser closes ("Keep me signed in");
 * false makes it a browser-session cookie. The token itself always expires after JWT_EXPIRES_IN.
 */
export function createSessionCookie(res, user, { persistent = true } = {}) {
  const token = jwt.sign({ sub: String(user._id), ver: Number(user.sessionVersion) || 0, rem: persistent ? 1 : 0 }, jwtSecret(), { expiresIn: process.env.JWT_EXPIRES_IN || '12h', issuer: 'university-lms' })
  const options = sessionCookieOptions()
  if (!persistent) delete options.maxAge
  res.cookie('lms_session', token, options)
}

/** User id from a valid session cookie (signature checked, no database call), or null. */
export function sessionSubject(req) {
  const token = req.cookies?.lms_session
  if (!token) return null
  try {
    return String(jwt.verify(token, jwtSecret(), { issuer: 'university-lms' }).sub || '') || null
  } catch {
    return null
  }
}

export function clearSessionCookie(res) {
  const { httpOnly, secure, sameSite, path } = sessionCookieOptions()
  res.clearCookie('lms_session', { httpOnly, secure, sameSite, path })
}

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.lms_session
    if (!token) return res.status(401).json({ success: false, message: 'Authentication required' })

    const payload = jwt.verify(token, jwtSecret(), { issuer: 'university-lms' })
    const user = await User.findById(payload.sub).select('+sessionVersion').exec()
    if (!user || !user.isActive) {
      clearSessionCookie(res)
      return res.status(401).json({ success: false, message: 'Your session is no longer active' })
    }
    if (user.role === 'student' && user.emailVerified === false) {
      clearSessionCookie(res)
      return res.status(403).json({ success: false, code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email address before signing in.' })
    }
    if ((Number(payload.ver) || 0) !== (Number(user.sessionVersion) || 0)) {
      clearSessionCookie(res)
      return res.status(401).json({ success: false, message: 'Your session has been signed out' })
    }

    req.user = user
    req.sessionPersistent = payload.rem !== 0
    return next()
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      clearSessionCookie(res)
      return res.status(401).json({ success: false, message: 'Your session has expired' })
    }
    return next(error)
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this resource' })
    }
    return next()
  }
}
