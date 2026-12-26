// Live speed from the rider's own position fixes. Nothing here moves or guesses:
// with no new fix the badge says so instead of repeating an old number.
;(() => {
  const STALE = 10000 // ms without a fix before the reading stops being live
  const GAP = 15 // s between fixes after which the old track is forgotten
  const TOP = 83 // m/s (300 km/h): anything faster is a jump, not travel
  const ACCEL = 9 // m/s² a road vehicle can plausibly manage
  const STILL = 0.6 // m/s reported by the device that still means "standing"

  let last = null // newest fix
  let anchor = null // where the current measurement started
  let speed = null // m/s, or null while unknown
  let timer = 0

  const rad = Math.PI / 180
  const metres = (a, b) => {
    const x = Math.sin(((a[0] - b[0]) * rad) / 2)
    const y = Math.sin(((a[1] - b[1]) * rad) / 2)
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * y * y)))
  }

  // Follow the reading closely when it changes a lot, gently when it only wobbles.
  const smooth = (raw, weight) =>
    speed === null || raw === 0 ? raw : speed + (raw - speed) * (Math.abs(raw - speed) > 4 ? 0.85 : weight)

  function measure(fix, gap) {
    const { pt, time, acc } = fix
    if (gap > GAP) {
      anchor = null
      speed = null
    }
    // 1. The receiver's own (Doppler) speed, when the device provides one.
    if (Number.isFinite(fix.speed) && fix.speed >= 0) {
      anchor = fix
      if (fix.speed <= TOP) speed = smooth(fix.speed < STILL ? 0 : fix.speed, 0.7)
      return
    }
    // 2. Otherwise distance over time, but only beyond what the accuracy allows.
    if (!(acc <= 50)) {
      speed = null
      anchor = null
      return
    }
    if (!anchor) {
      anchor = fix
      return
    }
    const seconds = (time - anchor.time) / 1000
    if (seconds < 1) return
    const moved = metres(anchor.pt, pt)
    const noise = Math.max(4, Math.max(acc, anchor.acc) * 0.6)
    if (moved > noise) {
      const raw = moved / seconds
      const jump = raw > TOP || (speed !== null && raw - speed > ACCEL * seconds + 3)
      speed = jump ? null : smooth(raw, 0.6)
      anchor = fix
    } else if (seconds >= Math.max(5, noise / 0.8)) {
      speed = 0
      anchor = fix
    } else if (speed !== null) {
      // Not far enough to measure, but far enough to know it has slowed down.
      speed = Math.min(speed, (moved + noise) / seconds)
    }
  }

  function read(now = Date.now()) {
    if (!last) return { state: 'unknown', kmh: null }
    if (now - last.time > STALE) return { state: 'stale', kmh: null }
    if (speed === null) return { state: 'unknown', kmh: null }
    const kmh = Math.round(speed * 3.6)
    return { state: 'live', kmh: kmh < 2 ? 0 : kmh }
  }

  const labels = { live: 'Current speed', stale: 'No recent GPS reading', unknown: 'Speed not available yet' }
  function paint() {
    const { state, kmh } = read()
    const label = window.mappieI18n?.t(labels[state]) || labels[state]
    for (const badge of document.querySelectorAll('.mapspeed')) set(badge, state, kmh, label)
  }
  function set(badge, state, kmh, label) {
    const value = kmh === null ? '—' : String(kmh)
    const number = badge.querySelector('b')
    if (number.textContent !== value) number.textContent = value
    badge.dataset.state = state
    badge.title = label
    badge.setAttribute('aria-label', label + (kmh === null ? '' : ': ' + kmh + ' km/h'))
  }

  window.mappieSpeed = {
    feed(fix) {
      // The same fix is replayed when the rider recentres; only newer ones count.
      if (!(fix?.time > (last?.time || 0))) return
      const gap = last ? (fix.time - last.time) / 1000 : 0
      last = fix
      measure(fix, gap)
      timer ||= setInterval(paint, 1000)
      paint()
    },
    reset() {
      clearInterval(timer)
      timer = 0
      last = anchor = speed = null
      paint()
    },
    read,
    // "42 km/h" while live, otherwise empty.
    text() {
      const { kmh } = read()
      return kmh === null ? '' : kmh + ' km/h'
    },
    badge() {
      const el = document.createElement('div')
      el.className = 'mapspeed'
      el.setAttribute('role', 'img')
      el.setAttribute('data-no-i18n', '')
      el.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 15 4-4"/></svg>' +
        '<b></b><small>km/h</small>'
      const { state, kmh } = read()
      set(el, state, kmh, labels[state])
      return el
    },
  }
})()
