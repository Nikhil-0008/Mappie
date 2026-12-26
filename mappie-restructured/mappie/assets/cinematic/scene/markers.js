// Source and destination markers, and a great-circle preview arc between them.
// The arc is a direct-line preview only; it is never the calculated road route.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import { angle, toVector } from '../geo.js?v=4'
import { glowTexture } from '../textures.js?v=4'
import { arcFragment, arcVertex } from './shaders.js?v=4'

const SURFACE = 1.012
const Z = new THREE.Vector3(0, 0, 1)
const Y = new THREE.Vector3(0, 1, 0)

export function createMarkers(globe) {
  const root = new THREE.Group()
  root.renderOrder = 3
  globe.add(root)
  const dotTexture = glowTexture(
    [
      [0, 'rgba(255,255,255,1)'],
      [0.25, 'rgba(150,255,205,0.75)'],
      [1, 'rgba(11,175,131,0)'],
    ],
    64,
  )

  const basic = (color, opacity = 1) =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })

  function pin(color) {
    const group = new THREE.Group()
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0075, 24), basic('#ffffff'))
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.0125, 0.0165, 40), basic(color))
    const pulse = new THREE.Mesh(new THREE.RingGeometry(0.0165, 0.0195, 48), basic(color, 0))
    const wave = pulse.clone()
    wave.material = pulse.material.clone()
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0004, 0.0032, 0.085, 10, 1, true), basic(color, 0.75))
    beam.rotation.x = Math.PI / 2
    beam.position.z = 0.0425
    const head = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: dotTexture, color, transparent: true, depthWrite: false }),
    )
    head.position.z = 0.088
    head.scale.setScalar(0.04)
    group.add(dot, ring, pulse, wave, beam, head)
    group.visible = false
    group.userData = { pulses: [pulse, wave], age: 0 }
    root.add(group)
    return group
  }

  const pins = [pin('#38cf94'), pin('#ffd27a')]
  const comets = Array.from({ length: 9 }, (_, i) => {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: dotTexture,
        transparent: true,
        opacity: 1 - i / 10,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    sprite.visible = false
    root.add(sprite)
    return sprite
  })

  let arc = null
  let glow = null
  let curve = null
  let drawn = 0
  let travel = 0

  function clearArc() {
    if (!arc) return
    for (const mesh of [arc, glow]) {
      root.remove(mesh)
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    arc = glow = curve = null
    comets.forEach((comet) => (comet.visible = false))
  }

  function buildArc(from, to) {
    const span = angle(from, to)
    // Below about 25 km the two markers coincide at globe scale.
    if (span < 0.004) return
    const a = new THREE.Vector3(...toVector(from))
    const b = new THREE.Vector3(...toVector(to))
    const turn = new THREE.Quaternion().setFromUnitVectors(a, b)
    const identity = new THREE.Quaternion()
    const lift = Math.min(0.45, 0.012 + span * 0.28)
    const points = Array.from({ length: 97 }, (_, i) => {
      const t = i / 96
      return a
        .clone()
        .applyQuaternion(identity.clone().slerp(turn, t))
        .multiplyScalar(SURFACE + Math.sin(Math.PI * t) * lift)
    })
    curve = new THREE.CatmullRomCurve3(points)
    // The line and its halo share the drawing progress.
    const shared = { progress: { value: 0 }, time: { value: 0 } }
    const tube = (radius, strength, blending) =>
      new THREE.Mesh(
        new THREE.TubeGeometry(curve, 160, radius, 8),
        new THREE.ShaderMaterial({
          uniforms: { ...shared, strength: { value: strength } },
          vertexShader: arcVertex,
          fragmentShader: arcFragment,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          blending,
        }),
      )
    const thickness = Math.max(0.0022, Math.min(0.0058, span * 0.02))
    arc = tube(thickness, 1, THREE.NormalBlending)
    glow = tube(thickness * 3.4, 0.2, THREE.AdditiveBlending)
    root.add(glow, arc)
    drawn = 0
    travel = 0
  }

  const placed = [null, null]
  const world = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const toCamera = new THREE.Vector3()
  const center = new THREE.Vector3()

  return {
    set(from, to) {
      ;[from, to].forEach((place, i) => {
        const group = pins[i]
        const changed = place?.pt.join() !== placed[i]?.pt.join()
        placed[i] = place
        group.visible = !!place
        if (!place || !changed) return
        const n = new THREE.Vector3(...toVector(place.pt))
        group.position.copy(n).multiplyScalar(SURFACE)
        group.quaternion.setFromUnitVectors(Z, n)
        group.userData.age = 0
      })
      clearArc()
      if (from && to) buildArc(from.pt, to.pt)
    },
    replay() {
      drawn = travel = 0
      pins.forEach((group) => (group.userData.age = 0))
    },
    update(dt, time, motion, cameraDistance) {
      const scale = THREE.MathUtils.clamp((cameraDistance - 1) / 3.6, 0.3, 1.5)
      for (const group of pins) {
        if (!group.visible) continue
        group.userData.age += motion ? dt : 10
        const arrive = Math.min(1, group.userData.age / 0.55)
        const spring = 1 + Math.sin(arrive * Math.PI) * 0.6 * (1 - arrive)
        group.scale.setScalar(scale * spring * arrive)
        group.userData.pulses.forEach((pulse, i) => {
          const phase = (time * 0.55 + i * 0.5) % 1
          pulse.scale.setScalar(1 + phase * 3.4)
          pulse.material.opacity = (1 - phase) * 0.75 * motion
        })
      }
      if (!arc) return
      drawn = motion ? Math.min(1, drawn + dt / 1.1) : 1
      arc.material.uniforms.progress.value = 1 - Math.pow(1 - drawn, 3)
      arc.material.uniforms.time.value = time
      travel = (travel + dt * 0.55 * motion) % 1
      comets.forEach((comet, i) => {
        const t = travel - i * 0.012
        comet.visible = motion === 1 && drawn >= 1 && t >= 0
        if (!comet.visible) return
        curve.getPointAt(t, comet.position)
        comet.scale.setScalar((i ? 0.026 : 0.052) * scale * (1 - i / 14))
      })
    },
    // Screen positions of the pins, for the HTML name labels.
    screen(camera, width, height, earthCenter) {
      center.copy(earthCenter)
      return pins.map((group) => {
        if (!group.visible) return null
        group.getWorldPosition(world)
        normal.copy(world).sub(center).normalize()
        toCamera.copy(camera.position).sub(world).normalize()
        const facing = normal.dot(toCamera)
        world.project(camera)
        return {
          x: ((world.x + 1) / 2) * width,
          y: ((1 - world.y) / 2) * height,
          visible: facing > 0.18,
        }
      })
    },
    axis: Y,
  }
}
