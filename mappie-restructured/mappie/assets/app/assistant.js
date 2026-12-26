// One assistant engine behind the Ask Mappie panel, the floating bot and "Hey Mappie".
// App data and actions come only from window.mappieBridge.
;(() => {
  const HELLO = "Hey! 👋 This is Mappie, your ride partner."
  const NO_LOCATION =
    'Hey! This is Mappie, your ride partner. Enable your location so I can help you explore nearby places.'
  const WAKE_REPLY = "Hey! I'm listening. How can I help you?"
  // Common transcriptions of "Hey Mappie".
  const WAKE =
    /(?:\b(?:hey|hi|hay|hai|hello|okay|ok)\b[\s,!.]*(?:mappie|mappy|mapi|mappi|maapi|mapee|mapy|map ?pea?|map e|mafi|nappy)\b)|(?:(?:हे|हेय|हाय)\s*(?:मैप|मेप|मॅप)\S*)|(?:(?:హే|హేయ్|హాయ్)\s*(?:మ్యాప|మాప|మ్యాపీ)\S*)|(?:(?:ஹே|ஹேய்)\s*(?:மேப்|மாப்)\S*)/i

  const t = (s) => window.mappieI18n?.t(s) ?? s
  const bridge = () => window.mappieBridge
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition

  const icon = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'
  const I = {
    mic: icon('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
    send: icon('<path d="m4 12 16-8-6 16-3-7-7-1Z"/>'),
    stop: icon('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
    sound: icon('<path d="M4 9h4l5-4v14l-5-4H4ZM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11"/>'),
    mute: icon('<path d="M4 9h4l5-4v14l-5-4H4ZM17 9l5 6M22 9l-5 6"/>'),
    clear: icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
    min: icon('<path d="M5 12h14"/>'),
    close: icon('<path d="m6 6 12 12M18 6 6 18"/>'),
    grow: icon('<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>'),
  }
  // Mappie's companion: a rounded emerald globe with a visor, eyes and a pin antenna.
  const BOT =
    '<svg class="mbot" viewBox="0 0 64 64" aria-hidden="true">' +
    '<g class="bob">' +
    '<g class="antenna"><path d="M32 13V7" stroke="#38cf94" stroke-width="2.4" stroke-linecap="round"/><path d="M32 1.500c-2.600 0-4.400 1.900-4.400 4.200 0 2.800 4.400 6 4.400 6s4.400-3.200 4.400-6c0-2.300-1.800-4.200-4.400-4.200Z" fill="#8ff0c8"/></g>' +
    '<g class="arm"><path d="M52 40c6-1 8-6 8-10" fill="none" stroke="#0baf83" stroke-width="5" stroke-linecap="round"/><circle cx="60" cy="29" r="3.600" fill="#8ff0c8"/></g>' +
    '<path d="M12 40c-6 1-7 5-7 8" fill="none" stroke="#0baf83" stroke-width="5" stroke-linecap="round"/>' +
    '<circle cx="32" cy="36" r="23" fill="#0baf83"/>' +
    '<path d="M11 30c8-9 34-9 42 0M14 51c9 6 27 6 36 0" fill="none" stroke="#8ff0c8" stroke-opacity=".55" stroke-width="1.600"/>' +
    '<rect x="15" y="25" width="34" height="23" rx="11.500" fill="#052a24"/>' +
    '<g class="eyes" fill="#c9fff0"><ellipse cx="25" cy="35" rx="3.800" ry="5"/><ellipse cx="39" cy="35" rx="3.800" ry="5"/></g>' +
    '<path class="mouth" d="M27 43q5 3 10 0" fill="none" stroke="#c9fff0" stroke-width="2" stroke-linecap="round"/>' +
    '</g></svg>'

  let history = []
  let muted = localStorage.getItem('mappie-bot-muted') === '1'
  let busy = false
  let greeted = false
  let audio = null
  let speechJob = 0
  let recorder = null
  let listener = null
  let wake = false
  let wakeRec = null
  let wakeTimer = 0
  let resting = 0

  // ---------- Elements ----------
  const root = document.createElement('div')
  root.id = 'mAssistRoot'
  root.innerHTML =
    '<button type="button" id="mBot" data-state="idle" aria-label="Open the Mappie companion" title="Mappie">' +
    BOT +
    '</button>' +
    '<section id="mAssist" role="dialog" aria-label="Ask Mappie" hidden>' +
    '<header><span class="avatar">' + BOT + '</span><div class="who"><strong>Ask Mappie</strong><small id="mStatus" role="status">Your ride partner</small></div>' +
    '<button type="button" id="mMute" aria-pressed="false" aria-label="Mute voice replies" title="Mute voice replies">' + I.sound + '</button>' +
    '<button type="button" id="mClear" aria-label="Clear conversation" title="Clear conversation">' + I.clear + '</button>' +
    '<button type="button" id="mGrow" aria-label="Expand" title="Expand">' + I.grow + '</button>' +
    '<button type="button" id="mMin" aria-label="Minimize" title="Minimize">' + I.min + '</button>' +
    '<button type="button" id="mClose" aria-label="Close" title="Close">' + I.close + '</button></header>' +
    '<label class="wakeRow"><span><b>Hey Mappie</b><small id="mWakeNote">Hands-free wake phrase is off</small></span><input type="checkbox" id="mWake" role="switch"></label>' +
    '<div id="mLog" role="log" aria-live="polite"></div>' +
    '<div id="mActivity" hidden><span class="bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><em></em><button type="button" id="mStop">' + I.stop + '<span>Stop speaking</span></button></div>' +
    '<div class="chips">' +
    ['Where am I?', 'Nearest hospital', 'Compare my routes', 'Weather at my destination', 'How do I use Mappie?']
      .map((q) => '<button type="button" data-ask="' + q + '">' + q + '</button>')
      .join('') +
    '</div>' +
    '<form id="mForm"><button type="button" id="mMic" aria-label="Speak" title="Speak">' + I.mic + '</button>' +
    '<input id="mText" maxlength="600" autocomplete="off" aria-label="Message Mappie" placeholder="Ask Mappie anything about your ride">' +
    '<button type="submit" id="mSend" aria-label="Send" title="Send">' + I.send + '</button></form>' +
    '</section>'
  document.body.append(root)
  const $ = (id) => root.querySelector('#' + id)
  const panel = $('mAssist'), log = $('mLog'), bot = $('mBot'), input = $('mText')

  function state(name, note) {
    clearTimeout(resting)
    bot.dataset.state = panel.dataset.state = name
    const notes = { listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' }
    $('mStatus').textContent = note || notes[name] || 'Your ride partner'
    $('mActivity').hidden = !notes[name]
    $('mActivity').querySelector('em').textContent = notes[name] || ''
    $('mStop').hidden = name !== 'speaking'
    $('mMic').classList.toggle('on', name === 'listening')
    if (name === 'success' || name === 'error' || name === 'greeting')
      resting = setTimeout(() => state('idle'), 2600)
  }

  // ---------- Conversation view ----------
  function say(text, who = 'bot', { buttons = [], free = false } = {}) {
    const bubble = document.createElement('div')
    bubble.className = 'msg ' + who
    const p = document.createElement('p')
    // Replies written by the model or the rider are already in their language.
    if (free || who === 'user') p.setAttribute('data-no-i18n', '')
    p.textContent = text
    bubble.append(p)
    if (who === 'bot') {
      const replay = document.createElement('button')
      replay.type = 'button'
      replay.className = 'replay'
      replay.setAttribute('aria-label', 'Play this reply')
      replay.title = 'Play this reply'
      replay.innerHTML = I.sound
      replay.onclick = () => speak(p.textContent, true)
      bubble.append(replay)
    }
    if (buttons.length) {
      const row = document.createElement('div')
      row.className = 'row'
      buttons.forEach(([label, run, primary]) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = label
        if (primary) b.className = 'primary'
        b.onclick = () => {
          row.remove()
          run()
        }
        row.append(b)
      })
      bubble.append(row)
    }
    log.append(bubble)
    while (log.childElementCount > 60) log.firstElementChild.remove()
    log.scrollTop = log.scrollHeight
    return bubble
  }

  // ---------- Voice output ----------
  function hush() {
    speechJob++
    if (audio) {
      audio.pause()
      URL.revokeObjectURL(audio.src)
      audio = null
    }
    if (bot.dataset.state === 'speaking') state('idle')
  }
  function stopSpeaking() {
    hush()
    bridge()?.stopSpeech()
  }
  function finishedSpeaking(job) {
    if (job !== speechJob) return
    state('idle')
    resumeWake()
  }
  async function speak(text, asked = false) {
    stopSpeaking()
    if (muted && !asked) return false
    const spoken = String(text).replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').trim().slice(0, 700)
    if (!spoken) return false
    const job = speechJob
    const language = bridge()?.lang() || 'en-IN'
    pauseWake()
    state('speaking')
    try {
      const res = await fetch('/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: spoken, language }),
        signal: AbortSignal.timeout(9000),
      })
      if (!res.ok) throw Error('voice ' + res.status)
      const blob = await res.blob()
      if (job !== speechJob) return false
      audio = new Audio(URL.createObjectURL(blob))
      await new Promise((resolve, reject) => {
        audio.onended = audio.onpause = resolve
        audio.onerror = reject
        audio.play().catch(reject)
      })
    } catch (error) {
      if (job !== speechJob) return false
      if (error?.name === 'NotAllowedError') {
        state('idle', 'Tap the speaker to hear replies')
        resumeWake()
        return false
      }
      // The device voice keeps replies audible when the voice service fails.
      if (window.speechSynthesis) {
        await new Promise((resolve) => {
          const u = new SpeechSynthesisUtterance(spoken)
          u.lang = language
          u.onend = u.onerror = resolve
          window.speechSynthesis.speak(u)
          setTimeout(resolve, 20000)
        })
      }
    }
    finishedSpeaking(job)
    return job === speechJob
  }

  // ---------- Voice input ----------
  function stopListening(discard) {
    if (recorder) {
      recorder.discard ||= discard
      if (recorder.rec.state === 'recording') recorder.rec.stop()
    }
    if (listener) {
      const l = listener
      listener = null
      l.abort()
      state('idle')
    }
  }
  function micProblem(error) {
    state('error')
    say(
      error?.name === 'NotAllowedError' || error === 'not-allowed'
        ? 'Microphone permission is off. Allow it in your browser, or type your question.'
        : 'The microphone is not available. You can type your question instead.',
    )
    resumeWake()
  }
  // Record until the rider pauses, then transcribe with the configured voice service.
  async function record() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    })
    const rec = new MediaRecorder(stream)
    const chunks = []
    const current = (recorder = { rec, discard: false, heard: false })
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    context.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    const started = performance.now()
    let quiet = started
    const meter = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
      const now = performance.now()
      if (level > 0.018) {
        current.heard = true
        quiet = now
      }
      if ((current.heard && now - quiet > 1400) || (!current.heard && now - started > 6000) || now - started > 12000)
        rec.state === 'recording' && rec.stop()
    }, 120)
    return new Promise((resolve) => {
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      rec.onstop = () => {
        clearInterval(meter)
        context.close()
        stream.getTracks().forEach((track) => track.stop())
        if (recorder === current) recorder = null
        resolve(current.discard ? null : { heard: current.heard, blob: new Blob(chunks, { type: rec.mimeType }) })
      }
      rec.start()
    })
  }
  async function listen() {
    if (recorder || listener) return stopListening(false)
    stopSpeaking()
    pauseWake()
    bridge()?.stopHands?.()
    const services = bridge()?.services() || {}
    if (services.speech && window.MediaRecorder && navigator.mediaDevices?.getUserMedia) {
      let clip
      try {
        state('listening')
        clip = await record()
      } catch (error) {
        return micProblem(error)
      }
      if (!clip) return state('idle'), resumeWake()
      if (!clip.heard) {
        state('idle', 'I did not hear anything')
        return resumeWake()
      }
      state('thinking', 'Transcribing…')
      try {
        const form = new FormData()
        const language = bridge().lang()
        form.set('language', language === 'en-IN' ? 'unknown' : language)
        const type = clip.blob.type
        form.set('file', new Blob([clip.blob], { type: type.split(';')[0] }),
          'voice.' + (type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm'))
        const res = await fetch('/voice/listen', { method: 'POST', body: form, signal: AbortSignal.timeout(20000) })
        if (!res.ok) throw Error()
        const { transcript } = await res.json()
        if (!transcript?.trim()) throw Error()
        return send(transcript.trim())
      } catch {
        state('error')
        say('I could not transcribe that. Please try again or type your question.')
        return resumeWake()
      }
    }
    if (!Recognition) {
      say('Voice input is not supported in this browser. You can type your question.')
      return resumeWake()
    }
    const l = (listener = new Recognition())
    l.lang = bridge()?.lang() || 'en-IN'
    state('listening')
    l.onresult = (e) => {
      listener = null
      send(e.results[0][0].transcript)
    }
    l.onerror = (e) => {
      listener = null
      e.error === 'no-speech' ? state('idle') : micProblem(e.error)
    }
    l.onend = () => {
      if (listener !== l) return
      listener = null
      state('idle')
      resumeWake()
    }
    l.start()
  }

  // ---------- "Hey Mappie" ----------
  function wakeNote(text) {
    $('mWakeNote').textContent = text
    $('mWake').checked = wake
    bot.classList.toggle('waiting', wake)
  }
  function pauseWake() {
    clearTimeout(wakeTimer)
    if (!wakeRec) return
    const r = wakeRec
    wakeRec = null
    r.onend = r.onresult = r.onerror = null
    r.abort()
  }
  function resumeWake(delay = 500) {
    clearTimeout(wakeTimer)
    if (!wake) return
    wakeTimer = setTimeout(() => {
      // Never listen while Mappie talks, records or thinks, so it cannot wake itself.
      if (!wake || wakeRec || recorder || listener || busy || audio || document.hidden ||
          window.speechSynthesis?.speaking) return resumeWake(900)
      const r = (wakeRec = new Recognition())
      r.lang = 'en-IN'
      r.continuous = true
      r.interimResults = false
      r.maxAlternatives = 4
      r.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++)
          for (const option of e.results[i]) {
            const found = WAKE.exec(option.transcript)
            if (found) return woke(option.transcript.slice(found.index + found[0].length).replace(/^[\s,.!?]+/, ''))
          }
      }
      r.onerror = (e) => {
        if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error))
          setWake(false, 'Microphone permission is off')
        else if (e.error === 'network') setWake(false, 'Browser speech service is unreachable')
      }
      r.onend = () => {
        if (wakeRec !== r) return
        wakeRec = null
        resumeWake(400)
      }
      try {
        r.start()
      } catch {
        wakeRec = null
        resumeWake(1500)
      }
    }, delay)
  }
  async function woke(command) {
    pauseWake()
    open()
    if (command.length > 3) return send(command)
    say(t(WAKE_REPLY))
    await speak(t(WAKE_REPLY))
    pauseWake()
    listen()
  }
  function setWake(on, reason) {
    if (on && !Recognition) {
      wake = false
      return wakeNote('Not supported in this browser. Use the microphone button.')
    }
    wake = on
    if (on) {
      bridge()?.stopHands?.()
      wakeNote('Listening for "Hey Mappie" while this page is open')
      say('Say "Hey Mappie" while Mappie is open. Your browser’s speech service processes the microphone audio; nothing is heard once you close the page or switch this off.')
      resumeWake(100)
    } else {
      pauseWake()
      wakeNote(reason || 'Hands-free wake phrase is off')
    }
  }

  // ---------- Actions ----------
  const DATA = {
    find_places: (a) => bridge().findPlaces(a.category, a.near),
    get_conditions: (a) => bridge().conditions(a.at),
    get_traffic: () => bridge().traffic(),
  }
  async function act({ name, args = {} }) {
    if (name === 'set_destination' || name === 'set_start') {
      const which = name === 'set_destination' ? 1 : 0
      const place = await bridge().geocode(String(args.query || ''))
      if (!place) return say('I could not find that place. Try a nearby landmark.')
      say((which ? 'Set destination to ' : 'Set starting point to ') + place.name + (place.desc ? ', ' + place.desc : '') + '?', 'bot', {
        buttons: [
          ['Confirm', () => { bridge().setEnd(place, which); state('success'); say('Done. Planning your route.') }, true],
          ['Cancel', () => say('Okay, nothing changed.')],
        ],
      })
    } else if (name === 'report_hazard' && ['pothole', 'water', 'procession'].includes(args.type)) {
      say('Report ' + (args.type === 'water' ? 'waterlogging' : args.type) + ' at your current position?', 'bot', {
        buttons: [
          ['Confirm report', async () => say((await bridge().reportHazard(args.type)).text), true],
          ['Cancel', () => say('Okay, nothing reported.')],
        ],
      })
    } else if (name === 'show') bridge().show(args.panel)
  }

  // Used only when the online model cannot be reached: clear keywords, app data only.
  const PLACE_WORDS = {
    hospital: /\bhospitals?\b|अस्पताल|ఆసుపత్రి/i,
    pharmacy: /\b(pharmacy|medical shop|chemist)\b|दवा|మందుల/i,
    fuel: /\b(petrol|diesel|fuel|gas station)\b|पेट्रोल|పెట్రోల్/i,
    car_repair: /\b(car repair|mechanic|garage)\b/i,
    station: /\b(train|railway|metro) station\b|\bmetro\b/i,
    restaurant: /\b(restaurant|food|lunch|dinner)\b|खाना|భోజనం/i,
    water: /\bdrinking water\b|पीने का पानी|తాగునీరు/i,
    police: /\bpolice\b/i,
    atm: /\batm\b/i,
  }
  function localAction(q) {
    const category = Object.keys(PLACE_WORDS).find((k) => PLACE_WORDS[k].test(q))
    const at = /\bdestination\b/i.test(q) ? 'destination' : 'me'
    if (category) return { name: 'find_places', args: { category, near: /\broute\b|\bway\b/i.test(q) ? 'route' : at } }
    if (/\b(weather|rain(ing|y)?|temperature|aqi|air quality|pollution)\b|मौसम|వాతావరణ/i.test(q))
      return { name: 'get_conditions', args: { at } }
    if (/\btraffic\b|ट्रैफिक|ట్రాఫిక్/i.test(q)) return { name: 'get_traffic', args: {} }
    return null
  }
  function localAnswer(q, result) {
    const c = bridge().context()
    if (result?.places)
      return result.places.length
        ? result.places.slice(0, 3).map((p) => p.name + (p.straightLineM != null ? ' · ' + p.straightLineM + ' m' : '')).join('\n')
        : 'I found none in the available map data.'
    if (result?.temperatureC != null || result?.usAqi != null)
      return [result.temperatureC != null && result.temperatureC + '°C ' + (result.weather || ''),
        result.rainChanceNext3h != null && 'Rain chance ' + result.rainChanceNext3h + '%',
        result.usAqi != null && 'AQI ' + result.usAqi + ' (' + result.aqiCategory + ')'].filter(Boolean).join(' · ')
    if (result?.error) return result.error
    if (/where am i|मैं कहाँ|నేను ఎక్కడ/i.test(q))
      return c.location ? 'You are near ' + (c.location.name || c.location.lat + ', ' + c.location.lon) + '.' : 'Your location is not available yet.'
    if (/\b(route|eco|normal|fastest|how long|distance|far|compare)\b/i.test(q) && c.routes)
      return 'Normal: ' + c.routes.normal.km + ' km, ' + c.routes.normal.minutes + ' min\nEco: ' + c.routes.eco.km + ' km, ' + c.routes.eco.minutes + ' min'
    return 'The online assistant is unavailable right now. I can still show your location, routes, nearby places, traffic and weather.'
  }

  // ---------- The engine ----------
  async function chat() {
    const res = await fetch('/ask_assistant/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: bridge().langName(), context: bridge().context(), messages: history.slice(-12) }),
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) throw Object.assign(Error('chat'), { status: res.status })
    return res.json()
  }
  async function send(text) {
    text = String(text || '').trim().slice(0, 600)
    if (!text || busy) return
    if (!bridge()) return say('Mappie is still starting. Try again in a moment.')
    busy = true
    stopSpeaking()
    pauseWake()
    open()
    say(text, 'user')
    input.value = ''
    state('thinking')
    const epoch = history
    history.push({ role: 'user', content: text })
    let reply = '', action = null, free = true
    try {
      let answer = await chat()
      if (answer.action && DATA[answer.action.name]) {
        const result = await DATA[answer.action.name](answer.action.args || {})
        history.push({ role: 'assistant', content: JSON.stringify(answer) })
        history.push({ role: 'user', content: 'TOOL RESULT: ' + JSON.stringify(result).slice(0, 4000) })
        answer = await chat()
        if (answer.action && DATA[answer.action.name]) answer.action = null
      }
      reply = answer.say
      action = answer.action
      history.push({ role: 'assistant', content: JSON.stringify({ say: reply, action }) })
    } catch (error) {
      free = false
      try {
        const wanted = localAction(text)
        const result = wanted && (await DATA[wanted.name](wanted.args))
        reply = localAnswer(text, result)
      } catch {
        reply = 'I could not get that information right now. Please try again.'
      }
      if (error.status === 429) reply = 'Too many questions at once. Wait a minute and try again.'
      history.push({ role: 'assistant', content: reply })
    }
    busy = false
    if (epoch !== history) return
    state(free ? 'success' : 'error')
    if (reply) say(reply, 'bot', { free })
    if (action) await act(action).catch(() => say('I could not do that just now.'))
    const spoken = reply || log.lastElementChild?.querySelector('p')?.textContent
    if (spoken) speak(spoken)
    else resumeWake()
  }

  async function greet() {
    if (greeted) return
    greeted = true
    state('greeting')
    let permission = 'prompt'
    try {
      permission = (await navigator.permissions.query({ name: 'geolocation' })).state
    } catch {}
    const known = bridge()?.location()?.fix
    let text
    if (permission === 'granted' || known) {
      say(t(HELLO))
      try {
        const place = await bridge().currentPlace()
        const name = place.name.startsWith('Current location · ') ? place.name.slice(19) : ''
        if (place.accuracy > 500) say('Your location is only approximate right now.')
        text = name
          ? t("You're currently near ") + name + t('. How can I help you today?')
          : t('I can see your location but could not find its name. How can I help you today?')
      } catch {
        text = t('I could not get your location just now. How can I help you today?')
      }
      say(text, 'bot', { free: true })
      text = t(HELLO) + ' ' + text
    } else {
      text = t(NO_LOCATION)
      say(text, 'bot', {
        buttons: [['Enable location', async () => {
          try {
            const place = await bridge().currentPlace()
            say(t("You're currently near ") + place.name.replace('Current location · ', '') + t('. How can I help you today?'), 'bot', { free: true })
          } catch (error) {
            say(error.message, 'bot', { free: true })
          }
        }, true]],
      })
    }
    speak(text)
  }

  // ---------- Panel ----------
  function open() {
    const wasHidden = panel.hidden
    panel.hidden = false
    document.body.classList.add('assist-open')
    if (wasHidden) {
      greet()
      if (!matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true })
    }
  }
  function minimize() {
    panel.hidden = true
    document.body.classList.remove('assist-open')
    stopListening(true)
    bot.focus({ preventScroll: true })
  }
  function close() {
    minimize()
    stopSpeaking()
  }
  function clear() {
    stopSpeaking()
    stopListening(true)
    history = []
    log.textContent = ''
    state('idle')
    say('Conversation cleared. How can I help?')
  }
  function paintMute() {
    $('mMute').innerHTML = muted ? I.mute : I.sound
    $('mMute').setAttribute('aria-pressed', String(muted))
  }

  bot.onclick = () => (panel.hidden ? open() : minimize())
  $('mMin').onclick = minimize
  $('mClose').onclick = close
  $('mClear').onclick = clear
  $('mGrow').onclick = () => panel.classList.toggle('wide')
  $('mStop').onclick = () => {
    stopSpeaking()
    resumeWake()
  }
  $('mMute').onclick = () => {
    muted = !muted
    localStorage.setItem('mappie-bot-muted', muted ? '1' : '0')
    if (muted) stopSpeaking()
    paintMute()
  }
  $('mMic').onclick = listen
  $('mWake').onchange = (e) => setWake(e.target.checked)
  $('mForm').onsubmit = (e) => {
    e.preventDefault()
    send(input.value)
  }
  root.querySelectorAll('[data-ask]').forEach((b) => (b.onclick = () => send(b.textContent)))
  panel.addEventListener('keydown', (e) => e.key === 'Escape' && close())
  window.addEventListener('pagehide', () => {
    stopListening(true)
    stopSpeaking()
    pauseWake()
  })
  paintMute()

  window.mappieAssistant = { open, close, send, hush, listen, wakeOff: () => wake && setWake(false) }
})()
