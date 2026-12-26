// The official icon as a rounded-square glass slab. The artwork is a flat raster,
// shown on both faces of a slab with real thickness; it is not modelled in 3D.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import { ICON } from '../config.js?v=4'
import { glowTexture } from '../textures.js?v=4'
import { iconFragment, iconVertex } from './shaders.js?v=4'

const DEPTH = 0.2
const BEVEL = 0.028
const FRONT = DEPTH / 2 + BEVEL + 0.001
const FOV = 30

const { tile, globe, image } = ICON
// The globe inside the artwork, in slab coordinates (the tile spans -1..1).
const GLOBE = new THREE.Vector3(
  ((globe.x - tile.x) / tile.side) * 2 - 1,
  1 - ((globe.y - tile.y) / tile.side) * 2,
  (globe.r / tile.side) * 2,
)
const CORNER = (tile.radius / tile.side) * 2

function roundedSquare(half, radius) {
  const shape = new THREE.Shape()
  const a = half - radius
  shape.absarc(a, a, radius, 0, Math.PI / 2)
  shape.absarc(-a, a, radius, Math.PI / 2, Math.PI)
  shape.absarc(-a, -a, radius, Math.PI, Math.PI * 1.5)
  shape.absarc(a, -a, radius, Math.PI * 1.5, Math.PI * 2)
  return shape
}

function faceGeometry() {
  const geometry = new THREE.ShapeGeometry(roundedSquare(1 - BEVEL, CORNER - BEVEL), 36)
  const position = geometry.attributes.position
  const uv = geometry.attributes.uv
  for (let i = 0; i < position.count; i++) {
    const px = tile.x + ((position.getX(i) + 1) / 2) * tile.side
    const py = tile.y + ((1 - position.getY(i)) / 2) * tile.side
    uv.setXY(i, px / image, 1 - py / image)
  }
  return geometry
}

export function createIcon(store) {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100)
  const art = store.load(ICON.file, { fallback: '#083d36' })

  const uniforms = {
    map: { value: art.texture },
    reveal: { value: 0 },
    sweep: { value: -2.4 },
    dissolve: { value: 0 },
    fade: { value: 0 },
    globe: { value: GLOBE },
    warm: { value: 0 },
  }
  const faceMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: iconVertex,
    fragmentShader: iconFragment,
    transparent: true,
  })

  const slab = new THREE.Group()
  const front = new THREE.Mesh(faceGeometry(), faceMaterial)
  front.position.z = FRONT
  front.renderOrder = 2
  const back = new THREE.Mesh(front.geometry, faceMaterial)
  back.position.z = -FRONT
  back.rotation.y = Math.PI
  back.renderOrder = 2

  const sideGeometry = new THREE.ExtrudeGeometry(roundedSquare(1, CORNER), {
    depth: DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelOffset: -BEVEL,
    bevelSegments: 5,
    curveSegments: 36,
  })
  sideGeometry.translate(0, 0, -DEPTH / 2)
  const rim = new THREE.MeshPhysicalMaterial({
    color: 0x14735a,
    emissive: 0x032a1f,
    metalness: 0.45,
    roughness: 0.2,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    transparent: true,
  })
  const sides = new THREE.Mesh(sideGeometry, [new THREE.MeshBasicMaterial({ visible: false }), rim])
  slab.add(sides, front, back)

  const key = new THREE.DirectionalLight(0xf4fff9, 2.6)
  key.position.set(2.5, 3, 3)
  const edge = new THREE.DirectionalLight(0x38cf94, 6)
  edge.position.set(-3, 0.5, -0.6)
  const under = new THREE.DirectionalLight(0x0baf83, 2.5)
  under.position.set(1, -3, 1)
  scene.add(slab, key, edge, under, new THREE.AmbientLight(0x0d3b32, 1.2))

  const sprite = (stops, x, y, z, w, h) => {
    const mesh = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(stops, 512),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    mesh.position.set(x, y, z)
    mesh.scale.set(w, h, 1)
    scene.add(mesh)
    return mesh
  }
  const halo = sprite(
    [
      [0, 'rgba(56,207,148,0.55)'],
      [0.3, 'rgba(11,175,131,0.22)'],
      [1, 'rgba(0,125,98,0)'],
    ],
    0, 0, -1.2, 7, 7,
  )
  const pulse = sprite(
    [
      [0, 'rgba(56,207,148,0)'],
      [0.62, 'rgba(56,207,148,0)'],
      [0.74, 'rgba(150,255,210,0.55)'],
      [0.8, 'rgba(56,207,148,0.12)'],
      [1, 'rgba(56,207,148,0)'],
    ],
    0, 0, -0.6, 3, 3,
  )
  // Soft pool of reflected light under the floating slab.
  const pool = sprite(
    [
      [0, 'rgba(90,235,180,0.55)'],
      [0.4, 'rgba(11,175,131,0.16)'],
      [1, 'rgba(11,175,131,0)'],
    ],
    0, -1.62, 0, 3.2, 0.34,
  )

  // The spark the icon's globe turns into: the new Sun.
  const spark = sprite(
    [
      [0, 'rgba(255,250,235,1)'],
      [0.16, 'rgba(255,214,140,0.9)'],
      [0.42, 'rgba(255,150,60,0.28)'],
      [1, 'rgba(56,207,148,0)'],
    ],
    0, 0, 0.6, 2, 2,
  )
  spark.material.depthTest = false
  spark.renderOrder = 4

  const count = 170
  const position = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const around = (i * 2.39996) % (Math.PI * 2)
    const radius = 1.45 + ((i * 37) % 100) / 55
    position.set(
      [Math.cos(around) * radius, (((i * 61) % 100) / 100 - 0.5) * 3, Math.sin(around) * radius],
      i * 3,
    )
  }
  const particleGeometry = new THREE.BufferGeometry()
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  const particles = new THREE.Points(
    particleGeometry,
    new THREE.PointsMaterial({
      map: glowTexture(
        [
          [0, 'rgba(220,255,240,1)'],
          [0.35, 'rgba(56,207,148,0.5)'],
          [1, 'rgba(56,207,148,0)'],
        ],
        64,
      ),
      size: 0.055,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  scene.add(particles)

  const state = {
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
  }
  let farZ = 10

  return {
    scene,
    camera,
    state,
    ready: art.ready,
    // The overlay stays up for the spark after the slab itself has faded.
    visible: () => state.fade < 1 || (state.flash > 0 && state.flash < 1),
    resize(width, height) {
      const half = Math.tan((FOV * Math.PI) / 360)
      const iconPx = Math.min(440, Math.max(220, Math.min(width, height) * 0.5))
      farZ = height / (iconPx * half)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    },
    update(time, pointer) {
      const calm = 1 - state.morph
      const lift = Math.sin(time * 1.7) * 0.045 * calm
      // While morphing, the artwork's globe slides to the centre and shrinks to a spark.
      const scale = state.scale * (1 - state.morph * 0.8)
      slab.scale.setScalar(scale)
      slab.rotation.set(
        (Math.sin(time * 1.1) * 0.035 - pointer.y * 0.1) * calm,
        state.spin + (Math.sin(time * 0.8) * 0.06 + pointer.x * 0.16) * calm,
        0,
      )
      slab.position.set(-GLOBE.x * scale * state.morph, lift - GLOBE.y * scale * state.morph, 0)

      uniforms.reveal.value = state.reveal
      uniforms.sweep.value = state.sweep
      uniforms.dissolve.value = state.dissolve
      uniforms.fade.value = state.fade
      uniforms.warm.value = Math.max(0, state.morph * 1.6 - 0.6)
      rim.opacity = 1 - Math.min(1, state.dissolve * 2.4)
      sides.visible = rim.opacity > 0.01

      const around = 1 - state.dissolve
      halo.material.opacity = state.glow * around
      pulse.material.opacity = Math.sin(Math.min(1, state.pulse) * Math.PI) * 0.8 * around
      pulse.scale.setScalar(2.2 + state.pulse * 4.2)
      pool.material.opacity = state.glow * around * 0.9
      pool.scale.set(3.2 - lift * 4, 0.34, 1)
      spark.material.opacity = Math.sin(Math.min(1, state.flash) * Math.PI)
      spark.scale.setScalar(0.8 + state.flash * 3.4)
      particles.material.opacity = state.glow * 0.85 * (1 - state.fade)
      particles.rotation.y = time * 0.12
      particles.scale.setScalar(1 + state.dissolve * 0.9 + state.morph * 1.8)

      camera.position.set(pointer.x * 0.12 * calm, pointer.y * 0.1 * calm, farZ)
      camera.lookAt(0, 0, 0)
    },
    dispose() {
      scene.traverse((object) => {
        object.geometry?.dispose()
        for (const material of [object.material].flat()) {
          material?.map?.dispose()
          material?.dispose()
        }
      })
    },
  }
}
