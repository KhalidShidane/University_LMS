import { useEffect } from 'react'

const MIN_MOVE = 8 // ignore finger jitter

/**
 * Marks a header with data-hidden="true" while the page scrolls down and removes it when the page
 * scrolls up. CSS decides on which screens that hides it. The attribute is set directly, so
 * scrolling never re-renders the page. `resetKey` (the route) always brings the header back.
 */
export default function useHideOnScroll(ref, resetKey) {
  useEffect(() => {
    const header = ref.current
    if (!header) return undefined
    let lastY = Math.max(0, window.scrollY)
    let frame = 0
    const setHidden = (hidden) => { header.dataset.hidden = String(hidden) }
    const update = () => {
      frame = 0
      // Clamp the rubber-band bounce of iOS at both ends, or it reads as a change of direction.
      const bottom = document.documentElement.scrollHeight - window.innerHeight
      const y = Math.min(Math.max(0, window.scrollY), Math.max(0, bottom))
      if (y <= header.offsetHeight) { setHidden(false); lastY = y; return }
      if (Math.abs(y - lastY) < MIN_MOVE) return
      setHidden(y > lastY && !header.querySelector('[aria-expanded="true"]'))
      lastY = y
    }
    const onScroll = () => { frame ||= requestAnimationFrame(update) }
    setHidden(false)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame) }
  }, [ref, resetKey])
}
