// Picks a rendering budget for the device. The stage can still step it down at run time.
export function detectQuality(renderer) {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  const maxTexture = renderer.capabilities.maxTextureSize
  const memory = navigator.deviceMemory || 8
  const cores = navigator.hardwareConcurrency || 8
  const handheld =
    matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700

  let tier = 'high'
  if (handheld || memory <= 4 || cores <= 4) tier = 'medium'
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu) || maxTexture < 4096 || memory <= 2)
    tier = 'low'

  // Integrated GPUs keep the large textures but skip the full-screen bloom pass.
  const integrated = /intel(?!.*\barc\b)|mali|adreno|powervr/i.test(gpu)
  const cap = integrated ? 1.5 : { high: 1.75, medium: 1.5, low: 1 }[tier]
  return {
    tier,
    gpu,
    pixelRatio: Math.min(window.devicePixelRatio || 1, cap),
    bloom: tier === 'high' && !integrated,
    largeTextures: tier === 'high',
    segments: tier === 'low' ? 64 : 144,
    stars: { high: 7000, medium: 4200, low: 2000 }[tier],
    dust: { high: 420, medium: 240, low: 100 }[tier],
  }
}
