// Milky Way backdrop, three star depths, faint nebulae and drifting dust.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import { glowTexture } from '../textures.js?v=4'
import { starFragment, starVertex } from './shaders.js?v=4'

// Seeded so the sky looks the same on every visit.
function random(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}

const TONES = ['#ffffff', '#cfe0ff', '#ffe9cf', '#c9ffe9', '#f4fff9']

function points(count, rand, place, sizeFor, material) {
  const position = new Float32Array(count * 3)
  const tone = new Float32Array(count * 3)
  const size = new Float32Array(count)
  const phase = new Float32Array(count)
  const color = new THREE.Color()
  for (let i = 0; i < count; i++) {
    place(rand).toArray(position, i * 3)
    color.set(TONES[Math.floor(rand() * TONES.length)]).toArray(tone, i * 3)
    size[i] = sizeFor(rand)
    phase[i] = rand() * 40
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('tone', new THREE.BufferAttribute(tone, 3))
  geometry.setAttribute('size', new THREE.BufferAttribute(size, 1))
  geometry.setAttribute('phase', new THREE.BufferAttribute(phase, 1))
  const cloud = new THREE.Points(geometry, material)
  cloud.frustumCulled = false
  return cloud
}

const onSphere = (radius) => (rand) => {
  const y = rand() * 2 - 1
  const around = rand() * Math.PI * 2
  const flat = Math.sqrt(1 - y * y)
  return new THREE.Vector3(Math.cos(around) * flat, y, Math.sin(around) * flat).multiplyScalar(radius)
}

export function createSky(stage, store) {
  const { quality } = stage
  const rand = random(20260813)
  const root = new THREE.Group()

  const milkyMaterial = new THREE.MeshBasicMaterial({
    map: store.planet(quality.largeTextures ? 'milkyway-4k.jpg' : 'milkyway-2k.jpg', {
      fallback: '#020912',
    }).texture,
    side: THREE.BackSide,
    depthWrite: false,
    color: new THREE.Color(0.3, 0.36, 0.38),
  })
  const milky = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 32), milkyMaterial)
  milky.rotation.set(1.05, 0.4, 0.3)
  milky.renderOrder = -3
  root.add(milky)

  const starMaterial = () =>
    new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        opacity: { value: 1 },
        pixelRatio: { value: quality.pixelRatio },
      },
      vertexShader: starVertex,
      fragmentShader: starFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })

  const layers = [
    { radius: 1200, share: 0.72, min: 0.7, extra: 1.1, drift: 0.0014 },
    { radius: 800, share: 0.23, min: 1.2, extra: 1.6, drift: 0.003 },
    { radius: 500, share: 0.05, min: 2, extra: 2.6, drift: 0.005 },
  ].map((layer) => {
    const cloud = points(
      Math.round(quality.stars * layer.share),
      rand,
      onSphere(layer.radius),
      (r) => layer.min + Math.pow(r(), 3) * layer.extra,
      starMaterial(),
    )
    cloud.userData.drift = layer.drift
    root.add(cloud)
    return cloud
  })

  const nebulaTexture = glowTexture([
    [0, 'rgba(255,255,255,0.55)'],
    [0.35, 'rgba(255,255,255,0.2)'],
    [1, 'rgba(255,255,255,0)'],
  ])
  const nebulae = []
  const tints = ['#0baf83', '#007d62', '#1b4f8a', '#38cf94', '#2a3f7a']
  for (let cluster = 0; cluster < 4; cluster++) {
    const heart = onSphere(900)(rand)
    for (let i = 0; i < 6; i++) {
      const material = new THREE.SpriteMaterial({
        map: nebulaTexture,
        color: tints[(cluster + i) % tints.length],
        transparent: true,
        opacity: 0.025 + rand() * 0.035,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      material.userData.base = material.opacity
      const sprite = new THREE.Sprite(material)
      sprite.position.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(320).add(heart)
      sprite.scale.setScalar(200 + rand() * 340)
      sprite.renderOrder = -2
      nebulae.push(sprite)
      root.add(sprite)
    }
  }

  const dust = points(
    quality.dust,
    rand,
    (r) => onSphere(3 + Math.pow(r(), 0.7) * 17)(r),
    (r) => 0.8 + r() * 1.3,
    starMaterial(),
  )
  const dustHolder = new THREE.Group()
  dustHolder.add(dust)

  // Faint dust drifting through the plane of the planets.
  const field = points(
    quality.dust * 4,
    rand,
    (r) => {
      const angle = r() * Math.PI * 2
      const away = 8 + Math.pow(r(), 0.8) * 66
      return new THREE.Vector3(Math.cos(angle) * away, (r() - 0.5) * 5, Math.sin(angle) * away)
    },
    (r) => 0.7 + r() * 1.1,
    starMaterial(),
  )
  let near = 1
  let far = 0

  stage.scene.add(root, dustHolder, field)

  return {
    dustHolder,
    update(dt, time, motion) {
      root.position.copy(stage.camera.position)
      for (const layer of layers) {
        layer.material.uniforms.time.value = time
        layer.rotation.y += dt * layer.userData.drift * motion
      }
      dust.material.uniforms.time.value = time
      dust.material.uniforms.opacity.value = 0.42 * near
      field.material.uniforms.time.value = time
      field.material.uniforms.opacity.value = 0.5 * far
      field.visible = far > 0.01
      field.rotation.y -= dt * 0.02 * motion
      dust.rotation.y += dt * 0.012 * motion
      dust.rotation.x += dt * 0.004 * motion
    },
    setDust(nearEarth, inSystem) {
      near = nearEarth
      far = inSystem
    },
    setBrightness(value) {
      milkyMaterial.color.setRGB(0.3, 0.36, 0.38).multiplyScalar(value)
      for (const layer of layers) layer.material.uniforms.opacity.value = 0.25 + 0.75 * value
      for (const sprite of nebulae) sprite.material.opacity = sprite.material.userData.base * value
    },
  }
}
