// Dark and light themes. Loaded before first paint, so it is a plain script.
// Dark is the default; a theme the rider picks is remembered in this browser.
;(() => {
  const KEY = 'mappie-theme'
  const root = document.documentElement
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  // Street-map colours in the dark theme. Keys are the colours app.js draws with.
  const DARK_MAP = {
    // ground, land use and water
    '#eaecf3': '#0a1a22',
    '#e9ece8': '#0a1a22',
    '#42c686a8': '#1a6b4866',
    '#a8deaf': '#10342b',
    '#9fe3bc': '#113a2f',
    '#50c780aa': '#1d7a4c80',
    '#ade7cb': '#113a2f',
    '#4ecc83aa': '#1d7a4c80',
    '#b4e8c7': '#123b30',
    '#e6e6ee': '#141f31',
    '#f7e4e5': '#291c25',
    '#e9e9e6': '#132129',
    '#d9e9d9': '#132b24',
    '#1388ed': '#1267b5',
    '#91cef0': '#14486a',
    '#0986e9': '#0f6fc0',
    '#63b9ec': '#1a5f8a',
    '#96cdf6': '#0c3452',
    '#d7dcdf': '#1d3038',
    '#dfe1df': '#152a32',
    '#a6a8ba': '#4f6975',
    // roads and rail
    '#d4d7d3': '#051218',
    '#fff1c7': '#4f7063',
    '#fff5d8': '#3f594f',
    '#ffffff': '#2b4852',
    '#c6cbcd': '#2d424a',
    '#f8f9f9': '#0a1a22',
    '#c4ccda': '#2c4054',
    '#314f59': '#9cc3cc',
    // labels and their halos
    '#2679ab': '#72c2f0',
    '#268354': '#66d9a3',
    '#4971ab': '#93b9f2',
    '#8c60aa': '#cba6e8',
    '#76818b': '#93abae',
    '#657081': '#a2bdbb',
    '#425165': '#dbf0ea',
    '#a8d9f4': '#062434',
    '#ffffffdf': '#04121ae6',
    '#fff6d9': '#2e2b17',
    '#dfbb76': '#8c7737',
    '#836734': '#efd993',
    // 3D view
    '#b6dfbd': '#123a2e',
    '#61cb90': '#1d6b47',
    '#a3dbac': '#11352b',
    '#aee2bc': '#133b30',
    '#42aceb': '#17699c',
    '#87cbed': '#103b58',
    '#74beea': '#1e5c82',
    '#fff': '#2b4852',
    '#fff4cb': '#4f7063',
    '#e9eceb': '#1c353d',
    '#ccd6d9': '#27464f',
    '#9cacba': '#385b6d',
    '#344d60': '#d3ebe4',
  }

  const stored = () => {
    try {
      return localStorage.getItem(KEY)
    } catch {
      return null
    }
  }
  let theme = stored() === 'light' ? 'light' : 'dark'
  const buttons = new Set()

  function paintChrome() {
    root.dataset.theme = theme
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#04121d' : '#f1faf6')
    for (const button of buttons) {
      const next = theme === 'dark' ? 'light' : 'dark'
      button.setAttribute('aria-pressed', String(theme === 'light'))
      button.setAttribute('aria-label', `Switch to ${next} theme`)
      button.title = `Switch to ${next} theme`
    }
  }

  function apply(next) {
    theme = next
    paintChrome()
    window.dispatchEvent(new CustomEvent('mappie:theme', { detail: theme }))
  }

  // The new theme grows as a circle out of the button that was pressed.
  function set(next, origin) {
    if (next === theme) return
    try {
      localStorage.setItem(KEY, next)
    } catch {
      /* private windows may refuse; the choice then lasts for this page only */
    }
    if (reduced.matches) return apply(next)
    if (!document.startViewTransition || !origin) {
      root.classList.add('theme-fading')
      apply(next)
      setTimeout(() => root.classList.remove('theme-fading'), 500)
      return
    }
    const box = origin.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    root.classList.add('theme-switching')
    const change = document.startViewTransition(() => apply(next))
    change.ready
      .then(() =>
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
          { duration: 650, easing: 'cubic-bezier(0.6, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
        ),
      )
      .catch(() => {})
    change.finished.finally(() => root.classList.remove('theme-switching'))
  }

  const ICON =
    '<svg class="sunmoon" viewBox="0 0 24 24" aria-hidden="true">' +
    '<mask id="ID"><rect x="0" y="0" width="24" height="24" fill="#fff"/><circle class="bite" cx="24" cy="6" r="6" fill="#000"/></mask>' +
    '<circle class="disc" cx="12" cy="12" r="5" mask="url(#ID)"/>' +
    '<g class="rays"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g>' +
    '</svg>'

  function toggle(id, className) {
    const button = document.createElement('button')
    button.type = 'button'
    button.id = id
    button.className = 'theme-toggle ' + className
    button.innerHTML = ICON.replaceAll('ID', id + 'Mask')
    button.addEventListener('click', () => set(theme === 'dark' ? 'light' : 'dark', button))
    buttons.add(button)
    return button
  }

  window.mappieTheme = {
    get: () => theme,
    set,
    // Colour of a street-map feature in the current theme.
    map: (color) => (theme === 'dark' && DARK_MAP[color]) || color,
    tiles: () => (theme === 'dark' ? 'dark_all' : 'light_all'),
  }
  paintChrome()

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('tools')?.prepend(toggle('themeToggle', 'floating'))
    document.querySelector('#cine .cine-bar div')?.prepend(toggle('cineTheme', ''))
    paintChrome()
  })
})()
