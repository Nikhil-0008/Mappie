// Feedback form. Success is shown only after the destination confirms the row.
;(() => {
  const button = document.getElementById('mFeedbackOpen')
  if (!button) return
  const CATEGORIES = ['Navigation', 'GPS and location', 'Eco Maps', 'Normal Maps', 'Voice assistant',
    'User interface', 'Bug report', 'Feature suggestion', 'Other']
  const EMAIL = /^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)*\.[A-Za-z]{2,}$/
  const THANKS = 'Thank you for your feedback! Your response has been successfully submitted and will help us improve Mappie.'
  const error = (name) => '<span class="err" id="mfErr-' + name + '" aria-live="polite"></span>'
  const dialog = document.createElement('dialog')
  dialog.id = 'mFeedback'
  dialog.setAttribute('aria-labelledby', 'mFeedbackTitle')
  dialog.innerHTML =
    '<form novalidate><header><h2 id="mFeedbackTitle">Send feedback</h2>' +
    '<button type="button" class="x" aria-label="Close">✕</button></header>' +
    '<p>Tell us what worked and what did not.</p>' +
    '<label><span>Full name</span><input name="name" maxlength="80" autocomplete="name" required>' + error('name') + '</label>' +
    '<label><span>Email</span><input name="email" type="email" maxlength="160" autocomplete="email" required>' + error('email') + '</label>' +
    '<label><span>Category</span><select name="category" required><option value="">Select a category</option>' +
    CATEGORIES.map((c) => '<option value="' + c + '">' + c + '</option>').join('') +
    '</select>' + error('category') + '</label>' +
    '<fieldset aria-describedby="mfErr-rating"><legend>Overall rating</legend>' +
    [1, 2, 3, 4, 5]
      .map((n) => '<label class="star"><input type="radio" name="rating" value="' + n + '"><span aria-hidden="true">★</span><b class="sr">' + n + '</b></label>')
      .join('') +
    error('rating') + '</fieldset>' +
    '<label><span>Your message</span><textarea name="message" rows="3" maxlength="2000" required></textarea>' + error('message') + '</label>' +
    '<p class="privacy">Your name, email address and feedback are stored by the Mappie team to review and improve Mappie. Your location is not attached.</p>' +
    '<p class="note" role="status" aria-live="polite"></p>' +
    '<button type="submit" class="primary wide">Submit</button></form>'
  document.body.append(dialog)
  const form = dialog.querySelector('form')
  const note = dialog.querySelector('.note')
  const submit = form.querySelector('[type=submit]')
  let id = ''
  let sending = false
  let tried = false

  const tell = (text, tone) => {
    note.textContent = text
    note.dataset.tone = tone || ''
  }
  const stars = () => {
    const chosen = Number(form.elements.rating.value || 0)
    form.querySelectorAll('.star').forEach((s, i) => s.classList.toggle('on', i < chosen))
  }
  const read = () => ({
    name: form.elements.name.value.trim(),
    email: form.elements.email.value.trim(),
    category: form.elements.category.value,
    rating: Number(form.elements.rating.value || 0),
    message: form.elements.message.value.trim(),
  })
  // The same rules as the server, which checks again.
  function problems(data) {
    const found = {}
    if (data.name.length < 2 || !/\p{L}/u.test(data.name)) found.name = 'Enter your full name.'
    if (!EMAIL.test(data.email)) found.email = 'Enter a valid email address.'
    if (!data.category) found.category = 'Choose a category.'
    if (!data.rating) found.rating = 'Choose a rating from 1 to 5.'
    const variety = new Set(data.message.toLowerCase().replace(/\s/g, '')).size
    if (data.message.length < 10 || (data.message.match(/\p{L}/gu) || []).length < 3 || variety < 4)
      found.message = 'Write a message of 10 to 2000 characters.'
    return found
  }
  function show(found) {
    for (const name of ['name', 'email', 'category', 'rating', 'message']) {
      dialog.querySelector('#mfErr-' + name).textContent = found[name] || ''
      if (name === 'rating') continue
      const field = form.elements[name]
      field.setAttribute('aria-invalid', String(!!found[name]))
      field.setAttribute('aria-describedby', 'mfErr-' + name)
    }
    const first = Object.keys(found)[0]
    return first ? (first === 'rating' ? form.querySelector('[name=rating]') : form.elements[first]) : null
  }
  button.onclick = () => {
    tell('')
    dialog.showModal()
  }
  dialog.querySelector('.x').onclick = () => dialog.close()
  const changed = () => {
    stars()
    if (tried) show(problems(read()))
  }
  form.addEventListener('change', changed)
  form.addEventListener('input', () => {
    id = ''
    changed()
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (sending) return
    tried = true
    const data = read()
    const first = show(problems(data))
    tell('')
    if (first) return first.focus()
    sending = true
    submit.disabled = true
    submit.textContent = 'Sending…'
    try {
      // The same message keeps one id across retries, so it is stored once.
      data.id = id ||= crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
      const res = await fetch('/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(25000),
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok || out.ok !== true) {
        if (out.fields) show(out.fields)
        throw Error(out.error || 'Your message was not sent. Please try again.')
      }
      form.reset()
      tried = false
      show({})
      stars()
      id = ''
      tell(THANKS, 'ok')
    } catch (failure) {
      tell(
        failure.name === 'TimeoutError'
          ? 'The server took too long to answer. Please try again; it will not be stored twice.'
          : failure instanceof TypeError
            ? 'No connection. Your message was not sent.'
            : failure.message,
        'error',
      )
    } finally {
      sending = false
      submit.disabled = false
      submit.textContent = 'Submit'
    }
  })
})()
