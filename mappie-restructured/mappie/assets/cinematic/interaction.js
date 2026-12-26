// Drag, pinch, wheel, arrow keys and pointer parallax for the landing globe.
export function attachControls(canvas, getWorld, { active, radius, changed }) {
  const pointers = new Map()
  let lastTime = 0
  let pinch = 0
  const world = () => (active() ? getWorld() : null)

  const spread = () => {
    const [a, b] = [...pointers.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  function down(event) {
    const scene = world()
    if (!scene) return
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    lastTime = event.timeStamp
    scene.halt()
    scene.setIdle(false)
    canvas.classList.add('dragging')
    if (pointers.size === 2) pinch = spread()
  }

  function move(event) {
    const scene = getWorld()
    if (!scene) return
    if (event.pointerType === 'mouse') {
      scene.pointer.tx = (event.clientX / window.innerWidth) * 2 - 1
      scene.pointer.ty = 1 - (event.clientY / window.innerHeight) * 2
    }
    const last = pointers.get(event.pointerId)
    if (!last) return
    const dx = event.clientX - last.x
    const dy = event.clientY - last.y
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 2) {
      const next = spread()
      if (next > 0 && pinch > 0) scene.zoomBy(pinch / next)
      pinch = next
    } else {
      scene.drag(dx, dy, radius(), (event.timeStamp - lastTime) / 1000)
    }
    lastTime = event.timeStamp
    changed()
  }

  function up(event) {
    if (!pointers.delete(event.pointerId) || pointers.size) return
    canvas.classList.remove('dragging')
    // A pause before letting go means no fling.
    if (event.timeStamp - lastTime > 80) getWorld()?.halt()
  }

  function wheel(event) {
    const scene = world()
    if (!scene) return
    event.preventDefault()
    scene.zoomBy(Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.0016))
    changed()
  }

  function key(event) {
    const scene = world()
    if (!scene) return
    const step = {
      ArrowLeft: [60, 0],
      ArrowRight: [-60, 0],
      ArrowUp: [0, 60],
      ArrowDown: [0, -60],
    }[event.key]
    if (step) scene.drag(...step, radius(), 0)
    else if (event.key === '+' || event.key === '=') scene.zoomBy(0.92)
    else if (event.key === '-') scene.zoomBy(1.08)
    else return
    scene.setIdle(false)
    event.preventDefault()
    changed()
  }

  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('wheel', wheel, { passive: false })
  canvas.addEventListener('keydown', key)
  window.addEventListener('pointermove', move, { passive: true })

  return () => {
    canvas.removeEventListener('pointerdown', down)
    canvas.removeEventListener('pointerup', up)
    canvas.removeEventListener('pointercancel', up)
    canvas.removeEventListener('wheel', wheel)
    canvas.removeEventListener('keydown', key)
    window.removeEventListener('pointermove', move)
  }
}
