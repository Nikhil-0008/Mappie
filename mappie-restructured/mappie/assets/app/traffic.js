// The live traffic layer: flow tiles, incidents for the area on screen, and the card
// that says what is shown. Everything comes from TomTom through this server's
// /traffic/ routes; nothing is estimated here.
;(() => {
  const REFRESH = 120000
  const SPAN = 0.6 // widest incident box the server accepts, in degrees
  const MAX_PINS = 60

  // TomTom's colours for the "relative0" flow style, as a share of free-flow speed.
  const LEGEND = [
    ['#2eab30', 'Free flow'],
    ['#f1bf40', 'Slow'],
    ['#f18237', 'Heavy'],
    ['#e70704', 'Very slow'],
    ['#c1272d', 'Closed'],
  ]

  const GLYPHS = {
    closed: '<circle cx="12" cy="12" r="8"/><path d="M7.5 12h9"/>',
    crash: '<path d="M12 4 21 19H3Z"/><path d="M12 10v4M12 16.6v.1"/>',
    jam: '<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2M17 16v2"/>',
    works: '<path d="M9.5 5h5L18 19H6zM8 14h8M4 19h16"/>',
    lane: '<path d="M7 4v16M17 4v5l-4 6v5"/>',
    weather: '<path d="M7 16a4 4 0 1 1 .8-7.9A5 5 0 0 1 17 10a3 3 0 0 1 0 6zM9 19l-1 2M14 19l-1 2"/>',
    breakdown: '<path d="M14 6a4 4 0 0 0-5 5l-5 5 3 3 5-5a4 4 0 0 0 5-5l-2.5 2.5-2-.5-.5-2z"/>',
    alert: '<path d="M12 5v9M12 18v.1"/>',
  }
  // TomTom iconCategory -> [name, glyph, colour, priority: lower is shown first]
  const KINDS = {
    1: ['Accident', 'crash', '#d92d20', 1],
    2: ['Fog', 'weather', '#5a6b85', 7],
    3: ['Dangerous conditions', 'alert', '#d92d20', 4],
    4: ['Rain', 'weather', '#2f6fb3', 7],
    5: ['Ice', 'weather', '#2f6fb3', 7],
    6: ['Traffic jam', 'jam', '#e8590c', 2],
    7: ['Lane closed', 'lane', '#b45309', 6],
    8: ['Road closed', 'closed', '#b4121b', 0],
    9: ['Roadworks', 'works', '#b7791f', 8],
    10: ['Strong wind', 'weather', '#5a6b85', 7],
    11: ['Flooding', 'weather', '#1d4ed8', 3],
    14: ['Broken-down vehicle', 'breakdown', '#7c3aed', 5],
  }
  const OTHER = ['Road incident', 'alert', '#b7791f', 9]
  const DELAY = { 1: 'Minor delay', 2: 'Moderate delay', 3: 'Major delay' }

  const reasons = (error) => {
    const code = Number(/HTTP (\d+)/.exec(error?.message || '')?.[1])
    if (code === 429) return 'Traffic limit reached. It will try again shortly.'
    if (code === 503) return 'Traffic is not set up correctly on the server.'
    if (code === 403) return 'This page may not request traffic. Reload Mappie.'
    if (!code && error?.name !== 'AbortError') return 'No connection to the traffic service.'
    if (error?.name === 'AbortError') return 'The traffic service took too long to answer.'
    return 'The traffic service is unavailable right now.'
  }

  window.mappieTraffic = function create({ L, map, three, esc, km, hour, details, off, route }) {
    let on = false
    let tiles = null
    let pins = L.layerGroup()
    let incidents = [] // everything the provider returned for `fetched`
    let fetched = null // [west, south, east, north]
    let flow = 'loading' // loading | ok | blank | error text
    let feed = 'loading' // loading | ok | zoom | error text
    let updated = 0
    let job = 0
    let control = null
    let timer = 0
    let debounce = 0
    let painted = 0 // tiles with traffic drawn on them since the last reload
    let watched3d = null
    let stamp = 0 // changes on every refresh, so old tiles are not served from cache

    for (const [name, z] of [['trafficTiles', 320], ['trafficPins', 590]]) {
      const pane = map.getPane(name) || map.createPane(name)
      pane.style.zIndex = z
      if (name === 'trafficTiles') pane.style.pointerEvents = 'none'
    }

    const card = document.createElement('section')
    card.id = 'trafficCard'
    card.hidden = true
    card.setAttribute('aria-label', 'Live traffic')
    card.innerHTML =
      '<header><button type="button" class="fold" aria-expanded="true"><i class="pulse"></i><b>Live traffic</b><small></small></button>' +
      '<button type="button" class="off" aria-label="Turn off traffic">✕</button></header>' +
      '<div class="body"><ul class="legend">' +
      LEGEND.map(([color, name]) => '<li><i style="background:' + color + '"></i><span>' + name + '</span></li>').join('') +
      '</ul><p class="flowNote" role="status"></p><p class="feedNote" role="status"></p><ul class="routeNote"></ul>' +
      '<button type="button" class="more">Details</button></div>'
    ;(document.querySelector('main') || document.body).append(card)
    const $ = (selector) => card.querySelector(selector)
    const fold = (open) => {
      card.classList.toggle('folded', !open)
      $('.fold').setAttribute('aria-expanded', String(open))
    }
    $('.fold').onclick = () => fold(card.classList.contains('folded'))
    $('.off').onclick = () => off()
    $('.more').onclick = () => details()

    function view() {
      const scene = three()
      if (scene) return scene.view()
      const b = map.getBounds()
      return {
        box: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        zoom: map.getZoom(),
        project: (pt) => map.latLngToContainerPoint(pt),
      }
    }
    // The box to ask for: what is on screen plus a margin, cut to the provider's limit.
    function request(box) {
      const clamp = (low, high) => {
        const mid = (low + high) / 2
        const half = Math.min(SPAN, (high - low) * 1.25) / 2
        return [mid - half, mid + half].map((v) => Number(v.toFixed(4)))
      }
      const [west, east] = clamp(box[0], box[2])
      const [south, north] = clamp(box[1], box[3])
      return [west, south, east, north]
    }
    const covers = (outer, inner) =>
      outer && inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]

    const tileURL = () => new URL('traffic/tiles/{z}/{x}/{y}.png?t=' + stamp, document.baseURI).href
      .replace(/%7B/g, '{').replace(/%7D/g, '}')

    function note() {
      $('header small').textContent = updated ? hour(updated) : ''
      $('.flowNote').textContent =
        flow === 'loading' ? 'Loading traffic…'
        : flow === 'ok' ? 'Uncoloured roads have no live data.'
        : flow === 'blank' ? 'No live flow data for this area.'
        : flow
      const count = incidents.length
      $('.feedNote').textContent =
        feed === 'loading' ? 'Checking incidents…'
        : feed === 'zoom' ? 'Zoom in to see incidents.'
        : feed !== 'ok' ? feed
        : count ? count + ' incidents reported around this view.'
        : 'No incidents reported around this view.'
      const trouble = ![flow, feed].every((s) => ['loading', 'ok', 'blank', 'zoom'].includes(s))
      card.dataset.state = trouble ? 'error' : flow === 'loading' || feed === 'loading' ? 'loading' : 'ok'
      const rows = route()
      $('.routeNote').innerHTML = rows.length
        ? '<li class="head"><span>On your route</span></li>' +
          rows.map((r) => '<li><i style="background:' + esc(r.color) + '"></i><span>' + esc(r.name) + '</span><em>' + esc(r.level) + ' · ' + Math.round(r.speed) + ' km/h</em></li>').join('')
        : ''
    }

    function popup(items) {
      return items
        .slice(0, 4)
        .map((item) => {
          const facts = [
            item.delay ? item.delay + ' min delay' : DELAY[item.magnitude] || '',
            item.length ? km(item.length / 1000) : '',
          ].filter(Boolean)
          return (
            '<div class="trafficFact"><b>' + esc(item.kind[0]) + '</b>' +
            (item.text ? '<p>' + esc(item.text) + '</p>' : '') +
            (item.where ? '<small>' + esc(item.where) + '</small>' : '') +
            (facts.length ? '<small>' + esc(facts.join(' · ')) + '</small>' : '') +
            '</div>'
          )
        })
        .join('') + (items.length > 4 ? '<small>+' + (items.length - 4) + ' more here. Zoom in.</small>' : '')
    }

    // One pin per patch of screen, showing the most serious thing in it.
    function clusters() {
      const { box, project } = view()
      const cells = new Map()
      for (const item of incidents) {
        const [lat, lon] = item.pt
        if (lon < box[0] || lon > box[2] || lat < box[1] || lat > box[3]) continue
        const at = project(item.pt)
        const key = Math.round(at.x / 64) + ':' + Math.round(at.y / 64)
        cells.get(key)?.push(item) || cells.set(key, [item])
      }
      return [...cells.values()]
        .map((items) => items.sort((a, b) => a.kind[3] - b.kind[3] || (b.delay || 0) - (a.delay || 0)))
        .sort((a, b) => a[0].kind[3] - b[0].kind[3])
        .slice(0, MAX_PINS)
    }
    function pinElement(items) {
      const [name, glyph, color] = items[0].kind
      const el = document.createElement('div')
      el.className = 'trafficPin'
      el.style.setProperty('--kind', color)
      el.title = name
      el.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true">' + GLYPHS[glyph] + '</svg>' +
        (items.length > 1 ? '<em data-no-i18n>' + items.length + '</em>' : '')
      return el
    }
    function drawPins() {
      pins.clearLayers()
      const scene = three()
      const marks = []
      if (on && feed === 'ok')
        for (const items of clusters()) {
          const el = pinElement(items)
          if (scene) marks.push({ pt: items[0].pt, el, html: popup(items) })
          else
            L.marker(items[0].pt, {
              pane: 'trafficPins',
              title: items[0].kind[0],
              icon: L.divIcon({ className: 'trafficPinWrap', html: el, iconSize: [28, 28] }),
            })
              .bindPopup(popup(items), { maxWidth: 260 })
              .addTo(pins)
        }
      scene?.traffic(on ? tileURL() : null, marks)
    }

    async function loadIncidents(force, again) {
      const current = view()
      if (current.box[2] - current.box[0] > 2.4) {
        control?.abort()
        job++
        incidents = []
        fetched = null
        feed = 'zoom'
        drawPins()
        return note()
      }
      const box = request(current.box)
      // Zoomed out past the limit the central area is all there is to ask for.
      if (!force && feed === 'ok' && (covers(fetched, current.box) || String(fetched) === String(box))) return drawPins()
      control?.abort()
      control = new AbortController()
      const mine = ++job
      const timeout = setTimeout(() => control.abort(), 25000)
      if (!incidents.length) feed = 'loading'
      note()
      try {
        const res = await fetch('traffic/incidents?bbox=' + box.join(','), { signal: control.signal })
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const data = await res.json()
        if (mine !== job || !on) return
        incidents = (data.incidents || []).map(read).filter(Boolean)
        fetched = box
        feed = 'ok'
        updated = Date.now()
      } catch (error) {
        if (mine !== job || !on) return
        incidents = []
        fetched = null
        feed = reasons(error)
        // One quiet second attempt, unless the server says to stop asking.
        if (!again && !/HTTP (403|429|503)/.test(error.message))
          debounce = setTimeout(() => loadIncidents(true, true), 5000)
      } finally {
        clearTimeout(timeout)
      }
      drawPins()
      note()
    }
    function read(item) {
      const c = item.geometry?.coordinates || []
      const xy = item.geometry?.type === 'Point' ? c : c[Math.floor(c.length / 2)]
      if (!Array.isArray(xy) || xy.length < 2 || !xy.slice(0, 2).every(Number.isFinite)) return null
      const p = item.properties || {}
      return {
        pt: [xy[1], xy[0]],
        kind: KINDS[p.iconCategory] || OTHER,
        text: [...new Set((p.events || []).map((e) => e.description).filter(Boolean))].join(', '),
        where: [p.from, p.to].filter(Boolean).join(' → '),
        delay: p.delay >= 60 ? Math.round(p.delay / 60) : null,
        magnitude: p.magnitudeOfDelay,
        length: p.length > 0 ? p.length : null,
      }
    }

    // A tile with no traffic on it is fully transparent.
    function inked(img) {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 64
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0, 64, 64)
        const data = ctx.getImageData(0, 0, 64, 64).data
        for (let i = 3; i < data.length; i += 4) if (data[i]) return true
        return false
      } catch {
        return true
      }
    }
    // A refresh loads a second layer and drops the old one once it has arrived, so the
    // overlay never blinks. (Leaflet's redraw asks for fractional zooms, so no setUrl.)
    function addTiles() {
      const previous = tiles
      let failed = 0
      let probed = false
      tiles = L.tileLayer(tileURL(), {
        pane: 'trafficTiles',
        minZoom: 6,
        maxZoom: 19,
        maxNativeZoom: 18,
        updateWhenIdle: true,
      })
      tiles.on('loading', () => {
        painted = failed = 0
      })
      tiles.on('tileload', (e) => inked(e.tile) && painted++)
      tiles.on('tileerror', async (e) => {
        failed++
        if (probed) return
        probed = true
        let reason
        try {
          const res = await fetch(e.tile.src, { cache: 'no-store' })
          if (!res.ok) reason = reasons(new Error('HTTP ' + res.status))
        } catch (error) {
          reason = reasons(error)
        }
        if (on && reason && !painted) {
          flow = reason
          note()
        }
      })
      tiles.on('load', () => {
        previous?.remove()
        if (painted) flow = 'ok'
        else if (!failed) flow = 'blank'
        else if (flow === 'loading') flow = reasons(new Error('HTTP 502'))
        updated = Date.now()
        note()
      })
      tiles.addTo(map)
      if (previous) setTimeout(() => previous.remove(), 8000)
    }

    function moved() {
      if (!on) return
      clearTimeout(debounce)
      debounce = setTimeout(() => loadIncidents(false), 800)
    }
    function refresh() {
      if (!on || document.hidden || document.documentElement.classList.contains('cine-on')) return
      stamp = Date.now()
      addTiles()
      loadIncidents(true)
      drawPins()
    }
    // Called when the map switches between 2D and 3D.
    function sync() {
      const scene = three()
      if (scene && scene !== watched3d) {
        watched3d = scene
        scene.onMoved(moved)
      }
      if (!on) return
      // Tiles of the hidden map say nothing about the 3D view.
      if (scene && flow === 'loading') flow = 'ok'
      drawPins()
      note()
      loadIncidents(false)
    }
    map.on('moveend', moved)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && on && Date.now() - updated > REFRESH) refresh()
    })

    return {
      start() {
        if (on) return
        on = true
        stamp = Date.now()
        flow = feed = 'loading'
        updated = 0
        incidents = []
        fetched = null
        card.hidden = false
        fold(!matchMedia('(max-width: 760px)').matches)
        pins.addTo(map)
        addTiles()
        note()
        sync() // draws what there is and asks for incidents
        timer = setInterval(refresh, REFRESH)
      },
      stop() {
        on = false
        job++
        control?.abort()
        clearInterval(timer)
        clearTimeout(debounce)
        map.closePopup()
        map.eachLayer((layer) => layer.options.pane === 'trafficTiles' && layer.remove())
        tiles = null
        pins.clearLayers()
        pins.remove()
        incidents = []
        fetched = null
        card.hidden = true
        three()?.traffic(null, [])
      },
      refresh,
      sync,
      // Route conditions changed.
      redraw: () => on && note(),
      incidents: () => (feed === 'ok' ? incidents : null),
    }
  }
})()
