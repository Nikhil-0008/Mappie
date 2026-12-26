import * as THREE from './vendor/three.bundle.min.js?v=4'
import { asset } from './config.js?v=4'

// Every texture exists immediately as a flat colour, so a slow or missing file
// never blocks rendering. The image is swapped in when it arrives.
export function createTextureStore(renderer) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const textures = new Set()
  const failed = []
  let disposed = false

  function load(url, { color = true, fallback = '#04121d' } = {}) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2
    const paint = canvas.getContext('2d')
    paint.fillStyle = fallback
    paint.fillRect(0, 0, 2, 2)

    const texture = new THREE.Texture(canvas)
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
    texture.anisotropy = anisotropy
    texture.needsUpdate = true
    textures.add(texture)

    const ready = new Promise((resolve) => {
      const image = new Image()
      const fail = () => {
        failed.push(url)
        console.warn('Mappie: could not load texture ' + url)
        resolve(false)
      }
      image.onerror = fail
      image.onload = () =>
        image
          .decode()
          .catch(() => {})
          .finally(() => {
            if (disposed) return resolve(false)
            texture.dispose()
            texture.image = image
            texture.needsUpdate = true
            // Upload now, not on the first frame that shows it.
            renderer.initTexture(texture)
            resolve(true)
          })
      image.src = url
    })
    return { texture, ready }
  }

  return {
    load,
    planet: (file, options) => load(asset('./textures/' + file), options),
    failed,
    dispose() {
      disposed = true
      textures.forEach((texture) => texture.dispose())
      textures.clear()
    },
  }
}

// Soft round glow drawn on a canvas; used for halos, sprites and particles.
export function glowTexture(stops, size = 256) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const paint = canvas.getContext('2d')
  const gradient = paint.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  stops.forEach(([at, color]) => gradient.addColorStop(at, color))
  paint.fillStyle = gradient
  paint.fillRect(0, 0, size, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
