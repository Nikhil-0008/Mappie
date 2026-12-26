// Whole-interface translation. English strings stay the source of truth in the page;
// this swaps them for the chosen language as they appear, and back again.
// The dictionary (i18n-data.js) is machine translated: have a native speaker review it.
;(() => {
  const data = window.MAPPIE_I18N || {}
  const ATTRS = ['title', 'placeholder', 'aria-label']
  const originals = new WeakMap()
  const NUMBER = /\d+(?:[.,:]\d+)*/g

  let code = 'en'
  try {
    code = String(JSON.parse(localStorage.getItem('mappie-language')) || 'en-IN').slice(0, 2)
  } catch {}

  const templates = {}
  function patterns(lang) {
    // Keys holding {x} match text with a name in the middle, such as a place.
    return (templates[lang] ||= Object.entries(data[lang] || {})
      .filter(([key]) => key.includes('{x}'))
      .map(([key, value]) => {
        const source = key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace('\\{x\\}', '{x}').replace('{x}', '(.+?)')
        return [new RegExp('^' + source + '$'), value]
      }))
  }

  function translate(text, lang = code) {
    const table = data[lang]
    if (!table) return text
    const plain = String(text).replace(/\s+/g, ' ').trim()
    if (!/[A-Za-z]{2}/.test(plain)) return text
    const numbers = []
    const key = plain.replace(NUMBER, (n) => (numbers.push(n), '#'))
    let out = table[key]
    if (!out)
      for (const [pattern, value] of patterns(lang)) {
        const found = pattern.exec(key)
        if (found) {
          out = value.replace('{x}', table[found[1]] || found[1])
          break
        }
      }
    if (!out) return text
    let i = 0
    out = out.replace(/#/g, () => numbers[i++] ?? '')
    return /^\s*/.exec(text)[0] + out + /\s*$/.exec(text)[0]
  }

  const skipped = (element) => !element || element.closest('[data-no-i18n],script,style,#cineTitle,textarea')

  // Remember the English source so switching back, or to a third language, is exact.
  function apply(holder, slot, value, write) {
    let slots = originals.get(holder)
    if (!slots) originals.set(holder, (slots = {}))
    let record = slots[slot]
    if (!record || record.shown !== value) record = slots[slot] = { source: value, shown: value }
    const next = code === 'en' ? record.source : translate(record.source)
    if (next !== value) {
      record.shown = next
      write(next)
    }
  }
  const textNode = (node) => {
    if (!skipped(node.parentElement) && node.nodeValue.trim())
      apply(node, 'text', node.nodeValue, (v) => (node.nodeValue = v))
  }
  const attributes = (element) => {
    if (skipped(element)) return
    for (const name of ATTRS)
      if (element.hasAttribute(name))
        apply(element, name, element.getAttribute(name), (v) => element.setAttribute(name, v))
  }
  function walk(node) {
    if (node.nodeType === 3) return textNode(node)
    if (node.nodeType !== 1) return
    attributes(node)
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const item = walker.currentNode
      item.nodeType === 3 ? textNode(item) : attributes(item)
    }
  }

  // The landing heading is one sentence split into animated words.
  let headline = null
  function heading() {
    const words = [...document.querySelectorAll('#cineTitle span')]
    if (!words.length) return
    headline ||= words.map((w) => w.textContent)
    const whole = headline.join(' ')
    const out = code === 'en' ? whole : translate(whole)
    const parts = out === whole ? headline : out.split(' ')
    const size = Math.ceil(parts.length / words.length)
    words.forEach((w, i) => (w.textContent = parts.slice(i * size, (i + 1) * size).join(' ')))
  }

  function refresh() {
    document.documentElement.lang = code === 'en' ? 'en-IN' : code + '-IN'
    heading()
    walk(document.body)
    const pill = document.getElementById('mLanding')
    if (pill) pill.value = code + '-IN'
  }

  new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'childList') change.addedNodes.forEach(walk)
      else if (change.type === 'characterData') textNode(change.target)
      else attributes(change.target)
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  })

  window.addEventListener('mappie:language', (event) => {
    code = event.detail.slice(0, 2)
    refresh()
  })

  // A language picker on the landing screen, sharing the app's one language setting.
  function picker() {
    const bar = document.querySelector('.cine-bar')
    const bridge = window.mappieBridge
    if (!bar || !bridge || document.getElementById('mLanding')) return
    const select = document.createElement('select')
    select.id = 'mLanding'
    select.setAttribute('aria-label', 'Language')
    select.setAttribute('data-no-i18n', '')
    for (const [value, name] of bridge.languages()) select.add(new Option(name, value))
    select.value = code + '-IN'
    select.onchange = () => bridge.setLanguage(select.value)
    bar.prepend(select)
  }
  if (window.mappieBridge) picker()
  else window.addEventListener('mappie:ready', picker, { once: true })

  window.mappieI18n = { t: (text) => (code === 'en' ? text : translate(text)), refresh }
  refresh()
})()
