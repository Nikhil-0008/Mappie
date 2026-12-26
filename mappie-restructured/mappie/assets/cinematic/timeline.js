// The opening film: icon, the Sun igniting from it, the whole solar system,
// the approach to Earth and the landing. Times are in seconds from the start.
import { EARTH_ANGLE, EARTH_SYSTEM_SCALE, HOME } from './config.js?v=4'

export const CUES = {
  morph: 2.4, // the icon turns into the Sun
  system: 2.9, // the solar system assembles and keeps revolving
  target: 7.0, // Earth is picked out
  approach: 8.2, // the camera leaves the system for Earth
  settle: 10.6, // Earth comes to rest
  panel: 11.6, // the route planner forms
}

export function applyLanding(world, pose) {
  world.solar.setVisible(true)
  world.earth.root.visible = true
  world.earth.tint.value = 0
  Object.assign(world.icon.state, { fade: 1, flash: 0 })
  Object.assign(world.view, {
    focus: 1,
    yaw: pose.yaw,
    pitch: pose.pitch,
    roll: 0,
    logDist: pose.logDist,
    shiftX: pose.shiftX,
    shiftY: pose.shiftY,
    earthAngle: EARTH_ANGLE,
    trails: 0,
    sky: 1,
    rest: 1,
    zoom: 1,
    earthScale: 1,
    planets: 0,
    birth: 1,
    size: 1,
  })
}

// Returns visitors: a short descent towards the globe.
export function shortTransition(gsap, world, pose, { onReveal, onDone }) {
  applyLanding(world, pose)
  const { view } = world
  view.logDist = pose.logDist + 0.75
  view.lat = HOME.lat
  view.lon = HOME.lon - 55
  return gsap
    .timeline({ onComplete: onDone })
    .to(view, { logDist: pose.logDist, duration: 1.5, ease: 'power3.out' }, 0)
    .to(view, { lon: HOME.lon, duration: 1.7, ease: 'power3.out' }, 0)
    .call(onReveal, null, 0.55)
}

export function fullIntro(gsap, world, { pose, assets, onStage, onReveal, onDone }) {
  const { view, icon, earth, solar } = world
  const art = icon.state
  const system = world.systemPose()

  Object.assign(art, {
    scale: 0.55,
    spin: -Math.PI * 2,
    reveal: 0,
    sweep: -2.4,
    dissolve: 0,
    fade: 0,
    morph: 0,
    flash: 0,
    glow: 0,
    pulse: 0,
  })
  Object.assign(view, {
    focus: 0,
    yaw: system.yaw - 0.14,
    pitch: system.pitch,
    roll: system.roll,
    // Starts a little close, so the new Sun is as large as the spark it came from.
    logDist: system.logDist - 0.3,
    shiftX: 0,
    shiftY: system.shiftY,
    lat: 8,
    lon: HOME.lon + 300,
    earthAngle: EARTH_ANGLE - 2.3,
    trails: 0,
    sky: 0.16,
    rest: 0,
    zoom: 1,
    earthScale: EARTH_SYSTEM_SCALE * system.size,
    planets: 1,
    birth: 0,
    size: system.size,
  })
  earth.tint.value = 0
  solar.setVisible(false)
  earth.root.visible = false
  world.resetSolar()

  const tl = gsap.timeline({ paused: true, onComplete: onDone })
  const at = (time, fn) => tl.call(fn, null, time)
  const { morph, system: born, target, approach, settle, panel } = CUES

  // ---------- Scene one: the icon ----------
  at(0, () => onStage('icon'))
  tl.to(art, { scale: 1, duration: 1.15, ease: 'back.out(1.35)' }, 0)
    .to(art, { reveal: 1, duration: 1.1, ease: 'sine.out' }, 0)
    .to(art, { glow: 1, duration: 1.2, ease: 'sine.out' }, 0.15)
    .to(art, { pulse: 1, duration: 1.6, ease: 'power2.out' }, 0.4)
    .to(art, { spin: 0, duration: 1.85, ease: 'power2.inOut' }, 0.35)
    .to(art, { sweep: 2.4, duration: 0.9, ease: 'power1.inOut' }, 1.5)

  // Hold on the icon until the planet textures have arrived (never longer than 6 s).
  tl.addPause(morph - 0.02, () => {
    const giveUp = new Promise((resolve) => setTimeout(resolve, 6000))
    // Skip or Replay may have killed this timeline meanwhile; play() would revive it.
    Promise.race([assets, giveUp]).then(() => tl.parent && tl.play())
  })

  // The icon gathers into its globe, and the globe ignites as the Sun.
  tl.to(art, { morph: 1, duration: 0.85, ease: 'power2.inOut' }, morph)
    .to(art, { dissolve: 1, duration: 0.65, ease: 'power1.out' }, morph)
    .to(art, { flash: 1, duration: 1, ease: 'sine.inOut' }, morph + 0.15)
    .to(art, { fade: 1, duration: 0.25 }, morph + 0.5)
    .to(view, { sky: 1, duration: 1.4, ease: 'sine.inOut' }, morph + 0.2)

  // ---------- Scene two: the solar system ----------
  at(born, () => {
    solar.setVisible(true)
    earth.root.visible = true
    onStage('system')
  })
  tl.to(view, { birth: 1, duration: 1.6, ease: 'none' }, born)
    .to(view, { trails: 1, duration: 0.5 }, born)
    .to(view, { logDist: system.logDist, duration: 2, ease: 'power2.out' }, born)
    // A slow drift round the system while the planets revolve.
    .to(view, { yaw: system.yaw + 0.22, duration: approach - born, ease: 'sine.inOut' }, born)
    .to(view, { earthAngle: EARTH_ANGLE - 0.5, duration: approach - born, ease: 'none' }, born)
    .to(view, { lon: HOME.lon + 140, duration: approach - born, ease: 'none' }, born)

  // ---------- Scene three: Earth becomes the focus ----------
  at(target, () => onStage('target'))
  at(approach + 0.55, () => onStage('dive'))
  tl.to(view, { earthAngle: EARTH_ANGLE, duration: settle - approach, ease: 'power1.out' }, approach)
    .to(view, { focus: 1, duration: 1.75, ease: 'power2.inOut' }, approach)
    .to(view, { logDist: pose.logDist, duration: 2.6, ease: 'power2.inOut' }, approach + 0.15)
    .to(view, { yaw: pose.yaw, pitch: pose.pitch, roll: 0, duration: 2.5, ease: 'power2.inOut' }, approach + 0.1)
    .to(view, { lat: HOME.lat, duration: 2.4, ease: 'sine.inOut' }, approach + 0.3)
    .to(view, { lon: HOME.lon, duration: panel - approach - 0.2, ease: 'power2.out' }, approach)
    .to(view, { earthScale: 1, duration: 1.7, ease: 'power1.inOut' }, approach + 0.7)
    .to(view, { trails: 0, duration: 1 }, approach + 1)
    .to(view, { planets: 0, duration: 0.9, ease: 'power1.in' }, approach + 1.7)

  // ---------- Scene four: Earth comes to rest ----------
  tl.to(view, { shiftX: pose.shiftX, shiftY: pose.shiftY, duration: 1.3, ease: 'power2.inOut' }, settle - 0.7)
    .to(view, { rest: 1, duration: 1.6, ease: 'power2.inOut' }, settle - 0.6)

  at(panel, onReveal)
  tl.to({}, { duration: 0.1 }, panel + 0.3)
  return tl
}
