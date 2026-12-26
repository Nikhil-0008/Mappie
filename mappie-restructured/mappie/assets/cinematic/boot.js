// Runs before first paint so the landing overlay covers the app without a flash.
// If the cinematic modules never start, the overlay is removed and Mappie stays usable.
;(() => {
  if (new URLSearchParams(location.search).get('cinematic') === 'off') return
  const root = document.documentElement
  const state = (window.mappieBoot = { ready: false, skip: false, released: false })
  root.classList.add('cine-on')
  state.release = () => {
    state.released = true
    root.classList.remove('cine-on')
    const app = document.querySelector('main')
    if (app) app.inert = false
  }
  // Without its stylesheet the overlay would sit unstyled on top of the app.
  document.querySelector('link[href*="cinematic.css"]')?.addEventListener('error', () => {
    state.release()
    document.addEventListener('DOMContentLoaded', () => document.getElementById('cine')?.remove())
  })
  // Skip must work even while the 3D modules are still loading. Once they are
  // running main.js owns the button: a flag set here would outlive this visit
  // and cut the next intro short.
  document.addEventListener('click', (event) => {
    if (!state.ready && event.target.closest?.('[data-cine-skip]')) state.skip = true
  })
  window.addEventListener('load', () => setTimeout(() => state.ready || state.release(), 2500))
  setTimeout(() => state.ready || state.release(), 9000)
})()
