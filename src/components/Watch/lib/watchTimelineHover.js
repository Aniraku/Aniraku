// Intro and outro markers share a single yellow hue so the timeline stays
// easy to scan: a single consistent color signals "this is a skip segment"
// regardless of which side of the episode it sits on. Yellow was chosen for
// high contrast against ArtPlayer's dark progress track and the Nothing-style
// red played line. The alpha (~0.55) keeps the marker visible without
// overpowering the buffered-range indicator layered behind it.
export const TIMELINE_MARKER_DEFINITIONS = Object.freeze({
  intro: Object.freeze({ label: 'Intro', color: 'rgba(234, 179, 8, 0.55)' }),
  // Main episode is the derived middle span (no skip window of its own) — a
  // quiet slate band so it reads as "the show" between the two yellow skip
  // targets rather than as a third skip zone.
  main: Object.freeze({ label: 'Main episode', color: 'rgba(148, 163, 184, 0.22)' }),
  outro: Object.freeze({ label: 'Outro', color: 'rgba(234, 179, 8, 0.55)' }),
})

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function formatTimelineTime(seconds) {
  const safeSeconds = Math.max(0, Math.floor(finite(seconds)))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const remainder = safeSeconds % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
  }
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function getTimelineMarkers(segments = {}, duration = 0) {
  const total = finite(duration)
  if (total <= 0) return []

  const normalize = (window) => {
    if (!window) return null
    const start = Math.max(0, finite(window.start, -1))
    const end = Math.min(total, finite(window.end, -1))
    if (start < 0 || end <= start) return null
    return { start, end }
  }
  const intro = normalize(segments?.intro)
  const outro = normalize(segments?.outro)
  // Chapters are DERIVED from the skip windows, never fetched: no intro →
  // Main starts at 0; no outro → Main runs to the duration; neither intro
  // nor outro → NO markers at all (a lone full-width "Main episode" band
  // would be noise).
  if (!intro && !outro) return []

  const spans = []
  if (intro) spans.push(['intro', intro.start, intro.end])
  const mainStart = intro ? intro.end : 0
  const mainEnd = outro ? outro.start : total
  if (mainEnd > mainStart) spans.push(['main', mainStart, mainEnd])
  if (outro) spans.push(['outro', outro.start, outro.end])

  return spans.map(([type, start, end]) => ({
    type,
    label: TIMELINE_MARKER_DEFINITIONS[type].label,
    start,
    end,
    leftPercent: (start / total) * 100,
    widthPercent: ((end - start) / total) * 100,
  }))
}

export function getTimelineHoverState({ ratio = 0, duration = 0, segments = {} } = {}) {
  const total = finite(duration)
  if (total <= 0) return null
  const normalizedRatio = Math.min(1, Math.max(0, finite(ratio)))
  const time = normalizedRatio * total
  const marker = getTimelineMarkers(segments, total).find(
    (item) => time >= item.start && time <= item.end
  )
  return { ratio: normalizedRatio, time, marker: marker || null }
}

function createMarkerElement(marker) {
  const element = document.createElement('span')
  element.className = `watch-timeline-marker watch-timeline-marker-${marker.type}`
  element.setAttribute('aria-hidden', 'true')
  element.style.position = 'absolute'
  element.style.top = '0'
  element.style.bottom = '0'
  element.style.pointerEvents = 'none'
  element.style.background = TIMELINE_MARKER_DEFINITIONS[marker.type].color
  element.style.left = `${marker.leftPercent}%`
  element.style.width = `${marker.widthPercent}%`
  return element
}

function updateLabel(label, state) {
  label.replaceChildren()

  const timestamp = document.createElement('strong')
  timestamp.className = 'watch-timeline-tooltip-time'
  timestamp.textContent = formatTimelineTime(state.time)
  label.append(timestamp)

  if (state.marker) {
    const range = document.createElement('span')
    range.className = 'watch-timeline-tooltip-range'
    range.textContent = `${state.marker.label} · ${formatTimelineTime(state.marker.start)}–${formatTimelineTime(state.marker.end)}`
    label.append(range)
  }
}

/** Room to keep between the tooltip and the edges of whatever it floats in. */
const EDGE_PADDING = 8
/** Gap between the tooltip's bottom and the top of the track. */
const TRACK_GAP = 8
/** Half the hover frame's width: the tooltip is never narrower than its frame. */
const MIN_HALF_WIDTH = 80

/**
 * Add a passive hover preview to an Artplayer progress track: a single tooltip
 * above the bar carrying the hovered timestamp, the marked range it falls in
 * (intro │ main episode │ outro — see getTimelineMarkers, which derives the
 * middle span from the skip windows) and, when `options.frame` is passed, the
 * caller's hover frame stacked on top of both. Seeking stays with Artplayer.
 *
 * Mounted into `options.mount` (the player root) rather than <body>: the
 * tooltip then escapes the progress bar's overflow clip, survives native
 * fullscreen, and is clamped to the player's edges instead of the window's.
 */
export function createTimelineHoverPreview(
  video,
  progressInner,
  getSegments = () => ({}),
  options = {},
) {
  if (!video || !progressInner || typeof document === 'undefined') {
    return { cleanup: () => {}, refresh: () => {}, reposition: () => {} }
  }

  const { frame = null, pointerTarget = progressInner, mount = document.body } = options
  const inDocument = mount === document.body

  progressInner.classList.add('watch-timeline-track')

  const markers = document.createElement('div')
  markers.className = 'watch-timeline-markers'
  markers.setAttribute('aria-hidden', 'true')

  const tooltip = document.createElement('div')
  tooltip.className = 'watch-timeline-hover-tooltip'
  tooltip.setAttribute('role', 'status')
  tooltip.setAttribute('aria-live', 'polite')
  tooltip.style.position = inDocument ? 'fixed' : 'absolute'
  tooltip.hidden = true

  const label = document.createElement('div')
  label.className = 'watch-timeline-hover-label'
  if (frame) {
    tooltip.classList.add('watch-timeline-hover-tooltip--framed')
    tooltip.append(frame)
  }
  tooltip.append(label)

  progressInner.append(markers)
  mount.append(tooltip)

  const refresh = () => {
    const nextMarkers = getTimelineMarkers(getSegments(), video.duration)
    markers.replaceChildren(...nextMarkers.map(createMarkerElement))
  }

  const hide = () => {
    tooltip.hidden = true
  }

  let lastClientX = null

  /** Centres the tooltip on the pointer, kept inside `mount` and above the track. */
  const place = (clientX) => {
    const track = progressInner.getBoundingClientRect()
    const bounds = inDocument
      ? { left: 0, top: 0, right: window.innerWidth }
      : mount.getBoundingClientRect()
    const halfWidth = Math.max(MIN_HALF_WIDTH, tooltip.offsetWidth / 2)
    const left = Math.min(
      bounds.right - EDGE_PADDING - halfWidth,
      Math.max(bounds.left + EDGE_PADDING + halfWidth, clientX),
    )
    const top = Math.max(
      bounds.top + EDGE_PADDING,
      track.top - TRACK_GAP - tooltip.offsetHeight,
    )
    tooltip.style.left = `${left - bounds.left}px`
    tooltip.style.top = `${top - bounds.top}px`
  }

  /** Re-seats the tooltip after its size changed — the hover frame appearing. */
  const reposition = () => {
    if (tooltip.hidden || lastClientX === null) return
    place(lastClientX)
  }

  const update = (event) => {
    if (event.pointerType === 'touch') return
    const rect = pointerTarget.getBoundingClientRect()
    const duration = finite(video.duration)
    if (!rect.width || duration <= 0) {
      hide()
      return
    }

    const state = getTimelineHoverState({
      ratio: (event.clientX - rect.left) / rect.width,
      duration,
      segments: getSegments(),
    })
    if (!state) {
      hide()
      return
    }

    updateLabel(label, state)
    tooltip.hidden = false
    lastClientX = event.clientX
    place(event.clientX)
  }

  const events = [
    ['pointerenter', update],
    ['pointermove', update],
    ['pointerleave', hide],
    ['loadedmetadata', refresh],
    ['durationchange', refresh],
  ]
  events.forEach(([event, handler]) => {
    if (event.startsWith('pointer')) pointerTarget.addEventListener(event, handler)
    else video.addEventListener(event, handler)
  })
  refresh()

  return {
    refresh,
    reposition,
    cleanup: () => {
      events.forEach(([event, handler]) => {
        if (event.startsWith('pointer')) pointerTarget.removeEventListener(event, handler)
        else video.removeEventListener(event, handler)
      })
      markers.remove()
      tooltip.remove()
      progressInner.classList.remove('watch-timeline-track')
    },
  }
}
