// Composes the scene and owns the camera rig. The choreography and the controls
// only change the numbers in `view`; this module turns them into camera and globe.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import {
  EARTH_ANGLE,
  EARTH_ORBIT,
  EARTH_SYSTEM_SCALE,
  FOV,
  HOME,
  orbitPoint,
  PLANETS,
} from '../config.js?v=4'
import { turn } from '../geo.js?v=4'
import { createTextureStore } from '../textures.js?v=4'
import { createEarth } from './earth.js?v=4'
import { createIcon } from './icon.js?v=4'
import { createMarkers } from './markers.js?v=4'
import { createSky } from './sky.js?v=4'
import { createSolar } from './solar.js?v=4'
import { createStage } from './stage.js?v=4'

const RAD = Math.PI / 180
const HALF = Math.tan((FOV * RAD) / 2)
const UP = new THREE.Vector3(0, 1, 0)
const SUN = new THREE.Vector3(0, 0, 0)
// Viewing direction on the landing page. It puts the Sun behind the camera's right
// shoulder, so the left limb falls into night and shows city lights.
const LANDING = { yaw: 2.007, pitch: -0.211 }
const SYSTEM_YAW = 0.82

const direction = (yaw, pitch, out = new THREE.Vector3()) =>
  out.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))

export function createWorld(canvas) {
  const stage = createStage(canvas)
  const store = createTextureStore(stage.renderer)
  const sky = createSky(stage, store)
  const earth = createEarth(stage, store)
  const solar = createSolar(stage, store)
  const icon = createIcon(store)
  const markers = createMarkers(earth.globe)

  const view = {
    focus: 1, // 0 looks at the Sun, 1 at Earth
    yaw: LANDING.yaw,
    pitch: LANDING.pitch,
    roll: 0,
    logDist: Math.log(4),
    shiftX: 0,
    shiftY: 0,
    lat: HOME.lat,
    lon: HOME.lon,
    earthAngle: EARTH_ANGLE,
    zoom: 1,
    trails: 0,
    sky: 0.16,
    rest: 1, // 1 parks the Moon in the landing composition
    spin: 1,
    earthScale: 1,
    planets: 1,
    size: 1, // planets are drawn larger on small screens
    birth: 1, // how far the solar system has assembled
  }
  // Nothing but sky until a timeline or a landing pose says otherwise.
  earth.root.visible = false
  solar.setVisible(false)
  icon.state.fade = 1
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  const velocity = { lat: 0, lon: 0 }
  let motion = 1
  let idle = false
  let listeners = []
  let solarTime = 0

  const forward = direction(LANDING.yaw, LANDING.pitch)
  const right = new THREE.Vector3().crossVectors(UP, forward).normalize()
  const above = new THREE.Vector3().crossVectors(forward, right)
  const facing = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(right, above, forward),
  )
  const tilt = new THREE.Quaternion()
  const spin = new THREE.Quaternion()
  const target = new THREE.Vector3()
  const offset = new THREE.Vector3()
  const moonRest = new THREE.Vector3()
  const side = new THREE.Vector3()
  const lift = new THREE.Vector3()

  const distanceFor = (radiusPx) =>
    1 / Math.sin(Math.atan((radiusPx * HALF) / (stage.size.y / 2)))

  // Where the globe sits on screen on the landing page.
  function framing(panel, hasPlaces) {
    const { x: width, y: height } = stage.size
    let radius, cx, cy
    if (width < 900 || width / height < 1.05) {
      const top = panel?.top || height * 0.5
      radius = Math.min(width * 0.47, Math.max(84, top * 0.43))
      cx = width / 2
      cy = Math.max(radius * 0.7 + 44, top * 0.54)
    } else {
      radius = Math.min(height * 0.43, width * 0.32)
      cx = width / 2
      cy = height * 0.53
      if (hasPlaces) {
        radius *= 0.82
        cx = Math.min(width - radius * 0.86, (panel?.right || width / 2 + 210) + radius * 0.98)
      }
    }
    return {
      radius,
      shiftX: cx - width / 2,
      shiftY: cy - height / 2,
      logDist: Math.log(distanceFor(radius)),
      cx,
      cy,
    }
  }

  // The camera that shows the whole solar system with the Sun in the middle:
  // the distance is solved so that Neptune's orbit fits this screen's shape.
  function systemPose() {
    const { x: width, y: height } = stage.size
    const aspect = width / height
    const roll = aspect < 0.8 ? 1.3 : aspect < 1.25 ? 0.55 : -0.07
    const pitch = aspect < 1.25 ? 0.62 : 0.53
    const size = Math.min(width, height) < 600 ? 1.4 : 1
    const yaw = SYSTEM_YAW
    const toCamera = direction(yaw + 0.1, pitch)
    const across = new THREE.Vector3().crossVectors(UP, toCamera).normalize()
    const upward = new THREE.Vector3().crossVectors(toCamera, across)
    const screenX = across.clone().multiplyScalar(Math.cos(roll)).addScaledVector(upward, Math.sin(roll))
    const screenY = across.clone().multiplyScalar(-Math.sin(roll)).addScaledVector(upward, Math.cos(roll))
    const neptune = PLANETS[PLANETS.length - 1]
    const pad = neptune.radius * size + 1
    const point = new THREE.Vector3()
    // The near side of an orbit looks larger, so the Sun sits just above centre.
    const raise = 0.1
    let distance = 40
    for (let i = 0; i < 96; i++) {
      orbitPoint(neptune.orbit, (i / 96) * Math.PI * 2, point)
      const near = point.dot(toCamera)
      const height_ = point.dot(screenY)
      distance = Math.max(
        distance,
        (Math.abs(point.dot(screenX)) + pad) / (HALF * aspect * 0.95) + near,
        (Math.abs(height_) + pad) / (HALF * (height_ < 0 ? 0.9 + raise : 0.9 - raise)) + near,
      )
    }
    return { yaw, pitch, roll, size, shiftY: -(raise * height) / 2, logDist: Math.log(distance) }
  }

  function resize() {
    stage.resize()
    icon.resize(stage.size.x, stage.size.y)
  }

  stage.setOverlay({
    scene: icon.scene,
    camera: icon.camera,
    visible: icon.visible,
    resize: () => {},
  })

  stage.onFrame((dt, time) => {
    const ease = 1 - Math.exp(-dt * 3.2)
    pointer.x += (pointer.tx - pointer.x) * ease
    pointer.y += (pointer.ty - pointer.y) * ease
    solarTime += dt * motion

    if (dt && (velocity.lat || velocity.lon)) {
      view.lat = THREE.MathUtils.clamp(view.lat + velocity.lat * dt, -72, 72)
      view.lon += velocity.lon * dt
      const decay = Math.exp(-dt * 3.4)
      velocity.lat *= decay
      velocity.lon *= decay
      if (Math.abs(velocity.lat) + Math.abs(velocity.lon) < 0.05) velocity.lat = velocity.lon = 0
    }
    if (idle) view.lon -= dt * 1.5 * view.spin * motion

    const angle = view.earthAngle
    orbitPoint(EARTH_ORBIT, angle, earth.root.position)
    earth.sunDir.copy(earth.root.position).negate().normalize()
    earth.setScale(view.earthScale)

    tilt.setFromAxisAngle(offset.set(1, 0, 0), view.lat * RAD)
    spin.setFromAxisAngle(UP, -(view.lon + 90) * RAD)
    earth.globe.quaternion.copy(facing).multiply(tilt).multiply(spin)
    earth.update(dt, motion)

    target.lerpVectors(SUN, earth.root.position, view.focus)
    const near = view.focus * view.focus
    const distance = Math.exp(view.logDist) * (1 + (view.zoom - 1) * near)
    direction(view.yaw, view.pitch, offset)
    const camera = stage.camera
    camera.position.copy(target).addScaledVector(offset, distance)
    // Parallax: a few degrees around the target, following the pointer.
    side.crossVectors(UP, offset).normalize()
    lift.crossVectors(offset, side)
    camera.position
      .addScaledVector(side, pointer.x * distance * 0.035 * motion)
      .addScaledVector(lift, pointer.y * distance * 0.025 * motion)
    camera.position.x += Math.sin(time * 0.21) * distance * 0.004 * motion
    camera.lookAt(target)
    camera.rotateZ(view.roll)
    camera.setViewOffset(
      stage.size.x,
      stage.size.y,
      -view.shiftX,
      -view.shiftY,
      stage.size.x,
      stage.size.y,
    )
    camera.updateMatrixWorld()

    // Keep the Moon framed in the upper left once the camera has settled.
    const { x: width, y: height } = stage.size
    const depth = Math.exp(view.logDist) + 6
    const tall = width / height < 0.8
    const perPixel = (depth * HALF * 2) / height
    moonRest
      .copy(earth.root.position)
      .addScaledVector(forward, -6)
      .addScaledVector(right, (width * (tall ? 0.11 : 0.12) - (width / 2 + view.shiftX)) * perPixel)
      .addScaledVector(above, (height / 2 + view.shiftY - height * (tall ? 0.12 : 0.2)) * perPixel)

    solar.update(
      camera,
      earth.root.position,
      {
        birth: view.birth,
        time: solarTime,
        trails: view.trails,
        planets: view.planets,
        earthScale: view.earthScale,
        earthAngle: angle,
        rest: view.rest,
        size: view.size,
        focus: view.focus,
      },
      moonRest,
    )
    sky.dustHolder.position.copy(earth.root.position)
    sky.setDust(view.focus, (1 - view.focus) * view.birth * view.planets)
    sky.setBrightness(view.sky)
    sky.update(dt, time, motion)
    icon.update(time, pointer)
    markers.update(dt, time, motion, distance)
    for (const listener of listeners) listener()
  })
  const ready = stage.warm([[icon.scene, icon.camera]])

  const project = (position) => {
    const point = position.clone().project(stage.camera)
    return {
      x: ((point.x + 1) / 2) * stage.size.x,
      y: ((1 - point.y) / 2) * stage.size.y,
      front: point.z < 1,
    }
  }

  return {
    ready,
    stage,
    store,
    earth,
    solar,
    icon,
    markers,
    view,
    pointer,
    framing,
    distanceFor,
    resize,
    systemPose,
    landingPose: (panel, hasPlaces) => ({ ...LANDING, ...framing(panel, hasPlaces) }),
    resetSolar: () => (solarTime = 0),
    onFrame: (fn) => listeners.push(fn),
    earthOnScreen: () => project(earth.root.position),
    // Screen positions of the eight planets, with their on-screen radius.
    planetScreens() {
      const bodies = solar.bodies()
      bodies.splice(2, 0, {
        name: 'Earth',
        radius: view.earthScale,
        at: earth.root.position,
        shown: earth.root.visible,
      })
      return bodies.map((body) => {
        const screen = project(body.at)
        const away = stage.camera.position.distanceTo(body.at)
        return {
          name: body.name,
          x: screen.x,
          y: screen.y,
          r: ((body.radius / away) * (stage.size.y / 2)) / HALF,
          shown: body.shown && screen.front,
        }
      })
    },
    markerScreens: () =>
      markers.screen(stage.camera, stage.size.x, stage.size.y, earth.root.position),
    setIdle(value) {
      idle = value
    },
    setMotion(value) {
      motion = value ? 1 : 0
    },
    drag(dx, dy, radiusPx, seconds) {
      const degrees = 57.3 / Math.max(120, radiusPx)
      const lat = dy * degrees
      const lon = -dx * degrees
      view.lat = THREE.MathUtils.clamp(view.lat + lat, -72, 72)
      view.lon += lon
      if (motion && seconds > 0) {
        velocity.lat = THREE.MathUtils.clamp(lat / seconds, -90, 90)
        velocity.lon = THREE.MathUtils.clamp(lon / seconds, -140, 140)
      }
    },
    halt() {
      velocity.lat = velocity.lon = 0
    },
    zoomBy(factor) {
      view.zoom = THREE.MathUtils.clamp(view.zoom * factor, 0.68, 1.5)
    },
    // Target longitude on the shortest way round from the current one.
    longitudeToward: (lon) => view.lon + turn(view.lon, lon),
    systemEarthScale: EARTH_SYSTEM_SCALE,
    dispose() {
      listeners = []
      icon.dispose()
      store.dispose()
      stage.dispose()
    },
  }
}
