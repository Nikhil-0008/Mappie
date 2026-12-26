// The photoreal Earth: surface, clouds and atmosphere.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import {
  cloudFragment,
  cloudVertex,
  earthFragment,
  earthVertex,
  haloFragment,
  haloVertex,
} from './shaders.js?v=4'

export function createEarth(stage, store) {
  const { quality, scene } = stage
  const large = quality.largeTextures ? '4k' : '2k'
  const day = store.planet(`earth-day-${large}.jpg`, { fallback: '#0d3a5c' })
  const night = store.planet(`earth-night-${large}.jpg`, { fallback: '#000000' })
  const clouds = store.planet(`earth-clouds-${large}.jpg`, { color: false, fallback: '#000000' })
  const ocean = store.planet('earth-ocean-1k.jpg', { color: false, fallback: '#000000' })
  const relief = store.planet('earth-normal-2k.jpg', { color: false, fallback: '#8080ff' })
  for (const item of [day, night, clouds, ocean, relief]) item.texture.wrapS = THREE.RepeatWrapping

  const sunDir = new THREE.Vector3(0, 0, 1)
  const tint = { value: 0 }
  const shared = { sunDir: { value: sunDir }, tint }

  const root = new THREE.Group()
  const globe = new THREE.Group()
  root.add(globe)

  const surfaceMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      dayMap: { value: day.texture },
      nightMap: { value: night.texture },
      cloudMap: { value: clouds.texture },
      oceanMap: { value: ocean.texture },
      normalMap: { value: relief.texture },
      cloudShift: { value: 0 },
    },
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
  })
  const sphere = (radius) =>
    new THREE.SphereGeometry(radius, quality.segments, quality.segments / 2)
  globe.add(new THREE.Mesh(sphere(1), surfaceMaterial))

  const cloudMesh = new THREE.Mesh(
    sphere(1.009),
    new THREE.ShaderMaterial({
      uniforms: { ...shared, cloudMap: { value: clouds.texture } },
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      transparent: true,
      depthWrite: false,
    }),
  )
  cloudMesh.renderOrder = 1
  globe.add(cloudMesh)

  const haloMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      center: { value: root.position },
      radius: { value: 1 },
      strength: { value: quality.bloom ? 0.48 : 0.78 },
    },
    vertexShader: haloVertex,
    fragmentShader: haloFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  })
  const halo = new THREE.Mesh(sphere(1.17), haloMaterial)
  halo.renderOrder = 2
  root.add(halo)
  scene.add(root)

  return {
    root,
    globe,
    sunDir,
    tint,
    // The match cut and the first frames of the landing need these; the rest can follow.
    ready: Promise.all([day.ready, night.ready, clouds.ready, ocean.ready, relief.ready]),
    setScale(value) {
      root.scale.setScalar(value)
      haloMaterial.uniforms.radius.value = value
    },
    update(dt, motion) {
      cloudMesh.rotation.y += dt * 0.0075 * motion
      surfaceMaterial.uniforms.cloudShift.value = cloudMesh.rotation.y / (Math.PI * 2)
    },
  }
}
