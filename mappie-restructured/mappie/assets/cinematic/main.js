// Entry point for the cinematic landing page. Everything here sits on top of the
// existing planner; if any of it fails, the overlay is removed and the app is unchanged.
import { HOME } from './config.js?v=4'
import { vantage } from './geo.js?v=4'
import { attachControls } from './interaction.js?v=4'
import { applyLanding, fullIntro, shortTransition } from './timeline.js?v=4'
import { createPlanner } from './ui/planner.js?v=4'
import { formPanel } from './ui/reveal.js?v=4'

const INTRO = ['icon', 'system', 'target', 'dive', 'arriving']
// Marks the history entry that shows the map, so Back returns to the landing page.
const ON_MAP = 'mappie-map'
const boot = window.mappieBoot
const root = document.documentElement
const cine = document.getElementById('cine')
const app = document.querySelector('main')

if (boot && !boot.released && cine) {
  try {
    start()
  } catch (error) {
    console.error('Mappie: cinematic landing failed to start', error)
    boot.release()
  }
}

function start() {
  boot.ready = true
  app.inert = true

  const gsap = window.gsap
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)')
  const still = () => reducedQuery.matches || !gsap
  const landing = cine.querySelector('#cineLanding')
  const panel = cine.querySelector('#cineForm')
  const reticle = cine.querySelector('.cine-reticle')
  const labels = [...cine.querySelectorAll('.cine-label')]
  const planner = createPlanner(panel, {
    onPlaces: showPlaces,
    onSubmit: explore,
    // Hand the map to the rider, keeping whatever they already chose.
    onPick(which, chosen) {
      const bridge = window.mappieBridge
      if (!bridge) return
      leave(null)
      const other = chosen[1 - which]
      if (other) bridge.endpoint(other, 1 - which)
      bridge.startPick(which)
    },
  })

  let canvas = cine.querySelector('canvas')
  let world = null
  let timeline = null
  let detach = null
  let forming = null // the route panel's entrance, while it runs
  let worldModule = null
  let places = [null, null]
  let generation = 0


  const setStage = (name) => (cine.dataset.stage = name)
  const panelRect = () => {
    // Layout position, ignoring any entrance transform still running.
    const box = panel.getBoundingClientRect()
    return { top: panel.offsetTop || box.top, right: panel.offsetLeft + panel.offsetWidth || box.right }
  }
  const pose = () => world.landingPose(panelRect(), places.some(Boolean))
  const paint = () => still() && world?.stage.render()

  function teardown() {
    generation++
    timeline?.kill()
    timeline = null
    detach?.()
    detach = null
    world?.dispose()
    world = null
    // A disposed WebGL context cannot be reused, so hand the next scene a new canvas.
    const fresh = canvas.cloneNode()
    canvas.replaceWith(fresh)
    canvas = fresh
  }

  async function createScene() {
    const mine = generation
    worldModule ||= await import('./scene/world.js?v=4')
    if (mine !== generation) return false
    world = worldModule.createWorld(canvas)
    await world.ready
    if (mine !== generation) return false
    world.resize()
    world.onFrame(follow)
    // Disposing a scene loses its context too, and that event arrives late: only
    // the canvas still on screen may send the page to the static background.
    const element = canvas
    element.addEventListener('webglcontextlost', (event) => {
      event.preventDefault()
      if (element === canvas && world) useStatic()
    })
    detach = attachControls(canvas, () => world, {
      active: () => cine.dataset.stage === 'landing',
      radius: () => world.framing(panelRect(), places.some(Boolean)).radius,
      changed: paint,
    })
    return true
  }

  // Each open() supersedes the ones before it.
  let request = 0

  // Planet names while the whole system is on screen.
  const planetNames = []
  function planetName(i, text) {
    if (!planetNames[i]) {
      const label = document.createElement('span')
      label.className = 'cine-planet'
      label.setAttribute('aria-hidden', 'true')
      label.textContent = text
      cine.append(label)
      planetNames[i] = label
    }
    return planetNames[i]
  }

  // Names sit under their planet. Where planets crowd together, try above or
  // beside, and leave a name off for that frame rather than print it on another.
  const PRIORITY = ['Earth', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Mars', 'Venus', 'Mercury']
  function placePlanetNames(bodies, ready, stage) {
    const taken = []
    const entries = bodies.map((body, i) => ({ body, label: planetName(i, body.name) }))
    entries.sort((a, b) => PRIORITY.indexOf(a.body.name) - PRIORITY.indexOf(b.body.name))
    for (const { body, label } of entries) {
      const wanted = ready && body.shown && !(stage === 'target' && body.name === 'Earth')
      const w = label.offsetWidth
      const h = label.offsetHeight
      const { x, y, r } = body
      const spot =
        wanted &&
        [
          [x, y + r + 7],
          [x, y - r - 7 - h],
          [x + r + 6 + w / 2, y - h / 2],
          [x - r - 6 - w / 2, y - h / 2],
        ].find(([cx, top]) =>
          taken.every((t) => Math.abs(cx - t.cx) > (w + t.w) / 2 + 2 || top > t.top + t.h || t.top > top + h),
        )
      label.classList.toggle('show', !!spot)
      if (!spot) continue
      taken.push({ cx: spot[0], top: spot[1], w, h })
      label.style.translate = `${spot[0]}px ${spot[1]}px`
    }
  }

  // Labels that follow things in the 3D scene.
  function follow() {
    const stage = cine.dataset.stage
    if (stage === 'target' || stage === 'dive') {
      const at = world.earthOnScreen()
      reticle.style.translate = `${at.x}px ${at.y}px`
    }
    if (stage === 'system' || stage === 'target') {
      placePlanetNames(world.planetScreens(), world.view.birth > 0.75, stage)
    } else planetNames.forEach((label) => label.classList.remove('show'))

    const screens = world.markerScreens()
    const box = panel.getBoundingClientRect()
    screens.forEach((point, i) => {
      const label = labels[i]
      const covered =
        stage === 'landing' &&
        point && point.x > box.left - 8 && point.x < box.right + 8 && point.y > box.top - 8 && point.y < box.bottom + 8
      const show = !!point?.visible && !covered && (stage === 'landing' || stage === 'leaving')
      label.classList.toggle('show', show)
      if (!show) return
      label.style.translate = `${point.x}px ${point.y}px`
    })
  }

  function useStatic(error) {
    if (error) console.warn('Mappie: 3D is unavailable, using the static background.', error)
    teardown()
    cine.classList.add('no-webgl')
    reveal(false)
  }

  function reveal(animate = true) {
    setStage('landing')
    landing.inert = false
    root.classList.remove('cine-leaving')
    if (gsap) forming = formPanel(gsap, landing, animate && !still())
  }

  // Finish the entrance while the panel can still be seen: GSAP measures a hidden
  // element by moving it, and the heading's words lose the spaces between them.
  function settlePanel() {
    forming?.progress(1)
    forming = null
  }

  function land() {
    reveal()
    world.setIdle(!places.some(Boolean) && !still())
    // Turn back to any places chosen before coming back.
    if (places.some(Boolean)) showPlaces(places)
  }

  function settle() {
    applyLanding(world, pose())
    Object.assign(world.view, HOME)
    const [from, to] = places
    const { center, zoom } = vantage(from?.pt, to?.pt)
    if (center) Object.assign(world.view, { lat: center[0], lon: center[1], zoom })
    world.markers.set(from, to)
  }

  // mode: 'full' intro, 'short' transition, or 'now' for no motion at all.
  async function open(mode) {
    const mine = ++request
    timeline?.kill()
    timeline = null
    cine.classList.remove('no-webgl')
    landing.inert = true
    if (gsap) gsap.set(landing, { opacity: 0 })
    setStage(mode === 'full' ? 'icon' : 'arriving')
    try {
      if (!world && !(await createScene())) return
    } catch (error) {
      return useStatic(error)
    }
    if (mine !== request) return
    if (boot.skip && mode === 'full') mode = 'short'
    boot.skip = false

    if (still()) {
      world.setMotion(false)
      world.stage.renderOnDemand()
      settle()
      world.stage.render()
      // Repaint as textures arrive, since there is no animation loop.
      Promise.all([world.earth.ready, world.solar.ready]).then(() => world?.stage.render())
      setTimeout(() => world?.stage.render(), 2500)
      reveal(false)
      return
    }

    if (mode !== 'full') {
      settle()
      world.stage.run()
      timeline = shortTransition(gsap, world, pose(), { onReveal: land, onDone: () => (timeline = null) })
      return
    }

    cine.classList.remove('iconready')
    await Promise.race([world.icon.ready, new Promise((resolve) => setTimeout(resolve, 2500))])
    if (mine !== request || !world) return
    if (boot.skip) return open('short')
    cine.classList.add('iconready')
    timeline = fullIntro(gsap, world, {
      pose: pose(),
      assets: Promise.all([world.earth.ready, world.solar.ready]),
      onStage: setStage,
      onReveal: land,
      onDone: () => (timeline = null),
    })
    world.stage.run()
    timeline.play()
  }

  function skip() {
    if (!INTRO.includes(cine.dataset.stage)) return
    // Still loading: open() reads this once the scene is ready.
    if (!world || !timeline) {
      boot.skip = true
      return
    }
    timeline.kill()
    timeline = null
    settle()
    cine.classList.remove('flash')
    void cine.offsetWidth
    cine.classList.add('flash')
    land()
  }

  function showPlaces(next) {
    const had = places.some(Boolean)
    places = next
    if (!world) return
    const [from, to] = places
    world.markers.set(from, to)
    labels.forEach((label, i) => (label.querySelector('b').textContent = places[i]?.name || ''))
    if (cine.dataset.stage !== 'landing') return
    const any = !!(from || to)
    world.setIdle(!any && !still())
    world.halt()
    const { center: target, zoom } = vantage(from?.pt, to?.pt)
    const frame = world.framing(panelRect(), any)
    const move = {
      shiftX: frame.shiftX,
      shiftY: frame.shiftY,
      logDist: frame.logDist,
      zoom,
    }
    if (target) Object.assign(move, { lat: target[0], lon: world.longitudeToward(target[1]) })
    else if (had) move.lat = HOME.lat
    if (still()) {
      Object.assign(world.view, move)
      paint()
    } else gsap.to(world.view, { ...move, duration: 1.5, ease: 'power3.inOut', overwrite: 'auto' })
  }

  async function explore(from, to, kind) {
    planner.setBusy(true)
    planner.say('Finding the fastest and the greener way…')
    let ok = false
    try {
      ok = await window.mappieBridge.plan(from, to, kind)
    } catch (error) {
      console.error('Mappie: route planning failed', error)
    }
    planner.setBusy(false)
    // The rider moved on ("Open map" or a fresh visit) while routes were loading.
    if (cine.dataset.stage !== 'landing') return
    if (ok === false) {
      planner.say(window.mappieBridge.message() || 'That route could not be calculated. Try again.', 'error')
      return
    }
    planner.say()
    leave([from, to])
  }

  // Uncover the planner that has been laid out underneath, piece by piece.
  function arrive(withRoute) {
    window.mappieBridge?.refit(withRoute && !still())
    if (!still()) {
      document.body.classList.add('cine-arrive')
      setTimeout(() => document.body.classList.remove('cine-arrive'), 2600)
    }
    root.classList.add('cine-leaving')
  }

  function finish(uncovered) {
    if (!uncovered) arrive(false)
    teardown()
    root.classList.remove('cine-on', 'cine-leaving')
    cine.classList.remove('flash')
    setStage('map')
    app.inert = false
    addReturnButton()
    if (!history.state?.[ON_MAP]) history.pushState({ [ON_MAP]: true }, '')
    document.getElementById('start')?.focus({ preventScroll: true })
  }

  // Show the chosen journey on the globe, fly to that region, then hand over to the map.
  function leave(route) {
    settlePanel()
    if (still() || !world) return finish(false)
    timeline?.kill()
    setStage('leaving')
    landing.inert = true
    world.setIdle(false)
    world.halt()
    const view = world.view
    const short = Math.min(world.stage.size.x, world.stage.size.y)
    const depth = (radius) => Math.log(world.distanceFor(short * radius))
    const chrome = [panel, ...landing.querySelectorAll('.cine-bar, .cine-credit, .cine-aura')]
    const to = gsap.timeline({ onComplete: () => finish(true) })
    to.to(chrome, { opacity: 0, duration: 0.45, ease: 'power2.in' }, 0)
      .to(panel, { scale: 0.92, y: 30, filter: 'blur(10px)', duration: 0.45, ease: 'power2.in' }, 0)
    if (route) {
      const [from, destination] = route
      const { center } = vantage(from.pt, destination.pt)
      // Draw the connection again, with its travelling light.
      world.markers.replay()
      to.to(view, { lat: center[0], lon: world.longitudeToward(center[1]), duration: 1.3, ease: 'power2.inOut' }, 0.1)
        .to(view, { shiftX: 0, shiftY: 0, zoom: 1, logDist: depth(0.56), duration: 1.3, ease: 'power2.inOut' }, 0.1)
        .to(view, { logDist: depth(1.6), duration: 1.1, ease: 'power3.in' }, 1.85)
        .call(() => arrive(true), null, 2.5)
        .to({}, { duration: 0.75 }, 2.5)
    } else {
      to.to(view, { shiftX: 0, shiftY: 0, zoom: 1, logDist: depth(1.25), duration: 1.2, ease: 'power3.in' }, 0.1)
        .call(() => arrive(false), null, 0.85)
        .to({}, { duration: 0.75 }, 0.85)
    }
    timeline = to
  }

  // Put the overlay back to how a first visit finds it: nothing running,
  // nothing left over from the last journey across it.
  function rewind() {
    settlePanel()
    request++
    teardown()
    root.classList.add('cine-on')
    root.classList.remove('cine-leaving')
    app.inert = true
    cine.classList.remove('flash', 'iconready', 'no-webgl')
    setStage('icon')
    landing.inert = true
    planner.setBusy(false)
    planner.say()
    for (const label of [...labels, ...planetNames]) label.classList.remove('show')
    if (!gsap) return
    const chrome = [panel, ...landing.querySelectorAll('.cine-bar, .cine-credit, .cine-aura')]
    gsap.killTweensOf([landing, ...chrome])
    gsap.set(chrome, { clearProps: 'opacity,transform,filter,translate,rotate,scale' })
    gsap.set(landing, { opacity: 0 })
  }

  // Anything in the browser's top layer or floating above the app would sit over the intro.
  function closeOverlays() {
    document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close())
    window.mappieAssistant?.hush()
    window.mappieAssistant?.close()
  }

  // Every return to the landing page plays the whole film again.
  function comeBack() {
    boot.skip = false
    closeOverlays()
    rewind()
    const bridge = window.mappieBridge
    open(reducedQuery.matches ? 'now' : 'full').then(() => {
      if (!bridge) return
      planner.setKind(bridge.kind())
      planner.setPlaces(bridge.ends())
    })
  }

  function addReturnButton() {
    if (document.getElementById('cineReturn')) return
    const button = document.createElement('button')
    button.type = 'button'
    button.id = 'cineReturn'
    button.className = 'floating'
    button.title = 'Earth view'
    button.setAttribute('aria-label', 'Earth view')
    button.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.500 5.6 12 3Z"/></svg>'
    // The same journey as the browser's Back button, so history stays in step.
    button.onclick = () => (history.state?.[ON_MAP] ? history.back() : comeBack())
    document.getElementById('tools')?.prepend(button)
  }

  cine.querySelector('[data-cine-skip]').addEventListener('click', skip)
  cine.querySelector('#cineOpenMap').addEventListener('click', () => {
    leave(null)
    window.mappieBridge?.openMap()
  })
  // Back and Forward between the landing page and the map.
  window.addEventListener('popstate', (event) => {
    const toMap = !!event.state?.[ON_MAP]
    const onMap = cine.dataset.stage === 'map'
    if (toMap && !onMap) {
      request++
      finish(false)
    } else if (!toMap && onMap) {
      const bridge = window.mappieBridge
      if (bridge?.navigating()) {
        // Never pull the map away from someone who is being guided.
        history.pushState({ [ON_MAP]: true }, '')
        bridge.notify('Stop navigation before returning to the Earth view.')
      } else comeBack()
    }
  })
  // A page kept in the back/forward cache is put back exactly as it was left, so
  // rewind it on the way out: returning never flashes the old screen first.
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted || window.mappieBridge?.navigating()) return
    closeOverlays()
    rewind()
  })
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || window.mappieBridge?.navigating()) return
    if (history.state?.[ON_MAP]) history.back()
    comeBack()
  })
  cine.addEventListener('keydown', (event) => event.key === 'Escape' && skip())

  let resizing = 0
  window.addEventListener('resize', () => {
    clearTimeout(resizing)
    resizing = setTimeout(() => {
      if (!world) return
      world.resize()
      if (cine.dataset.stage === 'landing') {
        const frame = world.framing(panelRect(), places.some(Boolean))
        Object.assign(world.view, { shiftX: frame.shiftX, shiftY: frame.shiftY, logDist: frame.logDist })
        paint()
      } else if (timeline && cine.dataset.stage !== 'leaving') skip()
    }, 120)
  })

  const connect = () => window.mappieBridge && planner.setKind(window.mappieBridge.kind())
  if (window.mappieBridge) connect()
  else window.addEventListener('mappie:ready', connect, { once: true })

  // For screenshots and tests.
  window.mappieCinematic = {
    skip,
    seek(seconds) {
      if (!timeline) return
      timeline.pause(seconds, false)
    },
    world: () => world,
    time: () => timeline?.time() ?? -1,
  }

  // Reloaded while on the map: this is a new visit, so it starts at the landing entry.
  if (history.state?.[ON_MAP]) history.back()
  open(reducedQuery.matches ? 'now' : boot.skip ? 'short' : 'full')
}
