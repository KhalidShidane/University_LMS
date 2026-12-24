import { useCallback, useEffect, useRef, useState } from 'react'
import api from '../services/api.js'

export const fullscreenSupported = () => typeof document !== 'undefined' && Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen)
const isFullscreen = () => Boolean(document.fullscreenElement)

/**
 * Asks for full screen. Must run inside a click (or another user action).
 * Some browsers (embedded views, kiosk or managed browsers) refuse it or never answer: after
 * 1.5 seconds without full screen this gives up and returns false.
 */
export async function enterFullscreen() {
  if (!fullscreenSupported() || isFullscreen()) return true
  try {
    const request = document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => true, () => false)
    const timeout = new Promise((resolve) => { setTimeout(() => resolve(false), 1500) })
    return (await Promise.race([request, timeout])) || isFullscreen()
  } catch { return false }
}

export function exitFullscreen() {
  if (isFullscreen()) document.exitFullscreen?.().catch(() => {})
}

/** Reports a leave during page unload, when a normal request would be cancelled. */
function sendLeaveOnUnload(attemptId, reason) {
  try {
    fetch(`/api/student/attempts/${attemptId}/leave`, { method: 'POST', keepalive: true, credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) })
  } catch { /* the page is closing */ }
}

/**
 * Watches a locked quiz screen. Any way of leaving it (another tab or app, the window losing
 * focus, leaving full screen, closing or reloading the page) is reported once per departure.
 * The server counts it and submits the attempt after the allowed warnings.
 *
 * Returns { away, needsFullscreen, lastReport, returnToQuiz, release, rearm, reportLeave }.
 * away: the student left and has not come back yet (hide the questions).
 * needsFullscreen: the quiz must be put back in full screen before it continues.
 */
export function useQuizLockdown({ attemptId, enabled, onReport }) {
  const [away, setAway] = useState(false)
  const [needsFullscreen, setNeedsFullscreen] = useState(false)
  const [lastReport, setLastReport] = useState(null)
  const leavingRef = useRef(false)
  const releasedRef = useRef(false)
  const watchingRef = useRef(null)
  // Full screen was refused on this device: the quiz goes on without it (leaving is still detected).
  const fullscreenRefusedRef = useRef(false)
  const onReportRef = useRef(onReport)
  onReportRef.current = onReport

  const reportLeave = useCallback(async (reason) => {
    if (!attemptId) return null
    try {
      const { data } = await api.post(`/student/attempts/${attemptId}/leave`, { reason })
      setLastReport(data)
      onReportRef.current?.(data)
      return data
    } catch (error) {
      // 409: the attempt was already submitted (time ran out, or on another device).
      if (error.response?.status === 409) { const data = { submitted: true, ...error.response.data }; onReportRef.current?.(data); return data }
      return null
    }
  }, [attemptId])

  const leave = useCallback((reason) => {
    if (!enabled || releasedRef.current || leavingRef.current) return
    leavingRef.current = true
    setAway(true)
    reportLeave(reason)
  }, [enabled, reportLeave])

  useEffect(() => {
    releasedRef.current = false
    leavingRef.current = false
    watchingRef.current = attemptId
    setAway(false)
    setLastReport(null)
    if (!enabled || !attemptId) { setNeedsFullscreen(false); return undefined }
    setNeedsFullscreen(fullscreenSupported() && !isFullscreen() && !fullscreenRefusedRef.current)
    const onVisibility = () => { if (document.visibilityState === 'hidden') leave('tab_hidden') }
    const onBlur = () => leave('window_blur')
    const onFullscreen = () => {
      if (isFullscreen()) { if (!leavingRef.current) setNeedsFullscreen(false); return }
      if (fullscreenSupported() && !releasedRef.current) { if (!fullscreenRefusedRef.current) setNeedsFullscreen(true); leave('fullscreen_exit') }
    }
    const onPageHide = () => { if (!releasedRef.current && !leavingRef.current) { leavingRef.current = true; sendLeaveOnUnload(attemptId, 'page_leave') } }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    document.addEventListener('fullscreenchange', onFullscreen)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('fullscreenchange', onFullscreen)
      window.removeEventListener('pagehide', onPageHide)
      // Leaving the quiz screen without Exit or Submit (for example the browser Back button).
      // Checked a moment later: React's development mode unmounts and remounts effects once.
      const intended = releasedRef.current || leavingRef.current
      watchingRef.current = null
      setTimeout(() => { if (!intended && watchingRef.current !== attemptId) sendLeaveOnUnload(attemptId, 'page_leave') }, 0)
    }
  }, [attemptId, enabled, leave])

  /** The student pressed "Return to quiz": back to full screen, then continue. */
  const returnToQuiz = useCallback(async () => {
    const ok = await enterFullscreen()
    if (!ok) fullscreenRefusedRef.current = true
    setNeedsFullscreen(false)
    if (document.visibilityState === 'visible') { leavingRef.current = false; setAway(false) }
    return ok
  }, [])

  /** Stop watching before an intended exit or submit, so it is not counted as leaving. */
  const release = useCallback(() => { releasedRef.current = true }, [])
  /** Watch again, for example when a submit failed and the quiz goes on. */
  const rearm = useCallback(() => { releasedRef.current = false }, [])

  return { away, needsFullscreen, lastReport, returnToQuiz, release, rearm, reportLeave }
}
