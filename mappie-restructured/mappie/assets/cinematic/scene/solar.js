// Sun, the seven other planets, orbit paths, asteroid belts and the Moon.
// Earth itself lives in earth.js.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import {
  BELT,
  EARTH_ORBIT,
  EARTH_SYSTEM_SCALE,
  orbitPoint,
  OUTER_BELT,
  PLANETS,
  SUN_RADIUS,
} from '../config.js?v=4'
import { glowTexture } from '../textures.js?v=4'
import {
  airFragment,
  airVertex,
  coronaFragment,
  coronaVertex,
  orbitFragment,
  orbitVertex,
  ringFragment,
  ringVertex,
  sunFragment,
  sunVertex,
} from './shaders.js?v=4'

const TAU = Math.PI * 2
const CORONA_REACH = 4.2
const TINT = {
  mercury: '#8f877d',
  venus: '#d9bd86',
  mars: '#a4532f',
  jupiter: '#bda183',
  saturn: '#cdb78a',
  uranus: '#8fc6d1',
  neptune: '#3f64c4',
}

const clamp = THREE.MathUtils.clamp
// Overshoots a little, so a body "arrives".
const popIn = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2))

function random(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}

function orbitPath(radius, color = '#38cf94') {
  const steps = 260
  const position = new Float32Array(steps * 3)
  const turn = new Float32Array(steps)
  const point = new THREE.Vector3()
  for (let i = 0; i < steps; i++) {
    turn[i] = i / steps
    orbitPoint(radius, turn[i] * TAU, point).toArray(position, i * 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('turn', new THREE.BufferAttribute(turn, 1))
  const material = new THREE.ShaderMaterial({
    uniforms: {
      head: { value: 0 },
      opacity: { value: 0 },
      draw: { value: 0 },
      color: { value: new THREE.Color(color) },
    },
    vertexShader: orbitVertex,
    fragmentShader: orbitFragment,
    transparent: true,
    depthWrite: false,
  })
  return new THREE.LineLoop(geometry, material)
}

function saturnRing(radius, store) {
  const inner = radius * 1.24
  const outer = radius * 2.35
  const geometry = new THREE.RingGeometry(inner, outer, 180, 1)
  const position = geometry.attributes.position
  const uv = geometry.attributes.uv
  const vertex = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i)
    uv.setXY(i, (vertex.length() - inner) / (outer - inner), 0.5)
  }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: store.planet('saturn-ring.png', { fallback: '#6d6250' }).texture },
      planet: { value: new THREE.Vector3() },
      radius: { value: radius },
    },
    vertexShader: ringVertex,
    fragmentShader: ringFragment,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  const ring = new THREE.Mesh(geometry, material)
  ring.rotation.x = -Math.PI / 2
  return ring
}

// Rocks scattered in a ring around the Sun, drawn in one call.
function rockBelt({ inner, outer }, count, size, color, seed) {
  const rand = random(seed)
  const mesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, flatShading: true }),
    count,
  )
  const matrix = new THREE.Matrix4()
  const point = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  const axis = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    orbitPoint(inner + (outer - inner) * (rand() + rand()) * 0.5, rand() * TAU, point)
    point.y = (rand() - 0.5) * (rand() * 1.6)
    axis.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize()
    turn.setFromAxisAngle(axis, rand() * TAU)
    const s = size * (0.35 + Math.pow(rand(), 4) * 1.9)
    scale.set(s, s * (0.6 + rand() * 0.6), s)
    mesh.setMatrixAt(i, matrix.compose(point, turn, scale))
  }
  mesh.frustumCulled = false
  return mesh
}

export function createSolar(stage, store) {
  const { scene, quality } = stage
  const root = new THREE.Group()
  const detail = quality.tier === 'low' ? 32 : 56
  const textures = []
  const map = (file, options) => {
    const entry = store.planet(file, options)
    textures.push(entry.ready)
    return entry.texture
  }

  // ---------- Sun ----------
  const sunMaterial = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: map('sun-1k.jpg', { fallback: '#ffb14a' }) },
      time: { value: 0 },
    },
    vertexShader: sunVertex,
    fragmentShader: sunFragment,
  })
  sunMaterial.uniforms.map.value.wrapS = THREE.RepeatWrapping
  const sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 72, 72), sunMaterial)
  root.add(sun)

  // Corona and flares: a camera-facing sheet with animated noise.
  const coronaMaterial = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      strength: { value: 1 },
      reach: { value: CORONA_REACH },
    },
    vertexShader: coronaVertex,
    fragmentShader: coronaFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const corona = new THREE.Mesh(
    new THREE.PlaneGeometry(SUN_RADIUS * CORONA_REACH * 2, SUN_RADIUS * CORONA_REACH * 2),
    coronaMaterial,
  )
  root.add(corona)

  const streak = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture([
        [0, 'rgba(255,240,210,0.7)'],
        [0.25, 'rgba(255,190,120,0.18)'],
        [1, 'rgba(255,160,90,0)'],
      ]),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  streak.scale.set(SUN_RADIUS * 13, SUN_RADIUS * 0.2, 1)
  root.add(streak)

  const sunLight = new THREE.PointLight(0xfff2dd, 3.4, 0, 0)
  const fill = new THREE.DirectionalLight(0xa9cfe0, 0)
  root.add(sunLight, fill, fill.target, new THREE.AmbientLight(0x35566a, 0.3))

  // ---------- Planets ----------
  const planets = PLANETS.map((spec, index) => {
    const holder = new THREE.Group()
    const axis = new THREE.Group()
    axis.rotation.z = spec.tilt
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(spec.radius, detail, detail / 2),
      new THREE.MeshStandardMaterial({
        map: map(spec.name + '-1k.jpg', { fallback: TINT[spec.name] }),
        roughness: 1,
        metalness: 0,
      }),
    )
    axis.add(mesh)
    let ring = null
    if (spec.name === 'saturn') axis.add((ring = saturnRing(spec.radius, store)))
    if (spec.air) {
      const air = new THREE.Mesh(
        new THREE.SphereGeometry(spec.radius * 1.13, detail, detail / 2),
        new THREE.ShaderMaterial({
          uniforms: { color: { value: new THREE.Color(spec.air) } },
          vertexShader: airVertex,
          fragmentShader: airFragment,
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
        }),
      )
      axis.add(air)
    }
    holder.add(axis)
    const path = orbitPath(spec.orbit)
    root.add(holder, path)
    // `order` counts outwards from the Sun; Earth is third.
    return { spec, holder, mesh, ring, path, order: index < 2 ? index : index + 1 }
  })

  const earthPath = orbitPath(EARTH_ORBIT, '#8fe9ff')
  root.add(earthPath)

  const rocks = { high: 2200, medium: 1200, low: 500 }[quality.tier]
  const belt = rockBelt(BELT, rocks, 0.13, 0xb3a692, 7)
  const outer = rockBelt(OUTER_BELT, Math.round(rocks * 0.5), 0.11, 0x8ba6b8, 31)
  root.add(belt, outer)

  // ---------- Moon ----------
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(0.27, detail, detail / 2),
    new THREE.MeshStandardMaterial({
      map: map('moon-1k.jpg', { fallback: '#8d8d8d' }),
      roughness: 1,
      metalness: 0,
    }),
  )
  const moonPath = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 96 }, (_, i) => {
        const a = (i / 96) * TAU
        return new THREE.Vector3(Math.cos(a), Math.sin(a) * 0.13, Math.sin(a))
      }),
    ),
    new THREE.LineBasicMaterial({ color: 0x9fd8c4, transparent: true, opacity: 0, depthWrite: false }),
  )
  scene.add(root, moon, moonPath)

  const lookFrom = new THREE.Vector3()

  return {
    root,
    moon,
    ready: Promise.all(textures),
    // state: { birth, time, trails, planets, earthScale, earthAngle, rest, size }
    update(camera, earthPosition, state, restPosition) {
      const { birth, time } = state
      fill.position.copy(camera.position)
      fill.intensity = 0.8 * state.planets
      sunMaterial.uniforms.time.value = time
      coronaMaterial.uniforms.time.value = time
      const ignite = popIn(clamp(birth * 2.6, 0, 1))
      // A flash as the Sun ignites, settling to its normal brightness.
      const flash = birth > 0 && birth < 1 ? Math.sin(Math.min(1, birth * 1.7) * Math.PI) : 0
      sun.scale.setScalar(Math.max(0.001, ignite))
      sun.rotation.y = time * 0.09
      corona.scale.setScalar(Math.max(0.001, ignite * (1 + flash * 0.3)))
      corona.quaternion.copy(camera.quaternion)
      // Glows add up in linear light on the bloom path, so they need less there.
      // Dimmed a little once it is no longer the subject.
      coronaMaterial.uniforms.strength.value =
        (quality.bloom ? 0.55 : 1) * (1 + flash * 1.5) * (1 - state.focus * 0.5)
      streak.material.opacity = 0.34 * ignite + flash * 0.55

      for (const planet of planets) {
        const { spec, holder } = planet
        const angle = spec.phase + spec.speed * time
        orbitPoint(spec.orbit, angle, holder.position)
        planet.mesh.rotation.y = spec.spin * time
        const arrive = popIn(clamp(birth * 2.3 - 0.4 - planet.order * 0.11, 0, 1)) * state.planets
        holder.visible = arrive > 0.01
        holder.scale.setScalar(Math.max(0.001, arrive * state.size))
        if (planet.ring) {
          planet.ring.material.uniforms.planet.value.copy(holder.position)
          planet.ring.material.uniforms.radius.value = spec.radius * holder.scale.x
        }
        const uniforms = planet.path.material.uniforms
        uniforms.head.value = angle / TAU
        uniforms.opacity.value = state.trails
        uniforms.draw.value = clamp(birth * 2 - planet.order * 0.09, 0, 1)
      }
      const uniforms = earthPath.material.uniforms
      uniforms.head.value = state.earthAngle / TAU
      uniforms.opacity.value = state.trails * 1.35
      uniforms.draw.value = clamp(birth * 2 - 0.18, 0, 1)

      const rocksIn = clamp(birth * 1.6 - 0.45, 0, 1) * state.planets * clamp(1 - state.focus * 3.2, 0, 1)
      for (const [mesh, speed] of [[belt, 0.045], [outer, 0.02]]) {
        mesh.visible = rocksIn > 0.01
        mesh.scale.setScalar(Math.max(0.001, 0.6 + rocksIn * 0.4))
        mesh.rotation.y = -time * speed
      }

      // The Moon circles Earth, then drifts to its place in the landing composition.
      const around = 1.1 + time * 1.5
      const reach = 3.2 * (state.earthScale / EARTH_SYSTEM_SCALE)
      lookFrom.set(Math.cos(around), Math.sin(around) * 0.13, Math.sin(around)).multiplyScalar(reach)
      moon.position.copy(earthPosition).add(lookFrom).lerp(restPosition, state.rest)
      moon.scale.setScalar(THREE.MathUtils.lerp(state.earthScale, 1, state.rest))
      moon.rotation.y = time * 0.3
      moonPath.position.copy(earthPosition)
      moonPath.scale.setScalar(reach)
      moonPath.material.opacity = 0.35 * state.trails * (1 - state.rest)
    },
    // Where each planet is, for the name labels.
    bodies: () =>
      planets.map((p) => ({
        name: p.spec.label,
        radius: p.spec.radius * p.holder.scale.x,
        at: p.holder.position,
        shown: p.holder.visible,
      })),
    setVisible(value) {
      root.visible = value
      moon.visible = value
      moonPath.visible = value
    },
  }
}
