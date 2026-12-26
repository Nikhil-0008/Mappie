// Markers for the live position: top-down 2.5D vehicles that face "up" (north)
// so a heading in degrees can rotate them directly.
;(() => {
  const paint = (id, light, dark) =>
    `<linearGradient id="v${id}" x1="0" y1="0" x2="1" y2="0"><stop stop-color="${dark}"/><stop offset=".45" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
  const wrap = (id, light, dark, body) =>
    `<svg viewBox="0 0 48 48" aria-hidden="true"><defs>${paint(id, light, dark)}</defs>` +
    `<ellipse cx="25.5" cy="27" rx="13" ry="18" fill="#000" opacity=".22"/>${body.replaceAll('PAINT', `url(#v${id})`)}</svg>`
  const badge = (id, glyph) =>
    `<svg viewBox="0 0 48 48" aria-hidden="true"><defs>${paint(id, '#2fe0a6', '#067a5c')}</defs>` +
    `<ellipse cx="25" cy="28" rx="16" ry="15" fill="#000" opacity=".22"/><circle cx="24" cy="24" r="16" fill="url(#v${id})" stroke="#fff" stroke-width="2.5"/>` +
    `<g fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`

  const art = {
    auto: () =>
      wrap(
        'car',
        '#38e2a8',
        '#04775a',
        '<rect x="13" y="6" width="22" height="36" rx="9" fill="PAINT" stroke="#fff" stroke-width="1.6"/>' +
          '<path d="M16 17q8-5 16 0l-2 6q-6-2-12 0Z" fill="#0b2b33"/><path d="M17.5 32q6.5 2 13 0l1 4q-7.500 3-15 0Z" fill="#0b2b33"/>' +
          '<rect x="17.5" y="24" width="13" height="7" rx="2.500" fill="#8ff3d0" opacity=".55"/>' +
          '<path d="M16 8.500h4M28 8.500h4" stroke="#fffbe0" stroke-width="2.4" stroke-linecap="round"/>' +
          '<path d="M16 40h4M28 40h4" stroke="#ff6b62" stroke-width="2.4" stroke-linecap="round"/>',
      ),
    motor_scooter: () =>
      wrap(
        'bike',
        '#38e2a8',
        '#04775a',
        '<rect x="21" y="3" width="6" height="11" rx="3" fill="#10232b"/><rect x="21" y="34" width="6" height="11" rx="3" fill="#10232b"/>' +
          '<path d="M13 15h22" stroke="#10232b" stroke-width="3.2" stroke-linecap="round"/>' +
          '<path d="M24 9c6 4 7 10 5 17l-2 12h-6l-2-12c-2-7-1-13 5-17Z" fill="PAINT" stroke="#fff" stroke-width="1.6"/>' +
          '<circle cx="24" cy="23" r="6.5" fill="#f4fff9"/><path d="M19.500 22q4.500-4 9 0" fill="none" stroke="#0b2b33" stroke-width="2.4"/>',
      ),
    bicycle: () =>
      wrap(
        'cycle',
        '#6fe6bd',
        '#0a8a68',
        '<rect x="22.5" y="3" width="3" height="14" rx="1.500" fill="#10232b"/><rect x="22.5" y="31" width="3" height="14" rx="1.500" fill="#10232b"/>' +
          '<path d="M15 16h18" stroke="#10232b" stroke-width="2.6" stroke-linecap="round"/>' +
          '<path d="M24 14v20" stroke="PAINT" stroke-width="4"/>' +
          '<ellipse cx="24" cy="26" rx="8" ry="6" fill="PAINT" stroke="#fff" stroke-width="1.4"/><circle cx="24" cy="22" r="4.5" fill="#f4fff9" stroke="#04775a" stroke-width="1.6"/>',
      ),
    bus: () =>
      wrap(
        'bus',
        '#ffd45e',
        '#c98a06',
        '<rect x="12" y="4" width="24" height="40" rx="6" fill="PAINT" stroke="#fff" stroke-width="1.6"/>' +
          '<path d="M15 8q9-3 18 0v6H15Z" fill="#0b2b33"/><rect x="16" y="18" width="16" height="8" rx="2" fill="#fff2c4"/><rect x="16" y="29" width="16" height="8" rx="2" fill="#fff2c4"/>',
      ),
    train: () =>
      wrap(
        'train',
        '#7fa6ff',
        '#31499f',
        '<path d="M24 3c8 2 11 8 11 14v24a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V17C13 11 16 5 24 3Z" fill="PAINT" stroke="#fff" stroke-width="1.6"/>' +
          '<path d="M17 15q7-7 14 0v4H17Z" fill="#0b2b33"/><path d="M18 26h12M18 33h12" stroke="#dbe6ff" stroke-width="2.4" stroke-linecap="round"/>',
      ),
    pedestrian: () =>
      badge(
        'walk',
        '<circle cx="26" cy="15" r="2.6" fill="#fff"/><path d="m22 34 3-8-3-3 2-4 4 3 3 2M25 26l4 3 1 6M22 22l-4 3"/>',
      ),
    // No travel mode chosen yet: the Mappie pointer.
    mappie: () =>
      wrap(
        'self',
        '#38e2a8',
        '#04775a',
        '<path d="M24 6 38 40 24 32 10 40Z" fill="PAINT" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>',
      ),
  }
  // Pedestrians and badges stay upright; vehicles turn with the heading.
  window.mappieVehicle = {
    svg: (mode) => (art[mode] || art.mappie)(),
    turns: (mode) => mode !== 'pedestrian',
  }
})()
