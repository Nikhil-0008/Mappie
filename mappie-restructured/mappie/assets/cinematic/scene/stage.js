// Renderer, camera, post-processing and the frame loop.
import * as THREE from '../vendor/three.bundle.min.js?v=4'
import { FOV } from '../config.js?v=4'
import { detectQuality } from '../quality.js?v=4'

export function createStage(canvas) {
  // Throws when WebGL is unavailable; the caller shows the static background instead.
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  })
  const quality = detectQuality(renderer)
  renderer.setClearColor(0x020b12, 1)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06
  renderer.autoClear = false

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 4000)
  const size = new THREE.Vector2(1, 1)
  let pixelRatio = quality.pixelRatio
  let composer = null
  let bloom = null

  if (quality.bloom) {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    composer = new THREE.EffectComposer(renderer, target)
    composer.addPass(new THREE.RenderPass(scene, camera))
    bloom = new THREE.UnrealBloomPass(new THREE.Vector2(1, 1), 0.26, 0.4, 0.96)
    composer.addPass(bloom)
    composer.addPass(new THREE.OutputPass())
  }

  const updaters = []
  let overlay = null
  let running = false
  let onDemand = false
  let last = performance.now()
  let elapsed = 0
  let slowFrames = 0
  let measured = 0

  function resize() {
    const width = canvas.clientWidth || window.innerWidth
    const height = canvas.clientHeight || window.innerHeight
    size.set(width, height)
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    if (composer) {
      composer.setPixelRatio(pixelRatio)
      composer.setSize(width, height)
    }
    overlay?.resize(width, height)
    draw(0)
  }

  function draw(dt) {
    elapsed += dt
    for (const update of updaters) update(dt, elapsed)
    renderer.clear()
    if (composer) composer.render()
    else renderer.render(scene, camera)
    if (overlay?.visible()) {
      renderer.clearDepth()
      renderer.render(overlay.scene, overlay.camera)
    }
  }

  // Drop resolution, then bloom, if the device cannot keep up.
  function watchFrameRate(raw) {
    if (raw > 0.25) return
    measured += 1
    if (raw > 1 / 34) slowFrames += 1
    if (measured < 90) return
    if (slowFrames > 55) {
      if (pixelRatio > 1) pixelRatio = Math.max(1, pixelRatio - 0.35)
      else if (composer) composer = null
      else if (pixelRatio > 0.75) pixelRatio = 0.75
      resize()
    }
    measured = slowFrames = 0
  }

  function frame(now) {
    const raw = (now - last) / 1000
    last = now
    draw(Math.min(raw, 0.05))
    watchFrameRate(raw)
  }

  function start() {
    if (running || onDemand || document.hidden) return
    running = true
    last = performance.now()
    renderer.setAnimationLoop(frame)
  }
  function stop() {
    running = false
    renderer.setAnimationLoop(null)
  }
  const visibility = () => (document.hidden ? stop() : wanted && start())
  let wanted = false
  document.addEventListener('visibilitychange', visibility)

  return {
    renderer,
    scene,
    camera,
    size,
    quality,
    onFrame: (fn) => updaters.push(fn),
    setOverlay(value) {
      overlay = value
    },
    resize,
    run() {
      wanted = true
      start()
    },
    pause() {
      wanted = false
      stop()
    },
    // Reduced motion: no animation loop, render only when something changes.
    renderOnDemand() {
      onDemand = true
      stop()
    },
    render: () => draw(0),
    // Compile every shader up front (in parallel where the driver can) so the
    // first frame and later reveals do not stall.
    warm(extra = []) {
      if (composer) renderer.setRenderTarget(composer.renderTarget1)
      const jobs = [[scene, camera], ...extra].map(([s, c]) => renderer.compileAsync(s, c))
      renderer.setRenderTarget(null)
      return Promise.allSettled(jobs)
    },
    // Advance time manually; used to check poses without waiting.
    step: (dt) => draw(dt),
    dispose() {
      wanted = false
      stop()
      document.removeEventListener('visibilitychange', visibility)
      scene.traverse((object) => {
        object.geometry?.dispose()
        for (const material of [object.material].flat()) material?.dispose()
      })
      composer?.passes.forEach((pass) => pass.dispose?.())
      composer?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
