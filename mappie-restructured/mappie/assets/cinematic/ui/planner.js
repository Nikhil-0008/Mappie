// The landing route panel. Places and search come from app.js through window.mappieBridge.
import { bearing, compass, straightKm } from '../geo.js?v=4'

const PIN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>'

export function createPlanner(form, { onPlaces, onSubmit, onPick }) {
  const $ = (selector) => form.querySelector(selector)
  const inputs = [$('#cineFrom'), $('#cineTo')]
  const list = $('#cineList')
  const note = $('#cineNote')
  const go = $('.cine-go')
  const goLabel = $('.cine-go span')
  const gps = $('#cineGps')
  const preview = $('#cinePreview')
  const chosen = [null, null]
  let active = -1
  let items = []
  let highlighted = -1
  let timer = 0
  let job = 0
  let busy = false
  // Set while focus is moved for the user, so no list opens over the button.
  let quiet = false

  const bridge = () => window.mappieBridge

  function say(text = '', tone = '') {
    note.textContent = text
    note.dataset.tone = tone
  }

  function summary() {
    const [from, to] = chosen
    preview.hidden = !(from && to)
    if (!from || !to) return
    const km = straightKm(from.pt, to.pt)
    const degrees = bearing(from.pt, to.pt)
    preview.querySelector('i').style.rotate = degrees + 'deg'
    preview.querySelector('strong').textContent =
      (km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString('en-IN')) +
      ' km ' +
      compass(degrees) +
      ', straight line'
  }

  function changed() {
    summary()
    onPlaces([...chosen])
  }

  function close() {
    clearTimeout(timer)
    job++
    list.hidden = true
    highlighted = -1
    inputs.forEach((input) => {
      input.setAttribute('aria-expanded', 'false')
      input.removeAttribute('aria-activedescendant')
    })
    active = -1
  }

  async function useHere(which) {
    close()
    const api = bridge()
    if (!api) return say('The route planner has not loaded. Refresh the page.', 'error')
    gps.classList.add('busy')
    say('Finding your location…')
    try {
      const place = await api.currentPlace()
      choose(place, which)
      if (place.accuracy > 500)
        say('Only accurate to about ' + Math.round(place.accuracy) + ' m. Check this point.', 'error')
    } catch (error) {
      say(
        error.code === 1
          ? 'Location permission is off. Type a place or choose it on the map.'
          : error.message + ' Type a place or choose it on the map.',
        'error',
      )
    } finally {
      gps.classList.remove('busy')
    }
  }

  function choose(place, which) {
    if (place.action === 'here') return useHere(which)
    if (place.action === 'pick') {
      close()
      return onPick?.(which, [...chosen])
    }
    chosen[which] = place
    inputs[which].value = place.name
    inputs[which].removeAttribute('aria-invalid')
    close()
    say()
    changed()
    const other = 1 - which
    if (!chosen[other]) {
      quiet = true
      inputs[other].focus()
      quiet = false
    }
    else go.focus({ preventScroll: true })
  }

  function highlight(index) {
    highlighted = index
    ;[...list.querySelectorAll('[role=option]')].forEach((option, i) => {
      option.setAttribute('aria-selected', String(i === index))
      if (i !== index) return
      option.scrollIntoView({ block: 'nearest' })
      inputs[active].setAttribute('aria-activedescendant', option.id)
    })
  }

  function show(places, status = '') {
    if (active < 0) return
    // Current location and map selection are offered for both ends.
    if (!inputs[active].value.trim())
      places = [
        { action: 'here', name: 'Use my current location', desc: 'Asks your browser for permission' },
        { action: 'pick', name: 'Choose on map', desc: 'Tap the exact point' },
        ...places,
      ]
    items = places
    highlighted = -1
    list.textContent = ''
    places.forEach((place, i) => {
      const option = document.createElement('div')
      option.id = 'cineOption' + i
      option.role = 'option'
      if (place.action) option.className = 'cine-action'
      option.setAttribute('aria-selected', 'false')
      option.innerHTML = PIN + '<span><b></b><small></small></span>'
      option.querySelector('b').textContent = place.name
      option.querySelector('small').textContent = place.desc || ''
      option.onclick = () => choose(place, active)
      list.append(option)
    })
    if (status) {
      const line = document.createElement('p')
      line.textContent = status
      list.append(line)
    }
    list.hidden = !list.childElementCount
    list.dataset.field = String(active)
    inputs[active].setAttribute('aria-expanded', String(!list.hidden))
  }

  function known(text) {
    const api = bridge()
    if (!api) return []
    const coords = api.parseCoords(text)
    if (coords) return [coords]
    const needle = text.trim().toLowerCase()
    return api.places
      .filter((p) => p.name.toLowerCase().includes(needle))
      .slice(0, needle ? 4 : 5)
  }

  // A built-in place typed out in full, or coordinates.
  function exactly(value) {
    const text = value.trim().toLowerCase()
    if (!text) return undefined
    return known(text).find((p) => p.name.toLowerCase() === text || bridge()?.parseCoords(text))
  }

  function query(text) {
    const api = bridge()
    clearTimeout(timer)
    const current = ++job
    if (!api) return show([], 'Search is still starting. Try again in a moment.')
    const local = known(text)
    if (api.parseCoords(text) || text.trim().length < 3) {
      show(local, local.length ? '' : 'Keep typing a place name.')
      return
    }
    show(local, 'Looking up places…')
    timer = setTimeout(async () => {
      try {
        const online = await api.search(text)
        if (current !== job) return
        const names = new Set(local.map((p) => p.name.toLowerCase()))
        const all = [...local, ...online.filter((p) => !names.has(p.name.toLowerCase()))].slice(0, 7)
        show(all, all.length ? '' : 'No results. Try a nearby landmark or coordinates.')
      } catch {
        if (current === job)
          show(local, 'Online search is unavailable. Try coordinates, like 17.41963, 78.4485.')
      }
    }, 500)
  }

  inputs.forEach((input, i) => {
    input.addEventListener('focus', () => {
      active = i
      input.select()
      if (!chosen[i] && !quiet) query(input.value)
    })
    input.addEventListener('input', () => {
      active = i
      input.removeAttribute('aria-invalid')
      say()
      if (chosen[i]) {
        chosen[i] = null
        changed()
      }
      query(input.value)
    })
    input.addEventListener('click', () => {
      active = i
      if (!chosen[i] && list.hidden) query(input.value)
    })
    input.addEventListener('blur', () => {
      if (active === i) close()
    })
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (list.hidden) {
          active = i
          query(input.value)
          return
        }
        if (!items.length) return
        const step = event.key === 'ArrowDown' ? 1 : -1
        highlight((highlighted + step + items.length) % items.length)
      } else if (event.key === 'Enter') {
        if (!list.hidden && highlighted >= 0) {
          // Picking a suggestion is not the same as asking for routes.
          event.preventDefault()
          choose(items[highlighted], i)
          return
        }
        if (chosen[i]) return // the form submits
        const exact = exactly(input.value)
        if (exact) {
          event.preventDefault()
          const ready = chosen[1 - i] || exactly(inputs[1 - i].value)
          choose(exact, i)
          if (ready) form.requestSubmit()
        } else if (!list.hidden && items.length) {
          event.preventDefault()
          const first = items.find((p) => !p.action)
          if (first) choose(first, i)
        }
      } else if (event.key === 'Escape' && !list.hidden) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    })
  })
  // Keep focus in the field while the pointer is on a suggestion.
  list.addEventListener('pointerdown', (event) => event.preventDefault())

  $('#cineSwap').addEventListener('click', () => {
    close()
    chosen.reverse()
    const values = inputs.map((input) => input.value)
    inputs[0].value = values[1]
    inputs[1].value = values[0]
    form.classList.remove('swapping')
    void form.offsetWidth
    form.classList.add('swapping')
    changed()
  })

  gps.addEventListener('click', () => useHere(0))

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (busy) return
    close()
    if (!bridge()) return say('The route planner has not loaded. Refresh the page.', 'error')
    // Accept an exact built-in name or coordinates without an extra click.
    inputs.forEach((input, i) => {
      if (chosen[i]) return
      const exact = exactly(input.value)
      if (exact) {
        chosen[i] = exact
        input.value = exact.name
      }
    })
    changed()
    const missing = chosen.findIndex((place) => !place)
    if (missing >= 0) {
      const what = missing ? 'destination' : 'source'
      say(
        inputs[missing].value.trim()
          ? `Pick your ${what} from the suggestions.`
          : `Enter a ${what} to continue.`,
        'error',
      )
      inputs[missing].setAttribute('aria-invalid', 'true')
      inputs[missing].focus()
      return
    }
    if (straightKm(chosen[0].pt, chosen[1].pt) < 0.05)
      return say('Source and destination are the same place.', 'error')
    onSubmit(chosen[0], chosen[1], Number(new FormData(form).get('cineKind')))
  })

  return {
    say,
    close,
    places: () => [...chosen],
    setBusy(value) {
      busy = value
      form.classList.toggle('busy', value)
      form.setAttribute('aria-busy', String(value))
      go.disabled = value
      goLabel.textContent = value ? 'Calculating routes' : 'Explore Routes'
    },
    setPlaces(places) {
      places.forEach((place, i) => {
        chosen[i] = place || null
        inputs[i].value = place?.name || ''
      })
      say()
      changed()
    },
    setKind(kind) {
      const radio = form.querySelector(`input[name=cineKind][value="${kind}"]`)
      if (radio) radio.checked = true
    },
  }
}
