// The route panel forms in front of the Earth, one piece after another:
// glow, glass, heading, fields, connecting line, mode selector, button.
export function formPanel(gsap, landing, animate) {
  const panel = landing.querySelector('.cine-panel')
  const aura = landing.querySelector('.cine-aura')
  const one = (selector) => panel.querySelector(selector)
  const words = [...panel.querySelectorAll('h1 span')]
  const fields = [...panel.querySelectorAll('.cine-field')]
  const ends = [...panel.querySelectorAll('.cine-rail i')]
  const line = one('.cine-rail span')
  const sub = one('.cine-sub')
  const swap = one('.cine-swap')
  const kinds = one('.cine-kinds')
  const go = one('.cine-go')
  const chrome = [...landing.querySelectorAll('.cine-bar, .cine-credit')]
  const pieces = [panel, ...words, sub, ...fields, ...ends, line, swap, kinds, go, ...chrome]
  const settle = () => {
    gsap.set(pieces, { clearProps: 'transform,opacity,filter,clipPath,translate,rotate,scale' })
    panel.classList.remove('forming')
  }

  gsap.killTweensOf([landing, aura, ...pieces])
  gsap.set(landing, { opacity: 1 })
  aura.style.left = panel.offsetLeft + panel.offsetWidth / 2 + 'px'
  aura.style.top = panel.offsetTop + panel.offsetHeight / 2 + 'px'
  if (!animate) {
    gsap.set(aura, { opacity: 0.4, scale: 1 })
    settle()
    return
  }

  // CSS transitions would lag behind each frame of the timeline.
  panel.classList.add('forming')
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: settle })
  const rise = (target, from, to, at) => tl.fromTo(target, from, { duration: 0.55, ...to }, at)

  rise(aura, { opacity: 0, scale: 0.12 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'sine.out' }, 0)
  tl.to(aura, { opacity: 0.4, duration: 1.1, ease: 'sine.inOut' }, 0.65)
  rise(
    panel,
    { opacity: 0, scale: 0.9, y: 26, filter: 'blur(14px)', clipPath: 'inset(44% 32% 44% 32% round 30px)' },
    { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)', clipPath: 'inset(-30% -30% -30% -30% round 30px)', duration: 0.8 },
    0.34,
  )
  rise(chrome, { opacity: 0 }, { opacity: 1 }, 0.5)
  rise(words, { opacity: 0, yPercent: 60, filter: 'blur(12px)' }, { opacity: 1, yPercent: 0, filter: 'blur(0px)', duration: 0.65, stagger: 0.09 }, 0.7)
  rise(sub, { opacity: 0, y: 12 }, { opacity: 1, y: 0 }, 1.15)
  rise(fields[0], { opacity: 0, x: -38 }, { opacity: 1, x: 0 }, 1.35)
  rise(fields[1], { opacity: 0, x: -38 }, { opacity: 1, x: 0 }, 1.53)
  rise(ends[0], { scale: 0 }, { scale: 1, duration: 0.35, ease: 'back.out(2)' }, 1.65)
  rise(line, { scaleY: 0, transformOrigin: '50% 0' }, { scaleY: 1, duration: 0.4, ease: 'power1.inOut' }, 1.85)
  rise(ends[1], { scale: 0 }, { scale: 1, duration: 0.35, ease: 'back.out(2)' }, 2.2)
  rise(swap, { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1 }, 1.9)
  rise(kinds, { opacity: 0, y: 16 }, { opacity: 1, y: 0 }, 2.15)
  rise(go, { opacity: 0, y: 18, scale: 0.93 }, { opacity: 1, y: 0, scale: 1 }, 2.4)
  tl.call(() => {
    go.classList.remove('lit')
    void go.offsetWidth
    go.classList.add('lit')
  }, null, 2.65)
  tl.timeScale(1.55)
  return tl
}
