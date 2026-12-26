// GEO
import { VectorTile } from './vendor/vtiles.js'
import Pbf from './vendor/pbf.js'

const rad = Math.PI / 180
function distance(a, b) {
  const x = Math.sin(((a[0] - b[0]) * rad) / 2),
    y = Math.sin(((a[1] - b[1]) * rad) / 2)
  return (
    12742000 *
    Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * y * y)))
  )
}
const tileOf = ([lat, lon], z) => [
  (lon / 360 + 0.5) * 2 ** z,
  (1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) * 2 ** (z - 1),
]
const tileLL = (x, y, z) => [
  Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / rad,
  360 * (x / 2 ** z - 0.5),
]
const satURL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
async function json(url, ms = 11000, options = {}) {
  const control = new AbortController(),
    timeout = setTimeout(() => control.abort(), ms)
  try {
    const r = await fetch(url, { ...options, signal: control.signal })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  } finally {
    clearTimeout(timeout)
  }
}
let template
async function tileTemplate() {
  if (!template)
    template = json('https://tiles.openfreemap.org/planet', 8000)
      .then((v) => v.tiles[0])
      .catch((e) => {
        template = null
        throw e
      })
  return template
}
const tiles = new Map()
function getTile(z, x, y, read) {
  x = (x + 2 ** z) % 2 ** z
  const key = [z, x, y].join('-')
  if (!tiles.has(key)) {
    let task = (async () => {
      const local =
        (z === 13 && x >= 5879 && x <= 5884 && y >= 3691 && y <= 3695) ||
        (z === 14 && x >= 11761 && x <= 11764 && y >= 7385 && y <= 7388) ||
        (z === 12 && x >= 2938 && x <= 2942 && y >= 1845 && y <= 1848) ||
        (z === 11 && x >= 1469 && x <= 1471 && y >= 922 && y <= 924) ||
        (z === 7 && x >= 91 && x <= 92 && y >= 56 && y <= 58)
      let buf
      if (read) buf = await read(key)
      else {
        const url = local
          ? 'tiles/' + key + '.pbf'
          : (await tileTemplate()).replace('{z}', z).replace('{x}', x).replace('{y}', y)
        const r = await fetch(url, { signal: AbortSignal.timeout(14000) })
        if (!r.ok) throw Error('Tile unavailable')
        buf = new Uint8Array(await r.arrayBuffer())
      }
      return new VectorTile(new Pbf(buf)).layers
    })().catch((e) => {
      tiles.delete(key)
      throw e
    })
    if (tiles.size > 75) tiles.delete(tiles.keys().next().value)
    tiles.set(key, task)
  }
  return tiles.get(key)
}
function decode(s) {
  let i = 0,
    y = 0,
    x = 0,
    out = []
  function read() {
    let b,
      shift = 0,
      n = 0
    do {
      b = s.charCodeAt(i++) - 63
      n |= (b & 31) << shift
      shift += 5
    } while (b >= 32 && i < s.length)
    return n & 1 ? ~(n >> 1) : n >> 1
  }
  while (i < s.length) {
    y += read()
    x += read()
    out.push([y / 1e6, x / 1e6])
  }
  return out
}
function prepare(r) {
  r.d = [0]
  for (let i = 1; i < r.path.length; i++) r.d.push(r.d[i - 1] + distance(r.path[i - 1], r.path[i]))
  r.len = r.d.at(-1)
  r.mins = Math.max(1, Math.round(r.sec / 60))
  return r
}
function parseRoutes(data) {
  if (!data.trip) throw Error('No road connection')
  return [data, ...(data.alternates || [])]
    .map(({ trip }) => {
      const leg = trip.legs[0]
      const steps = leg.maneuvers.map((m) => ({
        text: m.instruction,
        at: m.begin_shape_index,
        km: m.length,
        sec: m.time,
        type: m.type,
        name: m.street_names?.[0] || '',
      }))
      return prepare({
        path: decode(leg.shape),
        sec: trip.summary.time,
        km: trip.summary.length,
        steps,
      })
    })
    .filter((r) => r.len > 10 && r.sec > 0)
}
function at(r, f) {
  const d = r.len * Math.max(0, Math.min(1, f))
  let i = 1,
    j = r.d.length - 1
  while (i < j) {
    let mid = (i + j) >> 1
    if (r.d[mid] < d) i = mid + 1
    else j = mid
  }
  const t = (d - r.d[i - 1]) / Math.max(0.00001, r.d[i] - r.d[i - 1])
  return r.path[i].map((n, k) => n * t + r.path[i - 1][k] * (1 - t))
}
function seg(x, y, a, b, c, d) {
  const w = c - a,
    h = d - b
  const t = Math.max(0, Math.min(1, ((x - a) * w + (y - b) * h) / (w * w + h * h || 1)))
  return [Math.hypot(x - a - w * t, y - b - h * t), t]
}
function nearest(r, p) {
  const k = 111195,
    h = k * Math.cos(p[0] * rad)
  let best = Infinity,
    pos = 0
  for (let i = 1; i < r.path.length; i++) {
    const a = r.path[i - 1],
      b = r.path[i]
    const [dist, t] = seg(
      0,
      0,
      (a[0] - p[0]) * k,
      (a[1] - p[1]) * h,
      (b[0] - p[0]) * k,
      (b[1] - p[1]) * h,
    )
    if (dist < best) {
      pos = r.d[i - 1] + (r.d[i] - r.d[i - 1]) * t
      best = dist
    }
  }
  return { dist: best, pos }
}
// Build a small spatial index for proximity to OSM primary, trunk and motorway corridors.
const roads = new WeakMap()
function corridorIndex(layers) {
  if (roads.has(layers)) return roads.get(layers)
  const index = new Map(),
    l = layers.transportation
  for (let i = 0; i < (l?.length || 0); i++) {
    const f = l.feature(i)
    if (!['motorway', 'trunk', 'primary'].includes(f.properties.class)) continue
    for (let line of f.loadGeometry())
      for (let j = 1; j < line.length; j++) {
        let a = line[j - 1],
          b = line[j],
          s = 4096 / f.extent
        const edge = [a.x * s, a.y * s, b.x * s, b.y * s]
        for (
          let x = Math.floor((Math.min(a.x, b.x) * s - 22) / 128);
          x <= Math.floor((Math.max(a.x, b.x) * s + 22) / 128);
          x++
        )
          for (
            let y = Math.floor((Math.min(a.y, b.y) * s - 22) / 128);
            y <= Math.floor((Math.max(a.y, b.y) * s + 22) / 128);
            y++
          ) {
            let k = x * 64 + y
            if (!index.has(k)) index.set(k, [])
            index.get(k).push(edge)
          }
      }
  }
  roads.set(layers, index)
  return index
}
async function measure(routes, read) {
  const groups = new Map()
  for (const r of routes) {
    const count = Math.min(480, Math.max(30, Math.ceil(r.len / 55)))
    for (let i = 0; i < count; i++) {
      const p = at(r, (i + 0.5) / count),
        [x, y] = tileOf(p, 12),
        a = Math.floor(x),
        b = Math.floor(y)
      const key = [a, b].join()
      if (!groups.has(key)) groups.set(key, { x: a, y: b, samples: [] })
      groups
        .get(key)
        .samples.push({
          x: (x - a) * 4096,
          y: (y - b) * 4096,
          rad: Math.min(21, (34 * 2 ** 24) / (40075017 * Math.cos(p[0] * rad))),
          r,
          km: r.km / count,
        })
    }
  }
  if (groups.size > 14) return false
  const tally = new Map(routes.map((r) => [r, 0]))
  await Promise.all(
    Array.from(groups.values(), async (g) => {
      const index = corridorIndex(await getTile(12, g.x, g.y, read))
      for (let { x, y, rad, r, km } of g.samples) {
        const list = index.get(Math.floor(x / 128) * 64 + Math.floor(y / 128))
        if (list?.some((edge) => seg(x, y, ...edge)[0] <= rad)) tally.set(r, tally.get(r) + km)
      }
    }),
  )
  for (let [r, km] of tally) r.major = km
  return true
}

// ICONS
const icons = {
  MessageSquare: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  Leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  Map: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
  MapPin:
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  MapPinPlus:
    '<path d="M19.914 11.105A7.298 7.298 0 0 0 20 10a8 8 0 0 0-16 0c0 4.993 5.539 10.193 7.399 11.799a1 1 0 0 0 1.202 0 32 32 0 0 0 .824-.738"/><circle cx="12" cy="10" r="3"/><path d="M16 18h6"/><path d="M19 15v6"/>',
  MapPinned:
    '<path d="M18 8c0 3.613-3.869 7.429-5.393 8.795a1 1 0 0 1-1.214 0C9.87 15.429 6 11.613 6 8a6 6 0 0 1 12 0"/><circle cx="12" cy="8" r="2"/><path d="M8.714 14h-3.71a1 1 0 0 0-.948.683l-2.004 6A1 1 0 0 0 3 22h18a1 1 0 0 0 .948-1.316l-2-6a1 1 0 0 0-.949-.684h-3.712"/>',
  Route:
    '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  Flag: '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>',
  TriangleAlert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  X: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  Menu: '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/>',
  CarFront:
    '<path d="m21 8-2 2-1.5-3.7A2 2 0 0 0 15.646 5H8.4a2 2 0 0 0-1.903 1.257L5 10 3 8"/><path d="M7 14h.01"/><path d="M17 14h.01"/><rect width="18" height="8" x="3" y="10" rx="2"/><path d="M5 18v2"/><path d="M19 18v2"/>',
  Motorbike:
    '<path d="m18 14-1-3"/><path d="m3 9 6 2a2 2 0 0 1 2-2h2a2 2 0 0 1 1.99 1.81"/><path d="M8 17h3a1 1 0 0 0 1-1 6 6 0 0 1 6-6 1 1 0 0 0 1-1v-.75A5 5 0 0 0 17 5"/><circle cx="19" cy="17" r="3"/><circle cx="5" cy="17" r="3"/>',
  Bike: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  Footprints:
    '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/>',
  Clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  Clock3: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6h4"/>',
  Timer:
    '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
  Bookmark:
    '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>',
  BookmarkCheck:
    '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/><path d="m9 10 2 2 4-4"/>',
  Settings2:
    '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  Settings:
    '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  SlidersHorizontal:
    '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
  ArrowUpDown:
    '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  ArrowRightLeft:
    '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  ArrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  LocateFixed:
    '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
  Locate:
    '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/>',
  Navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  Navigation2: '<polygon points="12 2 19 21 12 17 5 21 12 2"/>',
  Navigation2Off:
    '<path d="M9.31 9.31 5 21l7-4 7 4-1.17-3.17"/><path d="M14.53 8.88 12 2l-1.17 3.17"/><line x1="2" x2="22" y1="2" y2="22"/>',
  Milestone:
    '<path d="M12 13v8"/><path d="M12 3v3"/><path d="M18.172 6a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"/>',
  CircleDot: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
  Dot: '<circle cx="12.1" cy="12.1" r="1"/>',
  Crosshair:
    '<circle cx="12" cy="12" r="10"/><line x1="22" x2="18" y1="12" y2="12"/><line x1="6" x2="2" y1="12" y2="12"/><line x1="12" x2="12" y1="6" y2="2"/><line x1="12" x2="12" y1="22" y2="18"/>',
  Plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  Minus: '<path d="M5 12h14"/>',
  ChevronDown: '<path d="m6 9 6 6 6-6"/>',
  ChevronUp: '<path d="m18 15-6-6-6 6"/>',
  ChevronRight: '<path d="m9 18 6-6-6-6"/>',
  ChevronLeft: '<path d="m15 18-6-6 6-6"/>',
  ChevronsUpDown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  Info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  CornerUpRight: '<path d="m15 14 5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>',
  CornerUpLeft: '<path d="M20 20v-7a4 4 0 0 0-4-4H4"/><path d="M9 14 4 9l5-5"/>',
  MoveUp: '<path d="M8 6L12 2L16 6"/><path d="M12 2V22"/>',
  Wind: '<path d="M12.8 19.6A2 2 0 1 0 14 16H2"/><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2"/><path d="M9.8 4.4A2 2 0 1 1 11 8H2"/>',
  Droplets:
    '<path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/>',
  Waves:
    '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
  Trees:
    '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
  TreePine:
    '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/>',
  MountainSnow:
    '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/><path d="M4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19"/>',
  CircleCheck: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  BatteryCharging:
    '<path d="m11 7-3 5h4l-3 5"/><path d="M14.856 6H16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.935"/><path d="M22 14v-4"/><path d="M5.14 18H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2.936"/>',
  Layers:
    '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  Layers3:
    '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  Layers2:
    '<path d="M13 13.74a2 2 0 0 1-2 0L2.5 8.87a1 1 0 0 1 0-1.74L11 2.26a2 2 0 0 1 2 0l8.5 4.87a1 1 0 0 1 0 1.74z"/><path d="m20 14.285 1.5.845a1 1 0 0 1 0 1.74L13 21.74a2 2 0 0 1-2 0l-8.5-4.87a1 1 0 0 1 0-1.74l1.5-.845"/>',
  Box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  Sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  CloudSun:
    '<path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/>',
  Cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  CloudRain:
    '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>',
  CloudFog:
    '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 17H7"/><path d="M17 21H9"/>',
  CloudLightning:
    '<path d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973"/><path d="m13 12-3 5h4l-3 5"/>',
  Snowflake:
    '<path d="m10 20-1.25-2.5L6 18"/><path d="M10 4 8.75 6.5 6 6"/><path d="m14 20 1.25-2.5L18 18"/><path d="m14 4 1.25 2.5L18 6"/><path d="m17 21-3-6h-4"/><path d="m17 3-3 6 1.5 3"/><path d="M2 12h6.5L10 9"/><path d="m20 10-1.5 2 1.5 2"/><path d="M22 12h-6.5L14 15"/><path d="m4 10 1.5 2L4 14"/><path d="m7 21 3-6-1.5-3"/><path d="m7 3 3 6h4"/>',
  Moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
  ThermometerSun:
    '<path d="M12 2v2"/><path d="M12 8a4 4 0 0 0-1.645 7.647"/><path d="M2 12h2"/><path d="M20 14.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0z"/><path d="m4.93 4.93 1.41 1.41"/><path d="m6.34 17.66-1.41 1.41"/>',
  CloudDrizzle:
    '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M8 19v1"/><path d="M8 14v1"/><path d="M16 19v1"/><path d="M16 14v1"/><path d="M12 21v1"/><path d="M12 16v1"/>',
  Cloudy:
    '<path d="M17.5 12a1 1 0 1 1 0 9H9.006a7 7 0 1 1 6.702-9z"/><path d="M21.832 9A3 3 0 0 0 19 7h-2.207a5.5 5.5 0 0 0-10.72.61"/>',
  Bolt: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><circle cx="12" cy="12" r="4"/>',
  Zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  Compass:
    '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/>',
  Maximize:
    '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  Maximize2:
    '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  Focus:
    '<circle cx="12" cy="12" r="3"/><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
  Scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
  Expand:
    '<path d="m15 15 6 6"/><path d="m15 9 6-6"/><path d="M21 16v5h-5"/><path d="M21 8V3h-5"/><path d="M3 16v5h5"/><path d="m3 21 6-6"/><path d="M3 8V3h5"/><path d="M9 9 3 3"/>',
  List: '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  ListOrdered:
    '<path d="M11 5h10"/><path d="M11 12h10"/><path d="M11 19h10"/><path d="M4 4h1v5"/><path d="M4 9h2"/><path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"/>',
  ListFilter: '<path d="M2 5h20"/><path d="M6 12h12"/><path d="M9 19h6"/>',
  ListTree:
    '<path d="M8 5h13"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="M3 10a2 2 0 0 0 2 2h3"/><path d="M3 5v12a2 2 0 0 0 2 2h3"/>',
  Search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  Sparkles:
    '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
  Lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  Gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  RefreshCw:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  AudioLines:
    '<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>',
  Play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  Pause:
    '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  Square: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
  Volume2:
    '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
  VolumeX:
    '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
  Mic: '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
  Trash2:
    '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  Save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  History:
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  Hospital:
    '<path d="M12 7v4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M14 9h-4"/><path d="M18 11h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 21V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16"/>',
  Fuel: '<path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5"/><path d="M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16"/><path d="M2 21h13"/><path d="M3 9h11"/>',
  Coffee:
    '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  Utensils:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  ParkingCircle: '<circle cx="12" cy="12" r="10"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
  TrainFront:
    '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
  Landmark:
    '<path d="M10 18v-7"/><path d="M11.12 2.198a2 2 0 0 1 1.76.006l7.866 3.847c.476.233.31.949-.22.949H3.474c-.53 0-.695-.716-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
  Castle:
    '<path d="M10 5V3"/><path d="M14 5V3"/><path d="M15 21v-3a3 3 0 0 0-6 0v3"/><path d="M18 3v8"/><path d="M18 5H6"/><path d="M22 11H2"/><path d="M22 9v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9"/><path d="M6 3v8"/>',
  Camera:
    '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
  Church:
    '<path d="M10 9h4"/><path d="M12 7v5"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="m18 9 3.52 2.147a1 1 0 0 1 .48.854V19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6.999a1 1 0 0 1 .48-.854L6 9"/><path d="M6 21V7a1 1 0 0 1 .376-.782l5-3.999a1 1 0 0 1 1.249.001l5 4A1 1 0 0 1 18 7v14"/>',
  School:
    '<path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M18 4.933V21"/><path d="m4 6 7.106-3.79a2 2 0 0 1 1.788 0L20 6"/><path d="m6 11-3.52 2.147a1 1 0 0 0-.48.854V19a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a1 1 0 0 0-.48-.853L18 11"/><path d="M6 4.933V21"/><circle cx="12" cy="9" r="2"/>',
  University:
    '<path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M18 12h.01"/><path d="M18 16h.01"/><path d="M22 7a1 1 0 0 0-1-1h-2a2 2 0 0 1-1.143-.359L13.143 2.36a2 2 0 0 0-2.286-.001L6.143 5.64A2 2 0 0 1 5 6H3a1 1 0 0 0-1 1v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2z"/><path d="M6 12h.01"/><path d="M6 16h.01"/><circle cx="12" cy="10" r="2"/>',
  Hotel:
    '<path d="M10 22v-6.57"/><path d="M12 11h.01"/><path d="M12 7h.01"/><path d="M14 15.43V22"/><path d="M15 16a5 5 0 0 0-6 0"/><path d="M16 11h.01"/><path d="M16 7h.01"/><path d="M8 11h.01"/><path d="M8 7h.01"/><rect x="4" y="2" width="16" height="20" rx="2"/>',
  ShoppingBag:
    '<path d="M16 10a4 4 0 0 1-8 0"/><path d="M3.103 6.034h17.794"/><path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z"/>',
  Store:
    '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
  TrafficCone:
    '<path d="M16.05 10.966a5 2.5 0 0 1-8.1 0"/><path d="m16.923 14.049 4.48 2.04a1 1 0 0 1 .001 1.831l-8.574 3.9a2 2 0 0 1-1.66 0l-8.574-3.91a1 1 0 0 1 0-1.83l4.484-2.04"/><path d="M16.949 14.14a5 2.5 0 1 1-9.9 0L10.063 3.5a2 2 0 0 1 3.874 0z"/><path d="M9.194 6.57a5 2.5 0 0 0 5.61 0"/>',
  TrainFrontTunnel:
    '<path d="M2 22V12a10 10 0 1 1 20 0v10"/><path d="M15 6.8v1.4a3 2.8 0 1 1-6 0V6.8"/><path d="M10 15h.01"/><path d="M14 15h.01"/><path d="M10 19a4 4 0 0 1-4-4v-3a6 6 0 1 1 12 0v3a4 4 0 0 1-4 4Z"/><path d="m9 19-2 3"/><path d="m15 19 2 3"/>',
  SquareParking:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
  NavigationOff:
    '<path d="M8.43 8.43 3 11l8 2 2 8 2.57-5.43"/><path d="M17.39 11.73 22 2l-9.73 4.61"/><line x1="2" x2="22" y1="2" y2="22"/>',
  MapPinHouse:
    '<path d="M15 22a1 1 0 0 1-1-1v-4a1 1 0 0 1 .445-.832l3-2a1 1 0 0 1 1.11 0l3 2A1 1 0 0 1 22 17v4a1 1 0 0 1-1 1z"/><path d="M18 10a8 8 0 0 0-16 0c0 4.993 5.539 10.193 7.399 11.799a1 1 0 0 0 .601.2"/><path d="M18 22v-3"/><circle cx="10" cy="10" r="3"/>',
  ArrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  Undo2:
    '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  Redo2:
    '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>',
  RotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  CircleHelp:
    '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  Earth:
    '<path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3a2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2a2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/>',
  Globe:
    '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  Share2:
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
  Link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  Link2:
    '<path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" x2="16" y1="12" y2="12"/>',
  Copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  ExternalLink:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  Satellite:
    '<path d="m13.5 6.5-3.148-3.148a1.205 1.205 0 0 0-1.704 0L6.352 5.648a1.205 1.205 0 0 0 0 1.704L9.5 10.5"/><path d="M16.5 7.5 19 5"/><path d="m17.5 10.5 3.148 3.148a1.205 1.205 0 0 1 0 1.704l-2.296 2.296a1.205 1.205 0 0 1-1.704 0L13.5 14.5"/><path d="M9 21a6 6 0 0 0-6-6"/><path d="M9.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l4.296-4.296a1.205 1.205 0 0 0 0-1.704l-2.296-2.296a1.205 1.205 0 0 0-1.704 0z"/>',
  SatelliteDish:
    '<path d="M4 10a7.31 7.31 0 0 0 10 10Z"/><path d="m9 15 3-3"/><path d="M17 13a6 6 0 0 0-6-6"/><path d="M21 13A10 10 0 0 0 11 3"/>',
  LocateOff:
    '<path d="M12 19v3"/><path d="M12 2v3"/><path d="M18.89 13.24a7 7 0 0 0-8.13-8.13"/><path d="M19 12h3"/><path d="M2 12h3"/><path d="m2 2 20 20"/><path d="M7.05 7.05a7 7 0 0 0 9.9 9.9"/>',
  ArrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  ArrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  ArrowDownRight: '<path d="m7 7 10 10"/><path d="M17 7v10H7"/>',
  ArrowUpLeft: '<path d="M7 17V7h10"/><path d="M17 17 7 7"/>',
  ArrowDownLeft: '<path d="M17 7 7 17"/><path d="M17 17H7V7"/>',
  ArrowLeftRight:
    '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  Check: '<path d="M20 6 9 17l-5-5"/>',
  CheckCheck: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
  Ellipsis:
    '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  EllipsisVertical:
    '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>',
  Bus: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  PersonStanding:
    '<circle cx="12" cy="5" r="1"/><path d="m9 20 3-6 3 6"/><path d="m6 8 6 2 6-2"/><path d="M12 10v4"/>',
  Radar:
    '<path d="M19.07 4.93A10 10 0 0 0 6.99 3.34"/><path d="M4 6h.01"/><path d="M2.29 9.62A10 10 0 1 0 21.31 8.35"/><path d="M16.24 7.76A6 6 0 1 0 8.23 16.67"/><path d="M12 18h.01"/><path d="M17.99 11.66A6 6 0 0 1 15.77 16.67"/><circle cx="12" cy="12" r="2"/><path d="m13.41 10.59 5.66-5.66"/>',
  Waypoints:
    '<path d="m10.586 5.414-5.172 5.172"/><path d="m18.586 13.414-5.172 5.172"/><path d="M6 12h12"/><circle cx="12" cy="20" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="4" cy="12" r="2"/>',
  CircleParking: '<circle cx="12" cy="12" r="10"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
  Building2:
    '<path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/>',
  Sprout:
    '<path d="M14 9.536V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4 4 4 0 0 0-4 4c0 2 1 3 1 5a5 5 0 0 1-1 3"/><path d="M4 9a5 5 0 0 1 8 4 5 5 0 0 1-8-4"/><path d="M5 21h14"/>',
  TrendingDown: '<path d="M16 17h6v-6"/><path d="m22 17-8.5-8.5-5 5L2 7"/>',
  SunMedium:
    '<circle cx="12" cy="12" r="4"/><path d="M12 3v1"/><path d="M12 20v1"/><path d="M3 12h1"/><path d="M20 12h1"/><path d="m18.364 5.636-.707.707"/><path d="m6.343 17.657-.707.707"/><path d="m5.636 5.636.707.707"/><path d="m17.657 17.657.707.707"/>',
  Sunrise:
    '<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
  Sunset:
    '<path d="M12 10V2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m16 6-4 4-4-4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
  CalendarClock:
    '<path d="M16 14v2.2l1.6 1"/><path d="M16 2v4"/><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M3 10h5"/><path d="M8 2v4"/><circle cx="16" cy="16" r="6"/>',
  ChartNoAxesCombined:
    '<path d="M12 16v5"/><path d="M16 14v7"/><path d="M20 10v11"/><path d="m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15"/><path d="M4 18v3"/><path d="M8 14v7"/>',
  PanelLeftClose:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
  PanelLeftOpen:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
  MapPinCheck:
    '<path d="M19.43 12.935c.357-.967.57-1.955.57-2.935a8 8 0 0 0-16 0c0 4.993 5.539 10.193 7.399 11.799a1 1 0 0 0 1.202 0 32.197 32.197 0 0 0 .813-.728"/><circle cx="12" cy="10" r="3"/><path d="m16 18 2 2 4-4"/>',
  Pencil:
    '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  PencilLine:
    '<path d="M13 21h8"/><path d="m15 5 4 4"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  CloudOff:
    '<path d="M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057"/><path d="M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78"/><path d="m2 2 20 20"/>',
  ShieldCheck:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  Radio:
    '<path d="M16.247 7.761a6 6 0 0 1 0 8.478"/><path d="M19.075 4.933a10 10 0 0 1 0 14.134"/><path d="M4.925 19.067a10 10 0 0 1 0-14.134"/><path d="M7.753 16.239a6 6 0 0 1 0-8.478"/><circle cx="12" cy="12" r="2"/>',
  Target:
    '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  CircleAlert:
    '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  TreeDeciduous:
    '<path d="M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z"/><path d="M12 19v3"/>',
  Send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  SendHorizontal:
    '<path d="M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z"/><path d="M6 12h16"/>',
  MoveRight: '<path d="M18 8L22 12L18 16"/><path d="M2 12H22"/>',
  MoveLeft: '<path d="M6 8L2 12L6 16"/><path d="M2 12H22"/>',
  MoveUpRight: '<path d="M13 5H19V11"/><path d="M19 5L5 19"/>',
  CloudSunRain:
    '<path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/><path d="M3 20a5 5 0 1 1 8.9-4H13a3 3 0 0 1 2 5.24"/><path d="M11 20v2"/><path d="M7 19v2"/>',
  Smile:
    '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/>',
  Shrub:
    '<path d="M12 22v-5.172a2 2 0 0 0-.586-1.414L9.5 13.5"/><path d="M14.5 14.5 12 17"/><path d="M17 8.8A6 6 0 0 1 13.8 20H10A6.5 6.5 0 0 1 7 8a5 5 0 0 1 10 0z"/>',
  Signpost:
    '<path d="M12 13v8"/><path d="M12 3v3"/><path d="M2.354 10.354a1.207 1.207 0 0 1 0-1.708l2.06-2.06A2 2 0 0 1 5.828 6h12.344a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H5.828a2 2 0 0 1-1.414-.586z"/>',
  Split:
    '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
  SquareStack:
    '<path d="M4 10c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h4c1.1 0 2 .9 2 2"/><path d="M10 16c-1.1 0-2-.9-2-2v-4c0-1.1.9-2 2-2h4c1.1 0 2 .9 2 2"/><rect width="8" height="8" x="14" y="14" rx="2"/>',
  Pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  Stethoscope:
    '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  SmilePlus:
    '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/><path d="M16 5h6"/><path d="M19 2v6"/>',
  Wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
  Sandwich:
    '<path d="m2.37 11.223 8.372-6.777a2 2 0 0 1 2.516 0l8.371 6.777"/><path d="M21 15a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5.25"/><path d="M3 15a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h9"/><path d="m6.67 15 6.13 4.6a2 2 0 0 0 2.8-.4l3.15-4.2"/><rect width="20" height="4" x="2" y="11" rx="1"/>',
  Soup: '<path d="M12 21a9 9 0 0 0 9-9H3a9 9 0 0 0 9 9Z"/><path d="M7 21h10"/><path d="M19.5 12 22 6"/><path d="M16.25 3c.27.1.8.53.75 1.36-.06.83-.93 1.2-1 2.02-.05.78.34 1.24.73 1.62"/><path d="M11.25 3c.27.1.8.53.74 1.36-.05.83-.93 1.2-.98 2.02-.06.78.33 1.24.72 1.62"/><path d="M6.25 3c.27.1.8.53.75 1.36-.06.83-.93 1.2-1 2.02-.05.78.34 1.24.74 1.62"/>',
  Martini: '<path d="M8 22h8"/><path d="M12 11v11"/><path d="m19 3-7 8-7-8Z"/>',
  Beer: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>',
  IceCreamCone:
    '<path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11"/><path d="M17 7A5 5 0 0 0 7 7"/><path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4"/>',
  House:
    '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  Bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  BedDouble:
    '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
  ShoppingCart:
    '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  Shirt:
    '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  Tv: '<path d="m17 2-5 5-5-5"/><rect width="20" height="15" x="2" y="7" rx="2"/>',
  Smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  BusFront:
    '<path d="M4 6 2 7"/><path d="M10 6h4"/><path d="m22 7-2-1"/><rect width="16" height="16" x="4" y="3" rx="2"/><path d="M4 11h16"/><path d="M8 15h.01"/><path d="M16 15h.01"/><path d="M6 19v2"/><path d="M18 21v-2"/>',
  CarTaxiFront:
    '<path d="M10 2h4"/><path d="m21 8-2 2-1.5-3.7A2 2 0 0 0 15.646 5H8.4a2 2 0 0 0-1.903 1.257L5 10 3 8"/><path d="M7 14h.01"/><path d="M17 14h.01"/><rect width="18" height="8" x="3" y="10" rx="2"/><path d="M5 18v2"/><path d="M19 18v2"/>',
  Banknote:
    '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  Shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  Flame:
    '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  Mail: '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/>',
  GraduationCap:
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  Library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  Binoculars:
    '<path d="M10 10h4"/><path d="M19 7V4a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3"/><path d="M20 21a2 2 0 0 0 2-2v-3.851c0-1.39-2-2.962-2-4.829V8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v11a2 2 0 0 0 2 2z"/><path d="M 22 16 L 2 16"/><path d="M4 21a2 2 0 0 1-2-2v-3.851c0-1.39 2-2.962 2-4.829V8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2z"/><path d="M9 7V4a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v3"/>',
  FerrisWheel:
    '<circle cx="12" cy="12" r="2"/><path d="M12 2v4"/><path d="m6.8 15-3.5 2"/><path d="m20.7 7-3.5 2"/><path d="M6.8 9 3.3 7"/><path d="m20.7 17-3.5-2"/><path d="m9 22 3-8 3 8"/><path d="M8 22h8"/><path d="M18 18.7a9 9 0 1 0-12 0"/>',
  PawPrint:
    '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  TentTree:
    '<circle cx="4" cy="4" r="2"/><path d="m14 5 3-3 3 3"/><path d="m14 10 3-3 3 3"/><path d="M17 14V2"/><path d="M17 14H7l-5 8h20Z"/><path d="M8 14v8"/><path d="m9 14 5 8"/>',
  Clapperboard:
    '<path d="m12.296 3.464 3.02 3.956"/><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m6.18 5.276 3.1 3.899"/>',
  Drama:
    '<path d="M10 11h.01"/><path d="M14 6h.01"/><path d="M18 6h.01"/><path d="M6.5 13.1h.01"/><path d="M22 5c0 9-4 12-6 12s-6-3-6-12c0-2 2-3 6-3s6 1 6 3"/><path d="M17.4 9.9c-.8.8-2 .8-2.8 0"/><path d="M10.1 7.1C9 7.2 7.7 7.7 6 8.6c-3.5 2-4.7 3.9-3.7 5.6 4.5 7.8 9.5 8.4 11.2 7.4.9-.5 1.9-2.1 1.9-4.7"/><path d="M9.1 16.5c.3-1.1 1.4-1.7 2.4-1.4"/>',
  Dumbbell:
    '<path d="M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z"/><path d="m2.5 21.5 1.4-1.4"/><path d="m20.1 3.9 1.4-1.4"/><path d="M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z"/><path d="m9.6 14.4 4.8-4.8"/>',
  Flower2:
    '<path d="M12 5a3 3 0 1 1 3 3m-3-3a3 3 0 1 0-3 3m3-3v1M9 8a3 3 0 1 0 3 3M9 8h1m5 0a3 3 0 1 1-3 3m3-3h-1m-2 3v-1"/><circle cx="12" cy="8" r="2"/><path d="M12 10v12"/><path d="M12 22c4.2 0 7-1.667 7-5-4.2 0-7 1.667-7 5Z"/><path d="M12 22c-4.2 0-7-1.667-7-5 4.2 0 7 1.667 7 5Z"/>',
  Toilet:
    '<path d="M7 12h13a1 1 0 0 1 1 1 5 5 0 0 1-5 5h-.598a.5.5 0 0 0-.424.765l1.544 2.47a.5.5 0 0 1-.424.765H5.402a.5.5 0 0 1-.424-.765L7 18"/><path d="M8 18a5 5 0 0 1-5-5V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8"/>',
  Wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  PanelLeft: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  Languages:
    '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  ChevronLast: '<path d="m7 18 6-6-6-6"/><path d="M17 6v12"/>',
  Ticket:
    '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  TicketCheck:
    '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="m9 12 2 2 4-4"/>',
  Tickets:
    '<path d="m3.173 8.18 11-5a2 2 0 0 1 2.647.993L18.56 8"/><path d="M6 10V8"/><path d="M6 14v1"/><path d="M6 19v2"/><rect x="2" y="8" width="20" height="13" rx="2"/>',
  CloudRainWind:
    '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="m9.2 22 3-7"/><path d="m9 13-3 7"/><path d="m17 13-3 7"/>',
  Speech:
    '<path d="M8.8 20v-4.1l1.9.2a2.3 2.3 0 0 0 2.164-2.1V8.3A5.37 5.37 0 0 0 2 8.25c0 2.8.656 3.054 1 4.55a5.77 5.77 0 0 1 .029 2.758L2 20"/><path d="M19.8 17.8a7.5 7.5 0 0 0 .003-10.603"/><path d="M17 15a3.5 3.5 0 0 0-.025-4.975"/>',
  MessageCircle:
    '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
  MessageCircleMore:
    '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/>',
  MessagesSquare:
    '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"/>',
  MapPinCheckInside:
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><path d="m9 10 2 2 4-4"/>',
  SearchCheck: '<path d="m8 11 2 2 4-4"/><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  Siren:
    '<path d="M7 18v-6a5 5 0 1 1 10 0v6"/><path d="M5 21a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2z"/><path d="M21 12h1"/><path d="M18.5 4.5 18 5"/><path d="M2 12h1"/><path d="M12 2v1"/><path d="m4.929 4.929.707.707"/><path d="M12 12v6"/>',
  PhoneCall:
    '<path d="M13 2a9 9 0 0 1 9 9"/><path d="M13 6a5 5 0 0 1 5 5"/><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
  Phone:
    '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
  HeartPulse:
    '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  Cross:
    '<path d="M4 9a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h4a1 1 0 0 1 1 1v4a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-4a1 1 0 0 1 1-1h4a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-4a1 1 0 0 1-1-1V4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4a1 1 0 0 1-1 1z"/>',
  Headphones:
    '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  MicOff:
    '<path d="M12 19v3"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M16.95 16.95A7 7 0 0 1 5 12v-2"/><path d="M18.89 13.23A7 7 0 0 0 19 12v-2"/><path d="m2 2 20 20"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/>',
  RouteOff:
    '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5c.4 0 .9-.1 1.3-.2"/><path d="M5.2 5.2A3.5 3.53 0 0 0 6.5 12H12"/><path d="m2 2 20 20"/><path d="M21 15.3a3.5 3.5 0 0 0-3.3-3.3"/><path d="M15 5h-4.3"/><circle cx="18" cy="5" r="3"/>',
  CircleGauge:
    '<path d="M15.6 2.7a10 10 0 1 0 5.7 5.7"/><circle cx="12" cy="12" r="2"/><path d="M13.4 10.6 19 5"/>',
  ChartLine: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
  ArrowUpToLine: '<path d="M5 3h14"/><path d="m18 13-6-6-6 6"/><path d="M12 7v14"/>',
  ArrowBigUp:
    '<path d="M9 19a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-6a1 1 0 0 1 1-1h3.293a.707.707 0 0 0 .5-1.207l-7.086-7.086a1 1 0 0 0-1.414 0l-7.086 7.086a.707.707 0 0 0 .5 1.207H8a1 1 0 0 1 1 1z"/>',
  GitMerge:
    '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  MoveUpLeft: '<path d="M5 11V5H11"/><path d="M5 5L19 19"/>',
  UndoDot:
    '<path d="M21 17a9 9 0 0 0-15-6.7L3 13"/><path d="M3 7v6h6"/><circle cx="12" cy="17" r="1"/>',
  CircleChevronRight: '<circle cx="12" cy="12" r="10"/><path d="m10 8 4 4-4 4"/>',
  CircleArrowLeft: '<circle cx="12" cy="12" r="10"/><path d="m12 8-4 4 4 4"/><path d="M16 12H8"/>',
  CircleArrowRight: '<circle cx="12" cy="12" r="10"/><path d="m12 16 4-4-4-4"/><path d="M8 12h8"/>',
  CircleArrowUp: '<circle cx="12" cy="12" r="10"/><path d="m16 12-4-4-4 4"/><path d="M12 16V8"/>',
  RotateCw: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  BookmarkPlus:
    '<path d="M12 7v6"/><path d="M15 10H9"/><path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>',
  ClockArrowUp:
    '<path d="M12 6v6l1.56.78"/><path d="M13.227 21.925a10 10 0 1 1 8.767-9.588"/><path d="m14 18 4-4 4 4"/><path d="M18 22v-8"/>',
  Mails:
    '<path d="M17 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 1-1.732"/><path d="m22 5.5-6.419 4.179a2 2 0 0 1-2.162 0L7 5.5"/><rect x="7" y="3" width="15" height="12" rx="2"/>',
  CircleStop: '<circle cx="12" cy="12" r="10"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  WandSparkles:
    '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
  ScrollText:
    '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
  ClipboardList:
    '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
}
icons.Users =
  '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2q0-5 7-5t7 5v2M16 3q6 3 0 8m2 4q4 1 4 6"/>'
icons.Blocks =
  '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><path d="M14 17.5h7M17.5 14v7"/>'
function icon(name, size = 20, css = '') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ic ${css}">${icons[name] || icons.MapPin}</svg>`
}

// ROUTING

const modes = {
  auto: ['Car', 'CarFront'],
  motor_scooter: ['Bike', 'Motorbike'],
  bicycle: ['Cycle', 'Bike'],
  pedestrian: ['Walk', 'Footprints'],
  train: ['Train', 'TrainFront'],
  bus: ['Bus', 'Bus'],
}
const places = [
  ['GVK One Mall', 17.41963, 78.4485, 'Banjara Hills, Hyderabad'],
  ['Secunderabad Station', 17.43483, 78.5013, 'Railway station, Hyderabad'],
  ['Hussain Sagar', 17.4243, 78.4862],
  ['Charminar', 17.36157, 78.47467],
  ['HITEC City', 17.4483, 78.3823],
  ['Hyderabad', 17.38504, 78.48667, 'Telangana, India'],
  ['Banjara Hills', 17.40741, 78.4254],
  ['Jubilee Hills', 17.43034, 78.41264],
  ['KBR National Park', 17.4255, 78.42091],
  ['Golconda Fort', 17.38407, 78.40173],
  ['Rajiv Gandhi International Airport', 17.2404, 78.4302],
  ['Birla Mandir', 17.4062, 78.4691],
  ['Necklace Road', 17.4277, 78.4654],
  ['Gachibowli', 17.4401, 78.3489],
  ['Ameerpet', 17.4373, 78.4483],
  ['Inorbit Mall', 17.43429, 78.38585],
  ['NTR Gardens', 17.4126, 78.471],
  ['Vijayawada', 16.5062, 80.648, 'Andhra Pradesh, India'],
  ['Visakhapatnam', 17.6868, 83.2185, 'Andhra Pradesh, India'],
  ['Warangal', 17.9689, 79.5941, 'Telangana, India'],
  ['Bengaluru', 12.9762, 77.6033, 'Karnataka, India'],
  ['Chennai', 13.0827, 80.2707, 'Tamil Nadu, India'],
  ['New Delhi', 28.6139, 77.209, 'Delhi, India'],
  ['Mumbai', 19.076, 72.8777, 'Maharashtra, India'],
].map(([name, lat, lon, desc]) => ({ name, pt: [lat, lon], desc: desc || 'Hyderabad, Telangana' }))
const demo = json('data/sample.json')
const sky = json('data/sky.json')
const cache = new Map()
let lastRouter = 0
function demoKey(ends) {
  const [a, b] = ends
  for (let i = 0; i < 2; i++)
    if (distance(a.pt, places[i].pt) < 18 && distance(b.pt, places[1 - i].pt) < 18) return String(i)
  return ''
}
function parseOSRM(data) {
  return data.routes
    .map((route) => {
      const path = route.geometry.coordinates.map(([lon, lat]) => [lat, lon])
      let offset = 0
      const steps = route.legs[0].steps.map((s) => {
        const m = s.maneuver,
          name = s.name || '',
          type = m.type,
          dir = m.modifier || ''
        const text =
          type === 'arrive'
            ? 'Arrive at your destination'
            : (type === 'depart'
                ? 'Start'
                : type.includes('roundabout')
                  ? 'At the roundabout, take exit ' + (m.exit || 'ahead')
                  : dir === 'straight'
                    ? 'Continue'
                    : dir === 'uturn'
                      ? 'Make a U-turn'
                      : dir
                        ? 'Turn ' + dir
                        : 'Continue') + (name ? ' on ' + name : '')
        const at = offset
        offset += s.geometry.coordinates.length - 1
        return {
          text,
          at: Math.min(at, path.length - 1),
          km: s.distance / 1000,
          sec: s.duration,
          type: type === 'arrive' ? 4 : dir.includes('left') ? 15 : dir.includes('right') ? 10 : 1,
          name,
        }
      })
      return prepare({ path, steps, km: route.distance / 1000, sec: route.duration })
    })
    .filter((r) => r.len > 10 && r.sec > 0)
}
async function routesFor(ends, mode, force = false, avoid = []) {
  if (mode === 'train' || mode === 'bus') {
    const road = await routesFor(ends, 'auto', force, avoid)
    return road.map((r) => {
      const factor = mode === 'train' ? 0.6 : 1.15
      return prepare({
        ...r,
        sec: r.sec * factor,
        approximation: true,
        steps: r.steps.map((s) => ({ ...s, sec: s.sec * factor })),
      })
    })
  }
  const key = demoKey(ends),
    pts = ends.map((e) => e.pt)
  if (key && !force)
    return (await demo)[mode + key].map(({ shape, ...r }) => prepare({ ...r, path: decode(shape) }))
  if (distance(...pts) < 25) throw Error('Choose two points at least 25 m apart.')
  const id = JSON.stringify([pts, mode])
  if (cache.has(id) && !force) return structuredClone(cache.get(id))
  const spec = {
    locations: pts.map(([lat, lon]) => ({ lat, lon })),
    costing: mode,
    units: 'kilometers',
    alternates: 2,
  }
  if (avoid.length)
    spec.exclude_locations = avoid.slice(0, 20).map(({ pt: [lat, lon] }) => ({ lat, lon }))
  let routes
  const start = Math.max(Date.now(), lastRouter + 1100)
  lastRouter = start
  await new Promise((res) => setTimeout(res, start - Date.now()))
  try {
    routes = parseRoutes(
      await json(
        'https://valhalla1.openstreetmap.de/route?json=' + encodeURIComponent(JSON.stringify(spec)),
        13000,
        { headers: { 'X-Client-Id': location.hostname } },
      ),
    )
  } catch {
    if (avoid.length) throw Error('Detour unavailable. Existing trip kept.')
    if (mode === 'motor_scooter')
      throw Error('No scooter route returned. Try another mode or check your connection.')
    const m = { auto: 'car', bicycle: 'bike', pedestrian: 'foot' }[mode]
    const url =
      'https://routing.openstreetmap.de/routed-' +
      m +
      '/route/v1/driving/' +
      pts.map(([y, x]) => x + ',' + y).join(';') +
      '?overview=full&geometries=geojson&alternatives=true&steps=true'
    try {
      routes = parseOSRM(await json(url, 11000))
    } catch {
      throw Error('No route returned. Check your connection or move the pins closer to a road.')
    }
  }
  routes = routes.filter(
    (r) => distance(r.path[0], pts[0]) < 1500 && distance(r.path.at(-1), pts[1]) < 1500,
  )
  if (!routes.length) throw Error('No nearby road found. Choose a point closer to a street.')
  if (cache.size > 15) cache.clear()
  if (!avoid.length) cache.set(id, structuredClone(routes))
  return routes
}
const airURL = (points, mode = 'hourly=us_aqi,pm2_5&forecast_hours=10') =>
  'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' +
  points.map((p) => +p[0].toFixed(3)).join(',') +
  '&longitude=' +
  points.map((p) => +p[1].toFixed(3)).join(',') +
  '&' +
  mode
const weatherURL = ([lat, lon]) =>
  'https://api.open-meteo.com/v1/forecast?latitude=' +
  lat.toFixed(3) +
  '&longitude=' +
  lon.toFixed(3) +
  '&current=temperature_2m,weather_code,wind_speed_10m&hourly=apparent_temperature,precipitation,precipitation_probability&forecast_hours=10'
function average(arr) {
  const valid = arr.filter(Number.isFinite)
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null
}
async function forecast(routes) {
  const pts = [],
    keys = routes.map((r) =>
      [0.05, 0.25, 0.5, 0.75, 0.95].map((f) => {
        const p = at(r, f).map((n) => Math.round(n * 50) / 50)
        let i = pts.findIndex((q) => q[0] === p[0] && q[1] === p[1])
        if (i === -1) i = pts.push(p) - 1
        return i
      }),
    )
  const response = await json(airURL(pts))
  const cells = [response].flat().map((x) => x.hourly)
  return keys.map((indices) => {
    const hourly = indices.map((i) => cells[i])
    for (const h of hourly)
      if (!Number.isFinite(h?.pm2_5?.[0]) || !Number.isFinite(h?.us_aqi?.[0]))
        throw Error('Missing forecasts')
    const avg = (field) => hourly[0].time.map((_, i) => average(hourly.map((h) => h[field][i])))
    return { time: hourly[0].time, us_aqi: avg('us_aqi'), pm2_5: avg('pm2_5') }
  })
}
function choose(routes, pref) {
  const fastest = routes.reduce((a, b) => (a.sec <= b.sec ? a : b))
  const roads = routes.every((r) => Number.isFinite(r.major)),
    air = routes.every((r) => Number.isFinite(r.air?.pm2_5[0]) && !r.air.snapshot)
  // Distance near major corridors is a planning proxy, never a pollution reading.
  const score = (r) => {
    let penalty = roads ? (r.major / fastest.km) * pref.road : 0
    if (air)
      penalty +=
        (pref.pm * (r.air.pm2_5[0] - fastest.air.pm2_5[0])) / Math.max(5, fastest.air.pm2_5[0])
    return r.sec / fastest.sec + penalty
  }
  const pool = routes.filter((r) => r.sec <= fastest.sec * (1 + pref.detour / 100) + 1)
  return [fastest, pool.reduce((a, b) => (score(a) <= score(b) ? a : b))]
}
function via(r) {
  const names = r.steps.filter((s) => s.name && s.name.length < 34).sort((a, b) => b.km - a.km)
  const best = names.find((s) => /Necklace Road|^NH\s?44$/.test(s.name)) || names[0]
  return best
    ? 'via ' + best.name.replace(/(NH|SH)(\d+)/, '$1 $2').replace(/ Road$/, ' Rd')
    : 'Direct route'
}
function localCoords(query) {
  const m = query.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/)
  if (!m || Math.abs(+m[1]) > 85 || Math.abs(+m[2]) > 180) return null
  return { pt: [+m[1], +m[2]], name: query, desc: 'Coordinates' }
}
async function searchOnline(q, center) {
  const url =
    'https://photon.komoot.io/api/?' +
    new URLSearchParams({
      q,
      limit: 7,
      lat: center.lat.toFixed(3),
      lon: center.lng.toFixed(3),
      lang: 'en',
    })
  const data = await json(url, 8000)
  return data.features
    .map((f) => {
      const p = f.properties
      const name = p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || p.city
      const desc = [
        ...new Set([p.locality, p.city, p.state, p.country].filter((n) => n && n !== name)),
      ].join(', ')
      return { name, desc, pt: f.geometry.coordinates.slice(0, 2).reverse() }
    })
    .filter((p) => p.name && p.pt.every(Number.isFinite))
}

// CATALOG
const uiData = {
  en: {
    name: 'English',
    native: 'English',
    ui: {
      title: 'Mappie Navigation',
      distance: 'km',
      minutes: 'min',
      show_on_map: 'POI Layers',
      voice: 'Voice',
      navigate: 'Navigate',
      stop_nav: 'Stop',
      navigating: 'NAVIGATING',
      ask_placeholder: 'Ask Mappie about your route…',
      loading: 'Loading…',
      prev: 'Prev',
      next: 'Next',
      emergency: 'Emergency',
      car: 'Car',
      bike: 'Bike',
      cycle: 'Cycle',
      walk: 'Walk',
      train: 'Train',
      bus: 'Bus',
      step: 'Step',
      of: 'of',
      arrived: 'You have arrived! Great drive!',
      greeting:
        'Hello! I am Mappie, your navigation assistant. Your route from {src} to {dst} is ready. {dist} kilometres, about {mins} minutes. Safe driving!',
      aqi_label: 'AQI',
      heavy: 'Heavy',
      moderate: 'Moderate',
      clear: 'Clear',
      tags_label: 'Tags',
      quick_actions: 'Quick Actions',
      no_details: 'No additional details available',
      traffic_live: 'Live Traffic',
      hide_all: 'Hide All',
      show_all: 'Show All',
      rerouted: 'Rerouted — you were off course.',
    },
  },
  te: {
    name: 'Telugu',
    native: 'తెలుగు',
    ui: {
      title: 'మ్యాపీ నావిగేషన్',
      distance: 'కి.మీ',
      minutes: 'నిమి',
      show_on_map: 'POI లేయర్లు',
      voice: 'వాయిస్',
      navigate: 'నావిగేట్',
      stop_nav: 'ఆపు',
      navigating: 'నావిగేట్ అవుతోంది',
      ask_placeholder: 'మ్యాపీని రూట్ గురించి అడగండి…',
      loading: 'లోడ్ అవుతోంది…',
      prev: 'వెనుక',
      next: 'తర్వాత',
      emergency: 'అత్యవసర',
      car: 'కారు',
      bike: 'బైక్',
      cycle: 'సైకిల్',
      walk: 'నడక',
      train: 'రైలు',
      bus: 'బస్సు',
      step: 'దశ',
      of: 'లో',
      arrived: 'మీరు చేరుకున్నారు! శుభ ప్రయాణం!',
      greeting:
        'నమస్కారం! నేను మ్యాపీ, మీ నావిగేషన్ సహాయకుడిని. {src} నుండి {dst} వరకు మీ మార్గం సిద్ధంగా ఉంది. {dist} కిలోమీటర్లు, దాదాపు {mins} నిమిషాలు. జాగ్రత్తగా వెళ్ళండి!',
      aqi_label: 'వాయు నాణ్యత',
      heavy: 'రద్దీ',
      moderate: 'మధ్యస్థం',
      clear: 'స్వచ్ఛంగా',
      tags_label: 'వివరాలు',
      quick_actions: 'త్వరిత చర్యలు',
      no_details: 'అదనపు వివరాలు అందుబాటులో లేవు',
      traffic_live: 'లైవ్ ట్రాఫిక్',
      hide_all: 'అన్నీ దాచు',
      show_all: 'అన్నీ చూపు',
      rerouted: 'మార్గం మారింది — మీరు మార్గం నుండి తప్పారు.',
    },
  },
  hi: {
    name: 'Hindi',
    native: 'हिंदी',
    ui: {
      title: 'मैपी नेविगेशन',
      distance: 'कि.मी.',
      minutes: 'मिनट',
      show_on_map: 'POI लेयर',
      voice: 'आवाज़',
      navigate: 'नेविगेट करें',
      stop_nav: 'रोकें',
      navigating: 'नेविगेट हो रहा है',
      ask_placeholder: 'मैपी से रूट के बारे में पूछें…',
      loading: 'लोड हो रहा है…',
      prev: 'पिछला',
      next: 'अगला',
      emergency: 'आपातकाल',
      car: 'कार',
      bike: 'बाइक',
      cycle: 'साइकिल',
      walk: 'पैदल',
      train: 'ट्रेन',
      bus: 'बस',
      step: 'चरण',
      of: 'में से',
      arrived: 'आप पहुँच गए! सुरक्षित यात्रा!',
      greeting:
        'नमस्ते! मैं मैपी हूँ, आपका नेविगेशन सहायक। {src} से {dst} तक आपका मार्ग तैयार है। {dist} किलोमीटर, लगभग {mins} मिनट। सुरक्षित यात्रा करें!',
      aqi_label: 'वायु गुणवत्ता',
      heavy: 'भारी ट्रैफिक',
      moderate: 'मध्यम',
      clear: 'साफ़',
      tags_label: 'विवरण',
      quick_actions: 'त्वरित क्रियाएं',
      no_details: 'कोई अतिरिक्त विवरण उपलब्ध नहीं है',
      traffic_live: 'लाइव ट्रैफिक',
      hide_all: 'सब छुपाएं',
      show_all: 'सब दिखाएं',
      rerouted: 'नया मार्ग — आप मार्ग से भटक गए थे।',
    },
  },
  ta: {
    name: 'Tamil',
    native: 'தமிழ்',
    ui: {
      title: 'மேப்பி வழிசெலுத்தல்',
      distance: 'கி.மீ',
      minutes: 'நிமி',
      show_on_map: 'POI அடுக்குகள்',
      voice: 'குரல்',
      navigate: 'வழிசெலுத்து',
      stop_nav: 'நிறுத்து',
      navigating: 'வழிசெலுத்துகிறது',
      ask_placeholder: 'மேப்பியிடம் பாதை பற்றி கேளுங்கள்…',
      loading: 'ஏற்றுகிறது…',
      prev: 'முந்தையது',
      next: 'அடுத்தது',
      emergency: 'அவசரநிலை',
      car: 'கார்',
      bike: 'பைக்',
      cycle: 'சைக்கிள்',
      walk: 'நடை',
      train: 'ரயில்',
      bus: 'பஸ்',
      step: 'படி',
      of: 'இல்',
      arrived: 'நீங்கள் வந்துவிட்டீர்கள்! நல்ல பயணம்!',
      greeting:
        'வணக்கம்! நான் மேப்பி. {src} இலிருந்து {dst} வரை {dist} கிலோமீட்டர், சுமார் {mins} நிமிடங்கள்.',
      aqi_label: 'காற்று தரம்',
      heavy: 'கனமான போக்குவரத்து',
      moderate: 'மிதமான',
      clear: 'தெளிவான',
      tags_label: 'விவரங்கள்',
      quick_actions: 'விரைவு நடவடிக்கைகள்',
      no_details: 'கூடுதல் விவரங்கள் இல்லை',
      traffic_live: 'நேரடி போக்குவரத்து',
      hide_all: 'அனைத்தும் மறை',
      show_all: 'அனைத்தும் காட்டு',
      rerouted: 'புதிய பாதை — நீங்கள் பாதையை விட்டு விலகிவிட்டீர்கள்.',
    },
  },
  kn: {
    name: 'Kannada',
    native: 'ಕನ್ನಡ',
    ui: {
      title: 'ಮ್ಯಾಪಿ ನ್ಯಾವಿಗೇಶನ್',
      distance: 'ಕಿ.ಮೀ',
      minutes: 'ನಿಮಿ',
      show_on_map: 'POI ಲೇಯರ್‌ಗಳು',
      voice: 'ಧ್ವನಿ',
      navigate: 'ನ್ಯಾವಿಗೇಟ್',
      stop_nav: 'ನಿಲ್ಲಿಸು',
      navigating: 'ನ್ಯಾವಿಗೇಟ್ ಆಗುತ್ತಿದೆ',
      ask_placeholder: 'ಮ್ಯಾಪಿಗೆ ರೂಟ್ ಬಗ್ಗೆ ಕೇಳಿ…',
      loading: 'ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
      prev: 'ಹಿಂದೆ',
      next: 'ಮುಂದೆ',
      emergency: 'ತುರ್ತು',
      car: 'ಕಾರು',
      bike: 'ಬೈಕ್',
      cycle: 'ಸೈಕಲ್',
      walk: 'ನಡಿಗೆ',
      train: 'ರೈಲು',
      bus: 'ಬಸ್',
      step: 'ಹಂತ',
      of: 'ರಲ್ಲಿ',
      arrived: 'ನೀವು ತಲುಪಿದ್ದೀರಿ! ಶುಭ ಪ್ರಯಾಣ!',
      greeting:
        'ನಮಸ್ಕಾರ! ನಾನು ಮ್ಯಾಪಿ. {src} ನಿಂದ {dst} ವರೆಗೆ {dist} ಕಿಲೋಮೀಟರ್, ಸುಮಾರು {mins} ನಿಮಿಷ.',
      aqi_label: 'ವಾಯು ಗುಣಮಟ್ಟ',
      heavy: 'ಭಾರೀ ಸಂಚಾರ',
      moderate: 'ಮಧ್ಯಮ',
      clear: 'ಸ್ಪಷ್ಟ',
      tags_label: 'ವಿವರಗಳು',
      quick_actions: 'ತ್ವರಿತ ಕ್ರಿಯೆಗಳು',
      no_details: 'ಹೆಚ್ಚುವರಿ ವಿವರಗಳು ಲಭ್ಯವಿಲ್ಲ',
      traffic_live: 'ನೇರ ಸಂಚಾರ',
      hide_all: 'ಎಲ್ಲ ಮರೆಮಾಡು',
      show_all: 'ಎಲ್ಲ ತೋರಿಸು',
      rerouted: 'ಮಾರ್ಗ ಬದಲಾಯಿಸಲಾಗಿದೆ — ನೀವು ಮಾರ್ಗದಿಂದ ಹೊರಬಂದಿದ್ದೀರಿ.',
    },
  },
  ml: {
    name: 'Malayalam',
    native: 'മലയാളം',
    ui: {
      title: 'മാപ്പി നാവിഗേഷൻ',
      distance: 'കി.മീ',
      minutes: 'മിനി',
      show_on_map: 'POI ലെയറുകൾ',
      voice: 'ശബ്ദം',
      navigate: 'നാവിഗേറ്റ്',
      stop_nav: 'നിർത്തുക',
      navigating: 'നാവിഗേറ്റ് ചെയ്യുന്നു',
      ask_placeholder: 'മാപ്പിയോട് റൂട്ടിനെ കുറിച്ച് ചോദിക്കൂ…',
      loading: 'ലോഡ് ചെയ്യുന്നു…',
      prev: 'മുമ്പ്',
      next: 'അടുത്തത്',
      emergency: 'അടിയന്തരം',
      car: 'കാർ',
      bike: 'ബൈക്ക്',
      cycle: 'സൈക്കിൾ',
      walk: 'നടത്തം',
      train: 'ട്രെയിൻ',
      bus: 'ബസ്',
      step: 'ഘട്ടം',
      of: 'ൽ',
      arrived: 'നിങ്ങൾ എത്തി! സുരക്ഷിത യാത്ര!',
      greeting:
        'നമസ്കാരം! ഞാൻ മാപ്പി. {src} മുതൽ {dst} വരെ {dist} കിലോമീറ്റർ, ഏകദേശം {mins} മിനിറ്റ്.',
      aqi_label: 'വായു ഗുണനിലവാരം',
      heavy: 'കൂടിയ ഗതാഗതം',
      moderate: 'മിതമായ',
      clear: 'ശുദ്ധമായ',
      tags_label: 'വിശദാംശങ്ങൾ',
      quick_actions: 'ദ്രുത നടപടികൾ',
      no_details: 'കൂടുതൽ വിവരങ്ങൾ ലഭ്യമല്ല',
      traffic_live: 'തത്സമയ ഗതാഗതം',
      hide_all: 'എല്ലാം മറയ്ക്കുക',
      show_all: 'എല്ലാം കാണിക്കുക',
      rerouted: 'പുതിയ വഴി — നിങ്ങൾ വഴിതെറ്റി.',
    },
  },
  mr: {
    name: 'Marathi',
    native: 'मराठी',
    ui: {
      title: 'मैपी नेव्हिगेशन',
      distance: 'कि.मी.',
      minutes: 'मिनिट',
      show_on_map: 'POI लेयर',
      voice: 'आवाज',
      navigate: 'नेव्हिगेट करा',
      stop_nav: 'थांबवा',
      navigating: 'नेव्हिगेट होत आहे',
      ask_placeholder: 'मैपीला रूटबद्दल काहीही विचारा…',
      loading: 'लोड होत आहे…',
      prev: 'मागील',
      next: 'पुढील',
      emergency: 'आणीबाणी',
      car: 'कार',
      bike: 'बाईक',
      cycle: 'सायकल',
      walk: 'चालणे',
      train: 'ट्रेन',
      bus: 'बस',
      step: 'पायरी',
      of: 'पैकी',
      arrived: 'तुम्ही पोहोचलात! सुरक्षित प्रवास!',
      greeting: 'नमस्कार! मी मैपी. {src} ते {dst} पर्यंत {dist} किलोमीटर, अंदाजे {mins} मिनिटे.',
      aqi_label: 'हवा गुणवत्ता',
      heavy: 'जड वाहतूक',
      moderate: 'मध्यम',
      clear: 'स्वच्छ',
      tags_label: 'तपशील',
      quick_actions: 'त्वरित क्रिया',
      no_details: 'अतिरिक्त तपशील उपलब्ध नाही',
      traffic_live: 'थेट रहदारी',
      hide_all: 'सर्व लपवा',
      show_all: 'सर्व दाखवा',
      rerouted: 'नवीन मार्ग — तुम्ही मार्गापासून भटकला होता.',
    },
  },
  bn: {
    name: 'Bengali',
    native: 'বাংলা',
    ui: {
      title: 'ম্যাপি নেভিগেশন',
      distance: 'কি.মি',
      minutes: 'মিনিট',
      show_on_map: 'POI স্তর',
      voice: 'ভয়েস',
      navigate: 'নেভিগেট করুন',
      stop_nav: 'থামুন',
      navigating: 'নেভিগেট হচ্ছে',
      ask_placeholder: 'ম্যাপিকে রুট সম্পর্কে জিজ্ঞেস করুন…',
      loading: 'লোড হচ্ছে…',
      prev: 'আগের',
      next: 'পরের',
      emergency: 'জরুরি',
      car: 'গাড়ি',
      bike: 'বাইক',
      cycle: 'সাইকেল',
      walk: 'হাঁটা',
      train: 'ট্রেন',
      bus: 'বাস',
      step: 'ধাপ',
      of: 'এর মধ্যে',
      arrived: 'আপনি পৌঁছে গেছেন! নিরাপদ যাত্রা!',
      greeting:
        'নমস্কার! আমি ম্যাপি। {src} থেকে {dst} পর্যন্ত {dist} কিলোমিটার, প্রায় {mins} মিনিট।',
      aqi_label: 'বায়ু মান',
      heavy: 'ভারী যানজট',
      moderate: 'মাঝারি',
      clear: 'পরিষ্কার',
      tags_label: 'বিবরণ',
      quick_actions: 'দ্রুত পদক্ষেপ',
      no_details: 'কোনো অতিরিক্ত বিবরণ নেই',
      traffic_live: 'সরাসরি যানজট',
      hide_all: 'সব লুকান',
      show_all: 'সব দেখান',
      rerouted: 'নতুন রুট — আপনি রুট থেকে সরে গিয়েছিলেন।',
    },
  },
}
const catalog = {
  hospital: {
    key: 'amenity',
    val: 'hospital',
    icon: 'Hospital',
    label: 'Hospitals',
    color: '#e74c3c',
  },
  pharmacy: {
    key: 'amenity',
    val: 'pharmacy',
    icon: 'Pill',
    label: 'Pharmacy',
    color: '#9b59b6',
  },
  clinic: {
    key: 'amenity',
    val: 'clinic',
    icon: 'Stethoscope',
    label: 'Clinic',
    color: '#c0392b',
  },
  dentist: {
    key: 'amenity',
    val: 'dentist',
    icon: 'SmilePlus',
    label: 'Dentist',
    color: '#8e44ad',
  },
  fuel: {
    key: 'amenity',
    val: 'fuel',
    icon: 'Fuel',
    label: 'Fuel',
    color: '#e67e22',
  },
  car_wash: {
    key: 'amenity',
    val: 'car_wash',
    icon: 'Droplets',
    label: 'Car Wash',
    color: '#2980b9',
  },
  car_repair: {
    key: 'amenity',
    val: 'car_repair',
    icon: 'Wrench',
    label: 'Car Repair',
    color: '#7f8c8d',
  },
  charging: {
    key: 'amenity',
    val: 'charging_station',
    icon: 'BatteryCharging',
    label: 'EV Charging',
    color: '#27ae60',
  },
  restaurant: {
    key: 'amenity',
    val: 'restaurant',
    icon: 'Utensils',
    label: 'Restaurant',
    color: '#e74c3c',
  },
  fast_food: {
    key: 'amenity',
    val: 'fast_food',
    icon: 'Sandwich',
    label: 'Fast Food',
    color: '#e67e22',
  },
  cafe: {
    key: 'amenity',
    val: 'cafe',
    icon: 'Coffee',
    label: 'Cafe',
    color: '#8B4513',
  },
  food_court: {
    key: 'amenity',
    val: 'food_court',
    icon: 'Soup',
    label: 'Food Court',
    color: '#d35400',
  },
  bar: {
    key: 'amenity',
    val: 'bar',
    icon: 'Martini',
    label: 'Bars',
    color: '#c0392b',
  },
  pub: {
    key: 'amenity',
    val: 'pub',
    icon: 'Beer',
    label: 'Pubs',
    color: '#922b21',
  },
  ice_cream: {
    key: 'amenity',
    val: 'ice_cream',
    icon: 'IceCreamCone',
    label: 'Ice Cream',
    color: '#f06292',
  },
  hotel: {
    key: 'tourism',
    val: 'hotel',
    icon: 'Hotel',
    label: 'Hotels',
    color: '#3498db',
  },
  guest_house: {
    key: 'tourism',
    val: 'guest_house',
    icon: 'House',
    label: 'Guest House',
    color: '#2980b9',
  },
  hostel: {
    key: 'tourism',
    val: 'hostel',
    icon: 'Bed',
    label: 'Hostel',
    color: '#1abc9c',
  },
  motel: {
    key: 'tourism',
    val: 'motel',
    icon: 'BedDouble',
    label: 'Motel',
    color: '#16a085',
  },
  supermarket: {
    key: 'shop',
    val: 'supermarket',
    icon: 'ShoppingCart',
    label: 'Supermarket',
    color: '#1565c0',
  },
  convenience: {
    key: 'shop',
    val: 'convenience',
    icon: 'Store',
    label: 'Convenience',
    color: '#0288d1',
  },
  mall: {
    key: 'shop',
    val: 'mall',
    icon: 'ShoppingBag',
    label: 'Malls',
    color: '#e91e63',
  },
  clothes: {
    key: 'shop',
    val: 'clothes',
    icon: 'Shirt',
    label: 'Clothing',
    color: '#e040fb',
  },
  electronics: {
    key: 'shop',
    val: 'electronics',
    icon: 'Tv',
    label: 'Electronics',
    color: '#304ffe',
  },
  mobile_phone: {
    key: 'shop',
    val: 'mobile_phone',
    icon: 'Smartphone',
    label: 'Mobile Shop',
    color: '#1976d2',
  },
  station: {
    key: 'railway',
    val: 'station',
    icon: 'TrainFront',
    label: 'Train Station',
    color: '#1abc9c',
  },
  bus_station: {
    key: 'amenity',
    val: 'bus_station',
    icon: 'BusFront',
    label: 'Bus Stand',
    color: '#27ae60',
  },
  bus_stop: {
    key: 'highway',
    val: 'bus_stop',
    icon: 'Bus',
    label: 'Bus Stop',
    color: '#2ecc71',
  },
  taxi: {
    key: 'amenity',
    val: 'taxi',
    icon: 'CarTaxiFront',
    label: 'Taxi Stand',
    color: '#f1c40f',
  },
  parking: {
    key: 'amenity',
    val: 'parking',
    icon: 'SquareParking',
    label: 'Parking',
    color: '#546e7a',
  },
  bicycle_rental: {
    key: 'amenity',
    val: 'bicycle_rental',
    icon: 'Bike',
    label: 'Bike Rental',
    color: '#43a047',
  },
  atm: {
    key: 'amenity',
    val: 'atm',
    icon: 'Banknote',
    label: 'ATM',
    color: '#16a085',
  },
  bank: {
    key: 'amenity',
    val: 'bank',
    icon: 'Landmark',
    label: 'Bank',
    color: '#2c3e50',
  },
  police: {
    key: 'amenity',
    val: 'police',
    icon: 'Shield',
    label: 'Police',
    color: '#2c3e50',
  },
  fire_station: {
    key: 'amenity',
    val: 'fire_station',
    icon: 'Flame',
    label: 'Fire Station',
    color: '#c0392b',
  },
  post_office: {
    key: 'amenity',
    val: 'post_office',
    icon: 'Mail',
    label: 'Post Office',
    color: '#e53935',
  },
  school: {
    key: 'amenity',
    val: 'school',
    icon: 'School',
    label: 'School',
    color: '#d35400',
  },
  college: {
    key: 'amenity',
    val: 'college',
    icon: 'GraduationCap',
    label: 'College',
    color: '#f39c12',
  },
  library: {
    key: 'amenity',
    val: 'library',
    icon: 'Library',
    label: 'Library',
    color: '#795548',
  },
  attraction: {
    key: 'tourism',
    val: 'attraction',
    icon: 'Camera',
    label: 'Attractions',
    color: '#8e44ad',
  },
  viewpoint: {
    key: 'tourism',
    val: 'viewpoint',
    icon: 'Binoculars',
    label: 'Viewpoints',
    color: '#d35400',
  },
  museum: {
    key: 'tourism',
    val: 'museum',
    icon: 'Landmark',
    label: 'Museums',
    color: '#7d3c98',
  },
  theme_park: {
    key: 'tourism',
    val: 'theme_park',
    icon: 'FerrisWheel',
    label: 'Theme Parks',
    color: '#e91e63',
  },
  zoo: {
    key: 'tourism',
    val: 'zoo',
    icon: 'PawPrint',
    label: 'Zoos',
    color: '#2e7d32',
  },
  park: {
    key: 'leisure',
    val: 'park',
    icon: 'TreePine',
    label: 'Parks',
    color: '#27ae60',
  },
  playground: {
    key: 'leisure',
    val: 'playground',
    icon: 'TentTree',
    label: 'Playground',
    color: '#43a047',
  },
  cinema: {
    key: 'amenity',
    val: 'cinema',
    icon: 'Clapperboard',
    label: 'Cinema',
    color: '#7b1fa2',
  },
  theatre: {
    key: 'amenity',
    val: 'theatre',
    icon: 'Drama',
    label: 'Theatre',
    color: '#6a1b9a',
  },
  gym: {
    key: 'leisure',
    val: 'fitness_centre',
    icon: 'Dumbbell',
    label: 'Gym',
    color: '#e53935',
  },
  swimming: {
    key: 'leisure',
    val: 'swimming_pool',
    icon: 'Waves',
    label: 'Swimming Pool',
    color: '#0277bd',
  },
  spa: {
    key: 'leisure',
    val: 'spa',
    icon: 'Flower2',
    label: 'Spa',
    color: '#00838f',
  },
  temple: {
    key: 'amenity',
    val: 'place_of_worship',
    icon: 'Church',
    label: 'Temple/Mosque',
    color: '#ff8f00',
  },
  toilet: {
    key: 'amenity',
    val: 'toilets',
    icon: 'Toilet',
    label: 'Toilets',
    color: '#607d8b',
  },
  water: {
    key: 'amenity',
    val: 'drinking_water',
    icon: 'Droplets',
    label: 'Water',
    color: '#0288d1',
  },
  wifi: {
    key: 'amenity',
    val: 'internet_cafe',
    icon: 'Wifi',
    label: 'Internet/WiFi',
    color: '#039be5',
  },
}
const partners = {
  station: [
    ['Book on IRCTC', 'https://www.irctc.co.in'],
    ['View on Railyatri', 'https://www.railyatri.in'],
  ],
  bus_station: [
    ['Book APSRTC', 'https://www.apsrtconline.in'],
    ['Book on RedBus', 'https://www.redbus.in'],
    ['AbhiBus', 'https://www.abhibus.com'],
  ],
  bus_stop: [
    ['APSRTC', 'https://www.apsrtconline.in'],
    ['RedBus', 'https://www.redbus.in'],
  ],
  hotel: [
    ['Book on MakeMyTrip', 'https://www.makemytrip.com/hotels/'],
    ['Book on OYO', 'https://www.oyorooms.com'],
    ['Booking.com', 'https://www.booking.com'],
    ['Goibibo Hotels', 'https://www.goibibo.com/hotels/'],
  ],
  hostel: [
    ['OYO', 'https://www.oyorooms.com'],
    ['Booking.com', 'https://www.booking.com'],
  ],
  motel: [['OYO', 'https://www.oyorooms.com']],
  guest_house: [
    ['OYO', 'https://www.oyorooms.com'],
    ['Booking.com', 'https://www.booking.com'],
  ],
  hospital: [
    ['Book on Practo', 'https://www.practo.com'],
    ['Apollo 247', 'https://www.apollo247.com'],
    ['1mg Consult', 'https://www.1mg.com'],
  ],
  clinic: [
    ['Book on Practo', 'https://www.practo.com'],
    ['1mg', 'https://www.1mg.com'],
  ],
  pharmacy: [
    ['Order on PharmEasy', 'https://www.pharmeasy.in'],
    ['1mg Medicine', 'https://www.1mg.com'],
    ['NetMeds', 'https://www.netmeds.com'],
  ],
  dentist: [['Book on Practo', 'https://www.practo.com']],
  restaurant: [
    ['Order on Swiggy', 'https://www.swiggy.com'],
    ['Order on Zomato', 'https://www.zomato.com'],
    ['View on Dineout', 'https://www.dineout.co.in'],
  ],
  fast_food: [
    ['Order on Swiggy', 'https://www.swiggy.com'],
    ['Order on Zomato', 'https://www.zomato.com'],
  ],
  cafe: [
    ['Order on Swiggy', 'https://www.swiggy.com'],
    ['Order on Zomato', 'https://www.zomato.com'],
  ],
  food_court: [
    ['Swiggy', 'https://www.swiggy.com'],
    ['Zomato', 'https://www.zomato.com'],
  ],
  bar: [
    ['View on Zomato', 'https://www.zomato.com'],
    ['Dineout', 'https://www.dineout.co.in'],
  ],
  fuel: [
    ['Check Prices', 'https://www.mypetrolprice.com'],
    ['Indian Oil', 'https://iocl.com'],
    ['HPCL', 'https://hindustanpetroleum.com'],
  ],
  charging: [
    ['Tata Power EZ', 'https://www.tatapower-ez.com'],
    ['Ather Grid', 'https://www.atherenergy.com'],
  ],
  supermarket: [
    ['Order on Blinkit', 'https://blinkit.com'],
    ['Order on Zepto', 'https://www.zeptonow.com'],
    ['BigBasket', 'https://www.bigbasket.com'],
    ['Swiggy Instamart', 'https://www.swiggy.com/instamart'],
  ],
  convenience: [
    ['Blinkit', 'https://blinkit.com'],
    ['Zepto', 'https://www.zeptonow.com'],
  ],
  mall: [
    ['Myntra Fashion', 'https://www.myntra.com'],
    ['Amazon India', 'https://www.amazon.in'],
    ['Book at BookMyShow', 'https://www.bookmyshow.com'],
  ],
  clothes: [
    ['Myntra', 'https://www.myntra.com'],
    ['Ajio', 'https://www.ajio.com'],
  ],
  electronics: [
    ['Croma', 'https://www.croma.com'],
    ['Amazon Electronics', 'https://www.amazon.in/electronics'],
    ['Flipkart', 'https://www.flipkart.com/electronics'],
  ],
  mobile_phone: [
    ['Amazon India', 'https://www.amazon.in'],
    ['Flipkart', 'https://www.flipkart.com'],
  ],
  attraction: [
    ['View on TripAdvisor', 'https://www.tripadvisor.in'],
    ['Google Maps', 'https://maps.google.com'],
  ],
  museum: [
    ['TripAdvisor', 'https://www.tripadvisor.in'],
    ['BookMyShow', 'https://www.bookmyshow.com'],
  ],
  theme_park: [
    ['Book on BookMyShow', 'https://www.bookmyshow.com'],
    ['TripAdvisor', 'https://www.tripadvisor.in'],
  ],
  zoo: [
    ['TripAdvisor', 'https://www.tripadvisor.in'],
    ['BookMyShow', 'https://www.bookmyshow.com'],
  ],
  cinema: [
    ['Book on BookMyShow', 'https://www.bookmyshow.com'],
    ['Paytm Movies', 'https://movies.paytm.com'],
  ],
  gym: [['Cult.fit', 'https://www.cult.fit']],
  taxi: [
    ['Ola Cab', 'https://www.olacabs.com'],
    ['Uber', 'https://www.uber.com/in/en/'],
    ['Rapido', 'https://rapido.bike'],
  ],
  parking: [['Park+ App', 'https://www.parkplus.io']],
  bicycle_rental: [
    ['Yulu', 'https://www.yulu.bike'],
    ['Rapido Bike', 'https://rapido.bike'],
  ],
  temple: [
    ['TripAdvisor', 'https://www.tripadvisor.in'],
    ['Google Maps', 'https://maps.google.com'],
  ],
  park: [['TripAdvisor', 'https://www.tripadvisor.in']],
  swimming: [['Cult.fit', 'https://www.cult.fit']],
  bank: [['Google Maps', 'https://maps.google.com']],
  post_office: [['India Post', 'https://www.indiapost.gov.in']],
  atm: [['Google Maps', 'https://maps.google.com']],
}

// CUES

// Local maneuver vocabulary. Keep place names, exit numbers and the original
// instruction available even when the network or speech engine is offline.
const phraseBook = {
  en: 'Start|Continue straight|Turn left|Turn right|Bear left|Bear right|Make a sharp left|Make a sharp right|Make a U-turn|Keep left|Keep right|Enter the roundabout|Leave the roundabout|Merge|Take the exit|Continue|Take the ferry|Destination|Exit|metres ahead|Toll|Tunnel|Ferry|Merge|Roundabout|Distance|Time|Weather|Next turn|Route|Traffic unavailable|No current data|Directions|Stay on this road|Destination on the left|Destination on the right|Ramp',
  te: 'ప్రారంభించండి|నేరుగా వెళ్లండి|ఎడమకు తిరగండి|కుడికి తిరగండి|కొద్దిగా ఎడమకు వెళ్లండి|కొద్దిగా కుడికి వెళ్లండి|ఎడమ వైపు మలుపు తిరగండి|కుడి వైపు మలుపు తిరగండి|యూ టర్న్ తీసుకోండి|ఎడమ వైపున ఉండండి|కుడి వైపున ఉండండి|రౌండబౌట్‌లోకి వెళ్లండి|రౌండబౌట్ నుండి బయటకు రండి|ప్రధాన రోడ్డులో కలవండి|నిష్క్రమణ తీసుకోండి|కొనసాగండి|ఫెర్రీ ఎక్కండి|గమ్యస్థానం|నిష్క్రమణ|మీటర్ల తర్వాత|టోల్|సొరంగం|ఫెర్రీ|మార్గాల కలయిక|రౌండబౌట్|దూరం|సమయం|వాతావరణం|తదుపరి మలుపు|మార్గం|ట్రాఫిక్ సమాచారం అందుబాటులో లేదు|తాజా సమాచారం లేదు|దిశలు|ఈ రోడ్డులోనే ఉండండి|గమ్యస్థానం ఎడమవైపు ఉంది|గమ్యస్థానం కుడివైపు ఉంది|ర్యాంప్',
  hi: 'शुरू करें|सीधे जाएँ|बाएँ मुड़ें|दाएँ मुड़ें|थोड़ा बाएँ मुड़ें|थोड़ा दाएँ मुड़ें|तेज़ बायाँ मोड़ लें|तेज़ दायाँ मोड़ लें|यू-टर्न लें|बाएँ रहें|दाएँ रहें|गोल चक्कर में प्रवेश करें|गोल चक्कर से निकलें|मुख्य सड़क में मिलें|निकास लें|आगे बढ़ें|फ़ेरी लें|गंतव्य|निकास|मीटर के बाद|टोल|सुरंग|फ़ेरी|मिलने वाली सड़क|गोल चक्कर|दूरी|समय|मौसम|अगला मोड़|मार्ग|यातायात की जानकारी उपलब्ध नहीं|ताज़ा जानकारी नहीं|दिशाएँ|इसी सड़क पर रहें|गंतव्य बाईं ओर है|गंतव्य दाईं ओर है|रैंप',
  ta: 'தொடங்கவும்|நேராகச் செல்லவும்|இடதுபுறம் திரும்பவும்|வலதுபுறம் திரும்பவும்|சற்று இடதுபுறம் செல்லவும்|சற்று வலதுபுறம் செல்லவும்|இடதுபுறம் கூர்மையாகத் திரும்பவும்|வலதுபுறம் கூர்மையாகத் திரும்பவும்|யூ டர்ன் எடுக்கவும்|இடப்புறம் செல்லவும்|வலப்புறம் செல்லவும்|ரவுண்டானாவில் நுழையவும்|ரவுண்டானாவிலிருந்து வெளியேறவும்|சாலையுடன் இணையவும்|வெளியேறும் வழியை எடுக்கவும்|தொடரவும்|படகில் செல்லவும்|இலக்கு|வெளியேறும் வழி|மீட்டருக்குப் பின்|சுங்கம்|சுரங்கப்பாதை|படகு|இணைப்பு|ரவுண்டானா|தூரம்|நேரம்|வானிலை|அடுத்த திருப்பம்|வழி|போக்குவரத்துத் தகவல் இல்லை|தற்போதைய தரவு இல்லை|வழிமுறைகள்|இதே சாலையில் செல்லவும்|இலக்கு இடதுபுறத்தில் உள்ளது|இலக்கு வலதுபுறத்தில் உள்ளது|சாய்வுப் பாதை',
  kn: 'ಪ್ರಾರಂಭಿಸಿ|ನೇರವಾಗಿ ಹೋಗಿ|ಎಡಕ್ಕೆ ತಿರುಗಿ|ಬಲಕ್ಕೆ ತಿರುಗಿ|ಸ್ವಲ್ಪ ಎಡಕ್ಕೆ ಹೋಗಿ|ಸ್ವಲ್ಪ ಬಲಕ್ಕೆ ಹೋಗಿ|ತೀವ್ರ ಎಡ ತಿರುವು ತೆಗೆದುಕೊಳ್ಳಿ|ತೀವ್ರ ಬಲ ತಿರುವು ತೆಗೆದುಕೊಳ್ಳಿ|ಯು ಟರ್ನ್ ತೆಗೆದುಕೊಳ್ಳಿ|ಎಡದಲ್ಲಿರಿ|ಬಲದಲ್ಲಿರಿ|ವೃತ್ತವನ್ನು ಪ್ರವೇಶಿಸಿ|ವೃತ್ತದಿಂದ ಹೊರಬನ್ನಿ|ಮುಖ್ಯ ರಸ್ತೆಗೆ ಸೇರಿ|ನಿರ್ಗಮನ ತೆಗೆದುಕೊಳ್ಳಿ|ಮುಂದುವರಿಯಿರಿ|ದೋಣಿ ಹತ್ತಿ|ಗಮ್ಯಸ್ಥಾನ|ನಿರ್ಗಮನ|ಮೀಟರ್ ನಂತರ|ಟೋಲ್|ಸುರಂಗ|ದೋಣಿ|ಸೇರುವ ರಸ್ತೆ|ವೃತ್ತ|ದೂರ|ಸಮಯ|ಹವಾಮಾನ|ಮುಂದಿನ ತಿರುವು|ಮಾರ್ಗ|ಸಂಚಾರ ಮಾಹಿತಿ ಲಭ್ಯವಿಲ್ಲ|ಪ್ರಸ್ತುತ ಮಾಹಿತಿ ಇಲ್ಲ|ನಿರ್ದೇಶನಗಳು|ಈ ರಸ್ತೆಯಲ್ಲೇ ಇರಿ|ಗಮ್ಯಸ್ಥಾನ ಎಡದಲ್ಲಿದೆ|ಗಮ್ಯಸ್ಥಾನ ಬಲದಲ್ಲಿದೆ|ರ‍್ಯಾಂಪ್',
  ml: 'ആരംഭിക്കുക|നേരെ പോകുക|ഇടത്തേക്ക് തിരിയുക|വലത്തേക്ക് തിരിയുക|അൽപ്പം ഇടത്തേക്ക് പോകുക|അൽപ്പം വലത്തേക്ക് പോകുക|കുത്തനെ ഇടത്തേക്ക് തിരിയുക|കുത്തനെ വലത്തേക്ക് തിരിയുക|യു ടേൺ എടുക്കുക|ഇടത് വശം ചേരുക|വലത് വശം ചേരുക|റൗണ്ടാനയിൽ പ്രവേശിക്കുക|റൗണ്ടാനയിൽ നിന്ന് പുറത്തുകടക്കുക|പ്രധാന റോഡിൽ ചേരുക|പുറത്തേക്കുള്ള വഴി എടുക്കുക|തുടരുക|കടത്തുവള്ളം കയറുക|ലക്ഷ്യസ്ഥാനം|പുറത്തേക്കുള്ള വഴി|മീറ്റർ കഴിഞ്ഞ്|ടോൾ|തുരങ്കം|കടത്തുവള്ളം|റോഡുകൾ ചേരുന്നു|റൗണ്ടാന|ദൂരം|സമയം|കാലാവസ്ഥ|അടുത്ത തിരിവ്|പാത|ഗതാഗത വിവരം ലഭ്യമല്ല|നിലവിലെ വിവരമില്ല|വഴിനിർദ്ദേശങ്ങൾ|ഇതേ റോഡിൽ തുടരുക|ലക്ഷ്യസ്ഥാനം ഇടതുവശത്താണ്|ലക്ഷ്യസ്ഥാനം വലതുവശത്താണ്|റാമ്പ്',
  mr: 'सुरू करा|सरळ जा|डावीकडे वळा|उजवीकडे वळा|थोडे डावीकडे वळा|थोडे उजवीकडे वळा|तीव्र डावे वळण घ्या|तीव्र उजवे वळण घ्या|यू टर्न घ्या|डावीकडे रहा|उजवीकडे रहा|गोल चौकात शिरा|गोल चौकातून बाहेर पडा|मुख्य रस्त्यावर या|बाहेर पडण्याचा रस्ता घ्या|पुढे जा|फेरी घ्या|गंतव्य|बाहेर पडण्याचा मार्ग|मीटर नंतर|टोल|बोगदा|फेरी|रस्ते एकत्र येतात|गोल चौक|अंतर|वेळ|हवामान|पुढचे वळण|मार्ग|वाहतूक माहिती उपलब्ध नाही|ताजी माहिती नाही|दिशा|याच रस्त्यावर रहा|गंतव्य डावीकडे आहे|गंतव्य उजवीकडे आहे|रॅम्प',
  bn: 'শুরু করুন|সোজা যান|বাঁদিকে ঘুরুন|ডানদিকে ঘুরুন|সামান্য বাঁদিকে যান|সামান্য ডানদিকে যান|তীক্ষ্ণ বাঁ মোড় নিন|তীক্ষ্ণ ডান মোড় নিন|ইউ টার্ন নিন|বাঁদিকে থাকুন|ডানদিকে থাকুন|গোলচত্বরে প্রবেশ করুন|গোলচত্বর থেকে বের হন|মূল রাস্তায় মিশুন|প্রস্থান পথ নিন|এগিয়ে যান|ফেরি নিন|গন্তব্য|প্রস্থান|মিটার পরে|টোল|সুড়ঙ্গ|ফেরি|রাস্তার সংযোগ|গোলচত্বর|দূরত্ব|সময়|আবহাওয়া|পরের মোড়|পথ|ট্রাফিক তথ্য নেই|বর্তমান তথ্য নেই|দিকনির্দেশ|এই রাস্তায় থাকুন|গন্তব্য বাঁদিকে|গন্তব্য ডানদিকে|র‍্যাম্প',
}
const speechKeys = Object.keys(phraseBook)
const cues = Object.fromEntries(
  speechKeys.map((code) => [code + '-IN', [uiData[code].native, ...phraseBook[code].split('|')]]),
)
const words = (lang) => cues[lang]?.slice(1) || cues['en-IN'].slice(1)
function turn(s) {
  const t = s.text.toLowerCase(),
    left = t.includes('left'),
    right = t.includes('right')
  if ([4, 5, 6].includes(s.type) || /destination|arriv/.test(t)) return left ? 34 : right ? 35 : 17
  if (/exit the roundabout/.test(t) || s.type === 27) return 12
  if (s.type === 26 || /roundabout/.test(t)) return 11
  if (/u.turn|uturn/.test(t)) return 8
  if (/merge/.test(t)) return 13
  if (/ferry/.test(t)) return 16
  if (/exit/.test(t)) return 14
  if (/ramp/.test(t)) return 36
  if (/sharp/.test(t)) return left ? 6 : 7
  if (/bear|slight/.test(t)) return left ? 4 : right ? 5 : 1
  if (/keep|stay/.test(t)) return left ? 9 : right ? 10 : 1
  if (/turn/.test(t)) return left ? 2 : right ? 3 : 1
  if (/^(drive|bike|walk|start|head) /.test(t)) return 0
  return /straight/.test(t) ? 1 : 15
}
function turnSymbol(s) {
  return (
    [
      'Navigation2',
      'MoveUp',
      'CornerUpLeft',
      'CornerUpRight',
      'MoveUpLeft',
      'MoveUpRight',
      'Undo2',
      'Redo2',
      'RotateCcw',
      'ArrowUpLeft',
      'ArrowUpRight',
      'RotateCw',
      'MoveUpRight',
      'GitMerge',
      'Signpost',
      'MoveUp',
      'Waves',
      'Flag',
    ][turn(s)] || ([34, 35].includes(turn(s)) ? 'Flag' : 'Signpost')
  )
}
function warning(lang, s) {
  let terms = words(lang)
  return [/\btoll/i, /tunnel/i, /ferry/i, /merg/i, /roundabout/i]
    .map((rx, i) =>
      rx.test(s.text) || (i === 4 && [26, 27].includes(s.type)) ? terms[20 + i] : null,
    )
    .filter(Boolean)
    .join(' · ')
}
function cue(lang, s, meters) {
  if (lang === 'en-IN' || !cues[lang]) return (meters ? 'In ' + meters + ' metres, ' : '') + s.text
  const d = words(lang),
    action = turn(s),
    parts = [d[action]]
  if ([13, 14, 36].includes(action) && /left|right/i.test(s.text))
    parts.push(d[/left/i.test(s.text) ? 9 : 10])
  const exit = s.text.match(/(?:take the |exit )([0-9]+)(?:st|nd|rd|th)?/i)
  if (exit && [11, 14].includes(action)) parts.push(d[18] + ' ' + exit[1])
  if (action === 0) {
    const heading = s.text.match(/\b(north|south)?(east|west)\b|\b(north|south)\b/i)
    if (heading)
      parts.push(
        heading[0]
          .toUpperCase()
          .replace('NORTH', 'N')
          .replace('SOUTH', 'S')
          .replace('EAST', 'E')
          .replace('WEST', 'W'),
      )
  }
  if (s.name && !s.name.includes('undefined')) parts.push(s.name)
  return (meters ? meters + ' ' + d[19] + ', ' : '') + parts.join(' · ')
}

// ATLAS

const { L } = window
const map = L.map('map', {
  zoomControl: false,
  attributionControl: false,
  zoomSnap: 0.05,
  zoomDelta: 0.75,
  minZoom: 3,
  maxZoom: 19,
  worldCopyJump: true,
  preferCanvas: false,
  zoomAnimation: true,
}).setView([17.421, 78.474], 14)
const flags = { sat: false, water: false, parks: false, air: false }
const pane = (name, z) => {
  const el = map.createPane(name)
  el.style.zIndex = z
  el.style.pointerEvents = 'none'
  return el
}
pane('terrain', 240)
pane('atmos', 300)
pane('names', 360)
// The speed badge stays above traffic, routes and weather pins, under popups.
pane('speed', 640)
const labels = L.DomUtil.create('canvas', 'leaflet-zoom-hide', map.getPane('names'))
labels.style.position = 'absolute'
const sat = L.tileLayer(satURL, {
  maxZoom: 19,
  maxNativeZoom: 18,
  pane: 'tilePane',
  updateWhenIdle: true,
  keepBuffer: 1,
})
let errorTime = 0
function tileError(text) {
  if (Date.now() - errorTime > 25000) {
    errorTime = Date.now()
    window.dispatchEvent(new CustomEvent('maperror', { detail: text }))
  }
}
sat.on('tileerror', () =>
  tileError('Satellite imagery unavailable here. Try zooming out or switch to Streets.'),
)
// Street-map colours follow the light or dark theme (assets/theme/theme.js).
const tone = (color) => window.mappieTheme?.map(color) ?? color
function title(p) {
  // Street-map labels follow the chosen language when the map data carries it.
  const code = document.documentElement.lang.slice(0, 2)
  const local = code !== 'en' && (p['name:' + code] || (code === 'mr' && p['name:hi']))
  return local || p['name:en'] || p['name:latin'] || p.name || ''
}
function style(layer, c, p, z) {
  let water = flags.water,
    parks = flags.parks
  if (
    flags.sat &&
    !(
      (water && ['waterway', 'water'].includes(layer)) ||
      (parks && ['park', 'landcover', 'landuse'].includes(layer))
    )
  )
    return
  switch (layer) {
    case 'landcover':
      if (['wood', 'grass', 'wetland', 'scrub', 'meadow', 'forest'].includes(c))
        return [parks ? '#42c686a8' : c === 'wood' ? '#a8deaf' : '#9fe3bc']
      break
    case 'park':
      if (c !== 'historic') return [parks ? '#50c780aa' : '#ade7cb']
      break
    case 'landuse':
      if (
        [
          'recreation_ground',
          'cemetery',
          'playground',
          'pitch',
          'park',
          'garden',
          'grass',
          'golf_course',
          'village_green',
        ].includes(c)
      )
        return [parks ? '#4ecc83aa' : '#b4e8c7']
      if (flags.sat) return
      if (['school', 'college', 'university', 'kindergarten'].includes(c)) return ['#e6e6ee']
      if (['hospital'].includes(c)) return ['#f7e4e5']
      if (['industrial', 'railway', 'commercial', 'retail'].includes(c)) return ['#e9e9e6']
      if (c === 'military') return ['#d9e9d9']
      break
    case 'waterway':
      if (!['drain', 'ditch'].includes(c) || water)
        return [
          water ? '#1388ed' : '#91cef0',
          c === 'river' ? (water ? 4 : 2.8) : water ? 2.3 : 1.4,
        ]
      break
    case 'water':
      return [water ? (c === 'river' ? '#0986e9' : '#63b9ec') : '#96cdf6']
    case 'aeroway':
      return ['#d7dcdf', c === 'runway' ? 8 : c === 'taxiway' ? 2 : 0]
    case 'building':
      return ['#dfe1df']
    case 'boundary':
      if (z <= 10 && (p.admin_level || 0) <= 4) return ['#a6a8ba', 1.4, [4, 3]]
      break
  }
}
function paint(canvas, vt, { x, y, z }) {
  const d = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)),
    size = 512,
    scale = d * size
  canvas.width = canvas.height = scale
  const ctx = canvas.getContext('2d')
  ctx.scale(d, d)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (!flags.sat) {
    ctx.fillStyle = tone('#eaecf3')
    ctx.fillRect(0, 0, size, size)
  }
  const names = (canvas.names = []),
    roads = {},
    groups = {}
  const stroke = (path, col, w = 1, dash = []) => {
    ctx.strokeStyle = tone(col)
    ctx.lineWidth = w
    ctx.setLineDash(dash)
    ctx.stroke(path)
  }
  for (const key of [
    'landuse',
    'landcover',
    'park',
    'aeroway',
    'waterway',
    'water',
    'building',
    'boundary',
    'transportation',
    'place',
    'water_name',
    'transportation_name',
    'poi',
  ]) {
    const layer = vt[key]
    if (!layer || (key === 'building' && map.getZoom() <= 15.05)) continue
    const text = ['place', 'water_name', 'transportation_name', 'poi'].includes(key)
    if (key === 'transportation' && flags.sat) continue
    const s = size / layer.extent
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i),
        p = f.properties,
        c = p.class,
        n = title(p)
      if (text) {
        if (
          !n ||
          n.length > 34 ||
          (key === 'poi' &&
            (z < 14 ||
              p.rank > 4 ||
              ![
                'hospital',
                'park',
                'railway',
                'attraction',
                'museum',
                'stadium',
                'shopping',
              ].includes(c))) ||
          (key === 'transportation_name' &&
            (z < 14 || !['trunk', 'primary', 'secondary', 'tertiary'].includes(c))) ||
          (key === 'place' && ['continent', 'island', 'hamlet', 'isolated_dwelling'].includes(c))
        )
          continue
        let l = f.loadGeometry()[0],
          a = l[Math.floor(l.length / 2)]
        if (!a || a.x < 0 || a.y < 0 || a.x >= layer.extent || a.y >= layer.extent) continue
        const pt = tileLL(x + a.x / layer.extent, y + a.y / layer.extent, z)
        names.push({ pt, n, c, key, rank: p.rank || 15 })
        continue
      }
      let path
      if (key === 'transportation') {
        if (f.type !== 2 || c.endsWith('_construction') || c === 'ferry') continue
        path = roads[c] ??= new Path2D()
      } else {
        const styleKey = style(key, c, p, z)
        if (!styleKey) continue
        const id = key + styleKey.join(':')
        path = (groups[id] ??= { path: new Path2D(), styleKey }).path
      }
      for (let line of f.loadGeometry()) {
        path.moveTo(line[0].x * s, line[0].y * s)
        for (let j = 1; j < line.length; j++) path.lineTo(line[j].x * s, line[j].y * s)
        if (f.type === 3) path.closePath()
      }
    }
  }
  for (let {
    path,
    styleKey: [color, w, dash],
  } of Object.values(groups)) {
    if (w) stroke(path, color, w, dash)
    else {
      ctx.fillStyle = tone(color)
      ctx.fill(path)
    }
  }
  const fac = z < 9 ? 0.35 : z < 11 ? 0.55 : z < 12 ? 0.75 : z < 13 ? 0.87 : z >= 14 ? 1.24 : 1
  const widths = {
    path: 0.85,
    track: 1,
    service: 1.55,
    minor: 2.38,
    tertiary: 4.3,
    secondary: 5.4,
    primary: 6.4,
    trunk: 7,
    motorway: 7.7,
  }
  for (let [k, w] of Object.entries(widths))
    if (roads[k] && w > 3) stroke(roads[k], '#d4d7d3', w * fac + 1.7)
  for (let [k, w] of Object.entries(widths))
    if (roads[k]) stroke(roads[k], w >= 6.5 ? '#fff1c7' : w > 6 ? '#fff5d8' : '#ffffff', w * fac)
  if (roads.rail) {
    stroke(roads.rail, '#c6cbcd', 2)
    stroke(roads.rail, '#f8f9f9', 1, [4, 4])
  }
  if (roads.transit) stroke(roads.transit, '#c4ccda', 1.1, [2, 2])
}
const grid = new (L.GridLayer.extend({
  createTile(coords, done) {
    const canvas = document.createElement('canvas')
    const z = coords.z - 1
    getTile(z, coords.x, coords.y)
      .then((l) => {
        canvas.repaint = () => paint(canvas, l, { ...coords, z })
        canvas.repaint()
        done(null, canvas)
        queueLabels()
      })
      .catch(() => {
        if (!flags.sat) {
          const img = new Image()
          img.onload = () => {
            canvas.width = canvas.height = 512
            canvas.getContext('2d').drawImage(img, 0, 0, 512, 512)
          }
          img.onerror = () =>
            tileError('Map tiles could not load. Check your connection and try zooming again.')
          img.src =
            'https://basemaps.cartocdn.com/' +
            (window.mappieTheme?.tiles() ?? 'light_all') +
            '/' +
            z +
            '/' +
            coords.x +
            '/' +
            coords.y +
            '@2x.png'
        }
        done(null, canvas)
      })
    return canvas
  },
}))({
  tileSize: 512,
  maxNativeZoom: 15,
  minZoom: 3,
  maxZoom: 19,
  keepBuffer: 1,
  pane: 'terrain',
  updateWhenIdle: true,
}).addTo(map)
// Sparse local landmarks supplement the low-zoom vector schema.
const highlights = [
  [17.4254, 78.4741, 'Hussain Sagar', 'water'],
  [17.4351, 78.4749, 'Sanjeevaiah Park', 'park'],
  [17.412, 78.4697, 'NTR Gardens', 'park'],
  [17.4102, 78.4734, 'Lumbini Park', 'park'],
  [17.4227, 78.4205, 'KBR National Park', 'park'],
  [17.407, 78.469, 'Birla Mandir', 'landmark'],
  [17.41698, 78.4761, 'Buddha Statue', 'landmark'],
  [17.4006, 78.4704, 'Public Gardens', 'park'],
  [17.4251, 78.4575, 'Panjagutta', 'metro'],
  [17.4373, 78.4483, 'Ameerpet', 'metro'],
  [17.408, 78.4891, 'Indira Park', 'park'],
  [17.3971, 78.4823, 'Himayat Nagar', 'suburb'],
  [17.4084, 78.4493, 'Chacha Nehru Park', 'park'],
  [17.3961, 78.4866, 'Narayanaguda', 'suburb'],
  [17.4392, 78.4929, 'Paradise', 'metro'],
  [17.4499, 78.4891, 'Parade Grounds', 'park'],
  [17.447, 78.4684, 'Begumpet Airport', 'landmark'],
  [17.363, 78.4746, 'Charminar', 'landmark'],
  [17.4254, 78.4385, 'Banjara Hills', 'suburb'],
  [17.4306, 78.453, 'Panjagutta', 'suburb'],
  [17.4189, 78.4586, 'Somajiguda', 'suburb'],
  [17.4122, 78.4624, 'Khairatabad', 'suburb'],
  [17.4221, 78.4933, 'Kavadiguda', 'suburb'],
  [17.4359, 78.5068, 'Secunderabad', 'suburb'],
  [17.4069, 78.4833, 'Domalguda', 'suburb'],
  [17.3995, 78.4637, 'Lakdikapul', 'suburb'],
  [17.4408, 78.4618, 'Begumpet', 'suburb'],
  [17.42, 78.512, 'Musheerabad', 'suburb'],
  [17.4164, 78.4399, 'Road No. 1', 'road'],
  [17.4436, 78.482, 'Sardar Patel Rd', 'road'],
  [17.404, 78.4785, 'Liberty Rd', 'road'],
  [17.4052, 78.4585, 'NH 65', 'shield'],
  [17.4162, 78.4843, 'NH 44', 'shield'],
  [17.4439, 78.4832, 'NH 44', 'shield'],
  [17.435, 78.4508, 'NH 65', 'shield'],
]
let req
function queueLabels() {
  cancelAnimationFrame(req)
  req = requestAnimationFrame(drawLabels)
}
function drawLabels() {
  const { x: w, y: h } = map.getSize(),
    z = map.getZoom(),
    d = Math.min(2.5, Math.max(1.5, window.devicePixelRatio || 1))
  labels.width = w * d
  labels.height = h * d
  labels.style.width = w + 'px'
  labels.style.height = h + 'px'
  L.DomUtil.setPosition(labels, map.containerPointToLayerPoint([0, 0]))
  const ctx = labels.getContext('2d')
  ctx.scale(d, d)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  const used = [],
    seen = new Set()
  let list = Object.values(grid._tiles)
    .filter((t) => t.current && t.el.names)
    .flatMap((t) => t.el.names)
  if (z > 11.8 && z < 16.8) {
    list = list.concat(
      highlights.map(([lat, lon, n, c]) => ({
        pt: [lat, lon],
        n,
        c,
        key: 'highlight',
        rank: c === 'water' ? -5 : c === 'suburb' ? -3 : c === 'road' ? 65 : 0,
      })),
    )
  }
  const priority = (o) =>
    o.key === 'highlight'
      ? o.rank
      : o.c === 'city'
        ? 2
        : o.key === 'water_name'
          ? 4
          : (o.key === 'poi'
              ? 28
              : o.c === 'state'
                ? 7
                : o.key === 'transportation_name'
                  ? 58
                  : 10) + o.rank
  list.sort((a, b) => priority(a) - priority(b))
  for (let { pt, n, c, key } of list) {
    const p = map.latLngToContainerPoint(pt),
      x = p.x,
      y = p.y
    if (x < -80 || x > w + 80 || y < -24 || y > h + 24 || seen.has(n.toLowerCase())) continue
    const lake = c === 'water' || key === 'water_name',
      park = c === 'park',
      poi = park || ['landmark', 'mall', 'metro'].includes(c) || key === 'poi',
      street = c === 'road' || key === 'transportation_name',
      sub = c === 'suburb' || c === 'neighbourhood',
      shield = c === 'shield'
    if (z < 13 && key === 'highlight' && !(park || lake || sub)) continue
    if (z < 12.4 && key === 'highlight' && sub) continue
    if ((c === 'city' && z > 14.7) || (c === 'village' && z > 14) || (c === 'state' && z > 9.5))
      continue
    const big = (c === 'city' && z < 13.6) || c === 'country'
    const sz = big
      ? z < 9
        ? 14
        : 20
      : lake
        ? 15
        : street
          ? 11.5
          : poi
            ? 12.5
            : sub
              ? z > 13
                ? 12.4
                : 11.8
              : shield
                ? 10.7
                : 13.5
    const color = flags.sat
      ? '#ffffff'
      : lake
        ? '#2679ab'
        : park
          ? '#268354'
          : poi
            ? c === 'metro'
              ? '#4971ab'
              : '#8c60aa'
            : street
              ? '#76818b'
              : sub
                ? '#657081'
                : '#425165'
    if ((sub && z >= 12) || c === 'state') n = n.toUpperCase()
    ctx.font =
      (lake ? 'italic ' : '') +
      (big ? 800 : shield ? 800 : sub ? 700 : street ? 600 : 700) +
      ' ' +
      sz +
      'px Manrope, sans-serif'
    ctx.letterSpacing = (sub ? 1.35 : lake ? 0.5 : 0) + 'px'
    let lines = lake && n === 'Hussain Sagar' ? ['Hussain', 'Sagar'] : [n]
    if (sub && n.length > 12 && n.includes(' ') && n.split(' ').length === 2) lines = n.split(' ')
    const ww =
        Math.max(...lines.map((l) => ctx.measureText(l).width)) / 2 + (poi ? 15 : shield ? 7 : 3),
      hh = (sz * lines.length) / 2 + 4
    const gap = sub ? 16 : 6
    if (
      used.some((u) => Math.abs(x - u.x) < ww + u.ww + gap && Math.abs(y - u.y) < hh + u.hh + gap)
    )
      continue
    used.push({ x, y, ww, hh })
    seen.add(n.toLowerCase())
    ctx.save()
    ctx.translate(x, y)
    if (shield) {
      ctx.fillStyle = tone('#fff6d9')
      ctx.strokeStyle = tone('#dfbb76')
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.roundRect(-ww, -9, ww * 2, 18, 5)
      ctx.fill()
      ctx.stroke()
    }
    if (poi) {
      ctx.save()
      ctx.translate(-ww + 10, 0)
      ctx.fillStyle = park ? '#35ad70' : c === 'metro' ? '#5c8fc8' : '#a578cb'
      ctx.strokeStyle = 'white'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(0, 0, 9, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = 'white'
      ctx.font = 'bold 10px sans-serif'
      if (park) {
        ctx.beginPath()
        ctx.moveTo(0, -6)
        ctx.lineTo(-4.5, 3)
        ctx.lineTo(4.5, 3)
        ctx.fill()
        ctx.fillRect(-0.9, 2, 1.8, 3)
      } else ctx.fillText(c === 'metro' ? 'M' : '◆', 0, 0.5)
      ctx.restore()
      ctx.translate(10, 0)
    }
    ctx.fillStyle = flags.sat ? color : tone(shield ? '#836734' : color)
    ctx.strokeStyle = flags.sat ? '#000a' : tone(lake ? '#a8d9f4' : '#ffffffdf')
    ctx.lineWidth = shield ? 0 : 3
    lines.forEach((l, i) => {
      let y = (i - (lines.length - 1) / 2) * (sz + 2)
      if (!shield) ctx.strokeText(l, 0, y)
      ctx.fillText(l, 0, y)
    })
    ctx.restore()
  }
}
map.on('moveend resize zoomend', queueLabels)
document.fonts.ready.then(queueLabels)
map.on('moveend', () => {
  if (grid._tiles) queueLabels()
})
function redraw() {
  if (flags.sat) {
    sat.addTo(map)
  } else sat.remove()
  grid.redraw()
  queueLabels()
}
window.addEventListener('mappie:theme', () => {
  // Repaint vector tiles in place so the map never blanks; reload only fallback images.
  const tiles = Object.values(grid._tiles || {})
  if (tiles.every((t) => t.el.repaint)) tiles.forEach((t) => t.el.repaint())
  else grid.redraw()
  queueLabels()
  three?.theme()
})

// NEARBY

// Search for groups together. Results near the route are ranked by their offset
// from the actual polyline, then by progress from the start.
const poiCache = new Map()
const extras = {
  car_repair: [['shop', 'car_repair']],
  college: [['amenity', 'university']],
  spa: [
    ['leisure', 'spa'],
    ['shop', 'massage'],
  ],
  gym: [['leisure', 'sports_centre']],
  pharmacy: [['shop', 'chemist']],
}
const classFor = Object.fromEntries(Object.entries(catalog).map(([id, p]) => [p.val, id]))
Object.assign(classFor, { subway: 'station', university: 'college', chemist: 'pharmacy' })
function poiScope(route, scope, origin) {
  const all = scope === 'route'
  const radius = all ? 800 : 2200
  const count = all ? Math.min(35, Math.max(2, Math.ceil(route.len / 970))) : 0
  const points = all ? Array.from({ length: count + 1 }, (_, i) => at(route, i / count)) : [origin]
  return { route, scope, radius, points, origin, all, partial: all && route.len > 34000 }
}
function inRange(scope, item) {
  const { all, origin, route, radius } = scope
  const hit = all ? nearest(route, item.pt) : { pos: 0, dist: distance(origin, item.pt) }
  return hit.dist <= radius ? { ...item, ...hit } : null
}
function keyOf(p) {
  return [p.type, ...p.pt.map((n) => n.toFixed(4))].join(':')
}
function uniquePOIs(points) {
  const seen = new Set()
  return points
    .filter((p) => {
      let key = keyOf(p)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.dist - b.dist || a.pos - b.pos)
}
async function tilePlaces(scope) {
  // Include neighboring tiles for stops near a tile boundary.
  const ids = new Map(),
    z = 14
  for (const pt of scope.points) {
    let [x, y] = tileOf(pt, z),
      k = scope.radius / (2446 * Math.max(0.2, Math.cos((pt[0] * Math.PI) / 180)))
    for (let i = Math.floor(x - k); i <= x + k; i++)
      for (let j = Math.floor(y - k); j <= y + k; j++) ids.set(i + ':' + j, [i, j])
  }
  const points = []
  const entries = Array.from(ids.values())
  const chosen =
    entries.length <= 13
      ? entries
      : Array.from({ length: 13 }, (_, i) => entries[Math.round((i * (entries.length - 1)) / 12)])
  let loaded = 0
  await Promise.allSettled(
    chosen.map(async ([x, y]) => {
      const layer = (await getTile(z, x, y)).poi
      loaded++
      if (!layer) return
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i),
          p = f.properties
        const type = classFor[p.subclass] || classFor[p.class]
        if (!catalog[type] || f.type !== 1) continue
        const v = f.loadGeometry()[0][0],
          pt = tileLL(x + v.x / f.extent, y + v.y / f.extent, z)
        const name = p['name:en'] || p.name_en || p['name:latin'] || p.name || catalog[type].label
        const item = inRange(scope, { type, pt, name, tags: {} })
        if (item) points.push(item)
      }
    }),
  )
  return {
    items: uniquePOIs(points),
    loaded,
    partial: entries.length > chosen.length || loaded < chosen.length,
  }
}
async function osmPlaces(scope, types) {
  const fields = {}
  for (const id of types) {
    const cfg = catalog[id]
    for (const [key, val] of [[cfg.key, cfg.val], ...(extras[id] || [])]) {
      fields[key] ??= new Map()
      fields[key].set(val, id)
    }
  }
  const pointString = scope.points.map((pt) => pt.map((n) => n.toFixed(5)).join(',')).join(',')
  const snippets = Object.entries(fields).map(
    ([k, m]) =>
      'nwr[' +
      k +
      '~"^(' +
      [...m.keys()].join('|') +
      ')$"](around:' +
      scope.radius +
      ',' +
      pointString +
      ');',
  )
  const q = '[out:json][timeout:16];(' + snippets.join('') + ');out center 650;'
  if (poiCache.has(q)) return poiCache.get(q)
  if (scope.all && scope.route.len > 65000) return []
  const res = await json(
    'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q),
    18000,
  )
  let results = []
  for (const el of res.elements) {
    const p = el.center || el,
      t = el.tags || {}
    if (![p.lat, p.lon].every(Number.isFinite)) continue
    for (const [k, m] of Object.entries(fields)) {
      const type = m.get(t[k])
      if (!type) continue
      const item = inRange(scope, {
        type,
        pt: [p.lat, p.lon],
        name: t['name:en'] || t.name || t.brand || catalog[type].label,
        tags: t,
        osm: el.type + '/' + el.id,
      })
      if (item) results.push(item)
    }
  }
  if (poiCache.size > 24) poiCache.clear()
  poiCache.set(q, results)
  return results
}

// PERSPECTIVE

function load() {
  if (window.maplibregl) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'vendor/gl.js'
    script.onload = resolve
    script.onerror = reject
    document.head.appendChild(script)
  })
}
const xy = (pt) => [pt[1], pt[0]]
const path = (r) => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: r ? r.path.map(xy) : [] },
  properties: {},
})
async function globe({
  container,
  route,
  other,
  kind,
  satellite,
  mobile,
  layout,
  flags,
  toast,
  onFail,
  onPoint,
  onTurn,
  onDrag,
}) {
  await load()
  const gl = window.maplibregl
  if (!document.createElement('canvas').getContext('webgl2')) throw Error('WebGL 2 unavailable')
  const template = await tileTemplate().catch(() =>
    new URL('tiles/{z}-{x}-{y}.pbf', document.baseURI).href
      .replaceAll('%7B', '{')
      .replaceAll('%7D', '}'),
  )
  const baseLayers = []
  const layer = (name, type, source, paint, filter, extra = {}) => {
    const obj = { id: name, type, source: 'osm', 'source-layer': source, paint, ...extra }
    if (filter) obj.filter = filter
    baseLayers.push(obj)
  }
  const eq = (...classes) => ['in', 'class', ...classes]
  layer(
    'grass',
    'fill',
    'landcover',
    { 'fill-color': '#b6dfbd' },
    eq('grass', 'wood', 'scrub', 'wetland'),
  )
  layer('green', 'fill', 'park', { 'fill-color': flags.parks ? '#61cb90' : '#a3dbac' })
  layer(
    'pitch',
    'fill',
    'landuse',
    { 'fill-color': '#aee2bc' },
    eq('pitch', 'cemetery', 'playground', 'park'),
  )
  layer('water', 'fill', 'water', { 'fill-color': flags.water ? '#42aceb' : '#87cbed' })
  layer('river', 'line', 'waterway', { 'line-color': '#74beea', 'line-width': 2 })
  layer('minor', 'line', 'transportation', {
    'line-color': '#fff',
    'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 14, 3, 18, 13],
  })
  layer(
    'road',
    'line',
    'transportation',
    {
      'line-color': '#fff4cb',
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 14, 6, 18, 28],
    },
    eq('motorway', 'trunk', 'primary', 'secondary'),
  )
  const height = ['coalesce', ['get', 'render_height'], 8]
  const buildings = {
    id: 'bld',
    type: 'fill-extrusion',
    source: 'osm',
    'source-layer': 'building',
    minzoom: 13.5,
    paint: {
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        height,
        0,
        '#e9eceb',
        26,
        '#ccd6d9',
        70,
        '#9cacba',
      ],
      'fill-extrusion-height': ['max', 3, height],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': satellite ? 0.38 : 0.9,
    },
  }
  const line = (id, source, color, width) => ({
    id,
    type: 'line',
    source,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': width, 'line-color': color },
  })
  const rv = () => (satellite ? 'visible' : 'none')
  const layers = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#e9ece8' } },
    ...baseLayers.map((l) => ({ ...l, layout: { visibility: satellite ? 'none' : 'visible' } })),
    { id: 'imagery', type: 'raster', source: 'imagery', layout: { visibility: rv() } },
    buildings,
    line('alt', 'alternative', kind ? '#7286df' : '#5ebea5', 6),
    line('rim', 'route', '#ffffff', 11),
    line('main', 'route', kind ? '#04aa74' : '#566ee2', 7),
    ...['place', 'transportation_name'].map((source, i) => ({
      id: 'text' + i,
      type: 'symbol',
      source: 'osm',
      'source-layer': source,
      minzoom: i ? 14 : 4,
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name'], ''],
        'text-font': ['Noto Sans Regular'],
        'text-size': i ? 12 : 14,
        'symbol-placement': i ? 'line' : 'point',
        'text-max-width': 9,
        'text-padding': 6,
      },
      paint: { 'text-color': '#344d60', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
    })),
  ]
  const padding = () => {
    const p = layout()
    return {
      top: mobile() ? 56 : 0,
      bottom: mobile() ? Math.min(container.clientHeight * 0.57, p.b - 78) : 0,
      left: mobile() ? 0 : p.l - 85,
      right: 0,
    }
  }
  const cam = () => ({
    center: xy(at(route, 0.06)),
    pitch: 60,
    bearing: 20,
    zoom: 15.55,
    padding: padding(),
  })
  // Halo colour is matched with its own alpha so it differs from road white.
  const tint = (v, key) =>
    Array.isArray(v)
      ? v.map((item) => tint(item))
      : typeof v === 'string' && v[0] === '#'
        ? tone(key === 'text-halo-color' ? '#ffffffdf' : v)
        : v
  const themed = layers
    .filter((l) => !['alt', 'rim', 'main'].includes(l.id))
    .flatMap((l) =>
      Object.keys(l.paint || {})
        .filter((key) => key.endsWith('-color'))
        .map((key) => ({ id: l.id, key, light: l.paint[key], paint: l.paint })),
    )
  for (const item of themed) item.paint[item.key] = tint(item.light, item.key)
  const m = new gl.Map({
    container,
    style: {
      version: 8,
      sources: {
        osm: { type: 'vector', tiles: [template], minzoom: 0, maxzoom: 14 },
        imagery: { type: 'raster', tiles: [satURL], tileSize: 256, maxzoom: 18 },
        route: { type: 'geojson', data: path(route) },
        alternative: { type: 'geojson', data: path(other !== route ? other : null) },
      },
      light: { anchor: 'map', position: [1.6, 205, 39], intensity: 0.47 },
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      layers,
    },
    ...cam(),
    attributionControl: false,
    maxPitch: 72,
    maxZoom: 18.5,
    antialias: true,
    transformRequest: (url, type) => {
      if (type === 'Glyphs' && url.endsWith('/0-255.pbf'))
        return { url: new URL('vendor/regular.pbf', document.baseURI).href }
      if (type === 'Tile' && url.includes('tiles.openfreemap.org/planet/')) {
        const parts = url.match(/\/(\d+)\/(\d+)\/(\d+)\.pbf$/)
        if (parts) {
          const [, z, x, y] = parts.map(Number)
          if (
            (z === 14 && x >= 11761 && x <= 11764 && y >= 7385 && y <= 7388) ||
            (z === 13 && x >= 5879 && x <= 5884 && y >= 3691 && y <= 3695) ||
            (z === 12 && x >= 2938 && x <= 2942 && y >= 1845 && y <= 1848)
          )
            return { url: new URL('tiles/' + [z, x, y].join('-') + '.pbf', document.baseURI).href }
        }
      }
      return { url }
    },
  })
  let errors = 0,
    closed = false,
    ready = false,
    gpsPin,
    speedMark
  m.on('click', (e) => onPoint([e.lngLat.lat, e.lngLat.lng]))
  m.on('rotate', () => onTurn())
  m.on('dragstart', () => onDrag())
  m.on('error', (e) => {
    if (
      e.sourceId === 'osm' &&
      ++errors === 8 &&
      !closed &&
      !m.querySourceFeatures('osm', { sourceLayer: 'transportation' }).length
    ) {
      toast('3D tiles did not load. Returning to the street map.')
      onFail()
    }
  })
  const start = new gl.Marker({ color: '#4a75df' }).setLngLat(xy(route.path[0])).addTo(m)
  const end = new gl.Marker({ color: '#f4514d' }).setLngLat(xy(route.path.at(-1))).addTo(m)
  const sync = () => {
    if (!ready) return
    m.getSource('route').setData(path(route))
    m.getSource('alternative').setData(path(other !== route ? other : null))
    m.setPaintProperty('alt', 'line-color', kind ? '#7286df' : '#5ebea5')
    m.setPaintProperty('main', 'line-color', kind ? '#04aa74' : '#566ee2')
    start.setLngLat(xy(route.path[0]))
    end.setLngLat(xy(route.path.at(-1)))
    for (const l of baseLayers)
      m.setLayoutProperty(l.id, 'visibility', satellite ? 'none' : 'visible')
    m.setLayoutProperty('imagery', 'visibility', rv())
    m.setPaintProperty('bld', 'fill-extrusion-opacity', satellite ? 0.38 : 0.9)
  }
  m.once('load', () => {
    ready = true
    sync()
    paintTraffic()
  })
  m.addControl(new gl.NavigationControl({ showZoom: false, visualizePitch: true }), 'bottom-right')
  const readingPins = []
  const trafficPins = []
  let trafficTiles = null,
    trafficShown = null
  function paintTraffic() {
    if (!ready || trafficShown === trafficTiles) return
    if (m.getLayer('traffic')) m.removeLayer('traffic')
    if (m.getSource('traffic')) m.removeSource('traffic')
    if (trafficTiles) {
      m.addSource('traffic', { type: 'raster', tiles: [trafficTiles], tileSize: 256, minzoom: 6, maxzoom: 18 })
      // Under the route lines, so the chosen journey is never hidden.
      m.addLayer({ id: 'traffic', type: 'raster', source: 'traffic' }, 'alt')
    }
    trafficShown = trafficTiles
  }
  const api = {
    destroy() {
      closed = true
      m.remove()
      container.innerHTML = ''
    },
    fit() {
      const box = new gl.LngLatBounds()
      for (const r of [route, other]) r.path.forEach((p) => box.extend(xy(p)))
      m.fitBounds(box, { padding: 52, pitch: 40, maxZoom: 16, duration: 500 })
    },
    base(s) {
      satellite = s
      sync()
    },
    update(a, b, i) {
      route = a
      other = b
      kind = i
      sync()
    },
    readings(items) {
      readingPins.splice(0).forEach((pin) => pin.remove())
      for (const item of items) {
        const el = document.createElement('div')
        el.className = 'reading'
        el.append(item.el)
        const popup = new gl.Popup({ maxWidth: '280px' }).setHTML(item.html)
        readingPins.push(new gl.Marker({ element: el }).setLngLat(xy(item.pt)).setPopup(popup).addTo(m))
      }
    },
    gps(pt, angle = 0, html = '') {
      if (!pt) {
        gpsPin?.remove()
        gpsPin = null
        return
      }
      if (!gpsPin) {
        const el = document.createElement('div')
        el.className = 'mapvehicle'
        el.style.width = el.style.height = '48px'
        gpsPin = new gl.Marker({ element: el, pitchAlignment: 'map', rotationAlignment: 'map' })
          .setLngLat(xy(pt))
          .addTo(m)
      }
      const el = gpsPin.getElement()
      if (html && el.dataset.art !== html) {
        el.innerHTML = html
        el.dataset.art = html
      }
      el.style.setProperty('--turn', angle + 'deg')
      gpsPin.setLngLat(xy(pt))
    },
    // What is on screen, for asking about incidents and grouping their pins.
    view() {
      const b = m.getBounds()
      return {
        box: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        zoom: m.getZoom() + 1,
        project: (pt) => m.project(xy(pt)),
      }
    },
    onMoved(fn) {
      m.on('moveend', fn)
    },
    traffic(tiles, pins) {
      trafficPins.splice(0).forEach((pin) => pin.remove())
      for (const { pt, el, html } of pins) {
        const popup = new gl.Popup({ maxWidth: '260px' }).setHTML(html)
        trafficPins.push(new gl.Marker({ element: el }).setLngLat(xy(pt)).setPopup(popup).addTo(m))
      }
      trafficTiles = tiles
      paintTraffic()
    },
    speed(pt) {
      if (!pt) {
        speedMark?.remove()
        speedMark = null
        return
      }
      if (!speedMark) {
        const el = document.createElement('div')
        el.className = 'mapspeedpin'
        el.append(window.mappieSpeed.badge())
        speedMark = new gl.Marker({ element: el, anchor: 'top-left' }).setLngLat(xy(pt)).addTo(m)
      }
      speedMark.setLngLat(xy(pt))
    },
    follow(pt) {
      m.easeTo({ center: xy(pt), duration: 800, padding: padding() })
    },
    bearing: () => m.getBearing(),
    north() {
      m.easeTo({ bearing: 0, duration: 500 })
    },
    popup(pt, el) {
      return new gl.Popup({ maxWidth: '280px' }).setLngLat(xy(pt)).setDOMContent(el).addTo(m)
    },
    center(pt, z) {
      m.jumpTo({ center: xy(pt), zoom: z - 1, padding: padding() })
    },
    position() {
      let ll = m.getCenter()
      return { pt: [ll.lat, ll.lng], z: m.getZoom() + 1 }
    },
    zoom(delta) {
      m.zoomTo(m.getZoom() + delta)
    },
    theme() {
      if (!ready) return
      for (const item of themed) m.setPaintProperty(item.id, item.key, tint(item.light, item.key))
    },
  }
  return api
}

// JOURNEY

// Integrate the routing engine's maneuver durations, including time spent
// approaching intersections. Fall back to length only for missing timing.
function travelSeconds(r, progress) {
  const d = Math.max(0, Math.min(1, progress)) * r.len
  let elapsed = 0,
    total = 0
  r.steps.forEach((s, i) => {
    const start = r.d[s.at],
      end = r.d[r.steps[i + 1]?.at] ?? r.len,
      dt = Math.max(0, +s.sec || 0)
    total += dt
    elapsed += dt * Math.min(1, Math.max(0, (d - start) / Math.max(1, end - start)))
  })
  return progress >= 1 ? r.sec : total ? (r.sec * elapsed) / total : progress * r.sec
}
const fractions = [0, 1 / 6, 2 / 6, 0.5, 4 / 6, 5 / 6, 1]
function checkpoints(r) {
  return fractions.map((f) => ({ pt: at(r, f), seconds: travelSeconds(r, f), f }))
}
async function journeyWeather(routes) {
  const locations = [],
    cells = routes.map((r) =>
      checkpoints(r).map(({ pt }) => {
        const key = pt.map((x) => x.toFixed(3)).join(',')
        return locations.indexOf(key) >= 0 ? locations.indexOf(key) : locations.push(key) - 1
      }),
    )
  const args =
    'latitude=' +
    locations.map((k) => k.split(',')[0]).join(',') +
    '&longitude=' +
    locations.map((k) => k.split(',')[1]).join(',') +
    '&timezone=GMT&timeformat=unixtime&forecast_hours=' +
    Math.min(120, 10 + Math.ceil(Math.max(...routes.map((r) => r.sec)) / 3600))
  const results = await Promise.allSettled([
    json(
      'https://api.open-meteo.com/v1/forecast?' +
        args +
        '&hourly=apparent_temperature,temperature_2m,precipitation_probability,precipitation,weather_code,is_day',
    ),
    json('https://air-quality-api.open-meteo.com/v1/air-quality?' + args + '&hourly=us_aqi,pm2_5'),
  ])
  const fields = results.map((item) => [item.value || []].flat().map((a) => a.hourly))
  return cells.map((ids) => ids.map((i) => ({ wx: fields[0][i], aq: fields[1][i] })))
}
const finite = Number.isFinite
const clip = (v, max = 1) => Math.max(0, Math.min(max, v))
function reading(h, k, ms, snap = false) {
  if (!h?.time?.length) return null
  const hour0 = typeof h.time[0] === 'number' ? h.time[0] * 1000 : Date.parse(h.time[0] + 'Z')
  const f = (ms - hour0) / 3600000
  const i = Math.floor(f)
  const left = h[k]?.[i],
    right = h[k]?.[i + 1]
  if (!finite(left)) return null
  return !finite(right) || snap ? left : left + (right - left) * (f - i)
}
function journeyAt(r, ms, events = []) {
  const points = checkpoints(r).map(({ pt, f, seconds }, i) => {
    const { wx, aq } = r.weatherCells?.[i] || {},
      t = ms + seconds * 1000
    const heat = reading(wx, 'apparent_temperature', t),
      rain = reading(wx, 'precipitation_probability', t)
    return {
      pt,
      t,
      f,
      heat,
      rain,
      amount: reading(wx, 'precipitation', t),
      day: reading(wx, 'is_day', t, true),
      code: reading(wx, 'weather_code', t, true),
      aq: reading(aq, 'us_aqi', t),
    }
  })
  const max = (k) =>
    points.some((p) => finite(p[k])) ? Math.max(...points.map((p) => p[k]).filter(finite)) : null
  const high = max('heat'),
    rain = max('rain'),
    aq = max('aq'),
    amount = max('amount')
  const night = points.some((p) => p.day === 0)
  const hits = []
  for (const e of events) {
    if (e.end < ms || e.start > ms + r.sec * 1000) continue
    const { dist, pos } = nearest(r, e.pt)
    const when = ms + 1000 * travelSeconds(r, pos / r.len)
    if (dist <= (e.radius || 75) && when >= e.start && when < e.end) hits.push(e)
  }
  const water = hits.filter((e) => e.type === 'water').length
  const closures = hits.filter((e) =>
    ['market', 'rally', 'festival', 'block', 'procession', 'water'].includes(e.type),
  )
  const rainCost = finite(rain) ? clip((rain / 100) * 0.82 + (amount || 0) / 10) * 38 : 0
  const hotCost = clip((high - 28) / 14) * 22
  const roadCost = finite(r.major) ? clip(r.major / r.km) * 15 : 0
  const incidentCost = Math.min(
    25,
    water * 16 + hits.filter((e) => e.type === 'pothole').length * 6,
  )
  const cost = rainCost + hotCost + roadCost + incidentCost
  const complete = points.every((p) => finite(p.heat) && finite(p.rain))
  return {
    ms,
    points,
    high,
    rain,
    aq,
    amount,
    night,
    hits,
    closures,
    water,
    complete,
    score: complete ? Math.round(100 - cost) : null,
    parts: [rainCost, hotCost, roadCost, incidentCost],
    cost,
  }
}
function departures(r, now, events) {
  return Array.from({ length: 7 }, (_, h) => journeyAt(r, now + h * 3600000, events))
}
function bestDeparture(windows) {
  return windows
    .filter((d) => d.complete && !d.closures.length)
    .sort((a, b) => a.cost - b.cost || a.ms - b.ms)[0]
}
function rankJourneys(routes, prefs, rider, memory, events, now) {
  for (const r of routes) {
    r.plan = journeyAt(r, now, events)
    r.avoided = memory.filter((e) => nearest(r, e.pt).dist < 22)
  }
  const usable = routes.filter((r) => !r.plan.closures.length)
  let pool = usable.length ? usable : routes
  if (rider.memory !== false && pool.some((r) => !r.avoided.length))
    pool = pool.filter((r) => !r.avoided.length)
  let [fast, eco] = choose(pool, prefs)
  if (!(rider.air || rider.heat || rider.night || rider.comfort)) return [fast, eco]
  const viable = pool.filter((r) => r.sec <= fast.sec * (1 + prefs.detour / 100) + 1)
  const afterDark =
    viable.some((r) => r.plan.night) ||
    rider.night === 'always' ||
    (viable.every((r) => r.plan.points.every((p) => p.day === null)) &&
      [0, 1, 2, 3, 4, 5, 18, 19, 20, 21, 22, 23].includes(new Date(now).getHours()))
  const penalty = (r) => {
    const d = r.plan
    let x = r.sec / fast.sec + (finite(r.major) ? (r.major / fast.km) * prefs.road : 0)
    if (finite(r.air?.pm2_5[0]) && !r.air.snapshot)
      x += (prefs.pm * r.air.pm2_5[0]) / Math.max(5, fast.air?.pm2_5[0] || 25)
    if (rider.air)
      x += finite(d.aq)
        ? Math.max(0, d.aq - 80) / 30
        : viable.some((q) => finite(q.plan.aq))
          ? 2
          : 0
    if (rider.heat)
      x += finite(d.high)
        ? Math.max(0, d.high - 32) / 4
        : viable.some((q) => finite(q.plan.high))
          ? 2
          : 0
    if (rider.comfort && d.complete) x += d.cost / 24
    if (rider.night && afterDark) {
      const lit = (r.nightData?.lit || 0) + d.hits.filter((e) => e.type === 'lit').length
      const busy = d.hits.filter((e) => e.type === 'busy').length
      const unlit = (r.nightData?.unlit || 0) + d.hits.filter((e) => e.type === 'dark').length
      x +=
        Math.min(3, unlit * 0.5) -
        Math.min(
          2,
          lit * 0.25 + busy * 0.3 + (r.nightData?.open || 0) * 0.18 + ((r.major || 0) / r.km) * 0.7,
        )
    }
    return x
  }
  eco = viable.reduce((a, b) => (penalty(a) <= penalty(b) ? a : b))
  return [fast, eco]
}
function landmarks(r, items) {
  for (let [i, s] of r.steps.entries()) {
    if (!i || ![2, 3, 4, 5, 6, 7, 8, 9, 10].includes(turn(s))) continue
    const before = r.d[s.at]
    const item = items
      .filter(
        (p) =>
          p.name &&
          p.name.length <= 52 &&
          p.dist <= 27 &&
          p.pos > r.d[r.steps[i - 1].at] &&
          before - p.pos >= 8 &&
          before - p.pos <= 74,
      )
      .sort((a, b) => b.pos - a.pos)[0]
    if (item) s.landmark = item.name
  }
}
const afterWord = {
  en: 'After @',
  te: '@ దాటిన తర్వాత',
  hi: '@ के बाद',
  ta: '@ கடந்த பிறகு',
  ml: '@ കഴിഞ്ഞ്',
  kn: '@ ದಾಟಿದ ನಂತರ',
  mr: '@ नंतर',
  bn: '@ পেরিয়ে',
}
function guideLine(lang, s, meters, mix) {
  const k = lang.slice(0, 2),
    act = turn(s)
  const mixed = mix && ['te', 'hi'].includes(k)
  let base = cue(lang, s, meters)
  if (mixed && [2, 3].includes(act))
    base =
      (meters ? meters + (k === 'te' ? ' మీటర్లలో ' : ' मीटर में ') : '') +
      (act === 2 ? 'left' : 'right') +
      (k === 'te' ? ' తీసుకోండి' : ' लीजिए') +
      (s.name ? ' · ' + s.name : '')
  return s.landmark
    ? (afterWord[k] || afterWord.en).replace('@', () => s.landmark) + ', ' + base
    : base
}
function speechIntent(txt) {
  const t = txt.trim().toLowerCase()
  const report =
    /report|ikkad|yah[aā]|idhar|ఇక్కడ|यहाँ|यहां|undi|ఉంది|है|इधर|இங்கே|ಇಲ್ಲಿ|ഇവിടെ|এখানে|इथे/.test(
      t,
    )
  if (report && !/\bdrink|పీ|తాగ|पीने|पिण्या|குடி|ಕುಡಿ|കുടി|খাওয়ার/.test(t) && !/\?|ekkada|kahan|ఎక్కడ|कहाँ|where|avoid|no pothole|లేదు|नहीं/.test(t)) {
    if (/gunta|guntha|pot ?hole|gadd?h?a|గుంత|గుంట|गड्ढ|खड्ड|குழி|ಗುಂಡಿ|കുഴി|গর্ত/.test(t))
      return 'report:pothole'
    if (/flood|waterlog|neellu|paani|నీళ్లు|నీరు|पानी|வெள்ள|ನೀರು|വെള്ള|জল/.test(t))
      return 'report:water'
    if (/procession|ఊరేగింపు|जुलूस/.test(t)) return 'report:procession'
  }
  if (
    /petrol|bunk|pump|diesel|fuel|gas station|పెట్రో|బంక్|पेट्रोल|पंप|பெட்ரோல்|ಪೆಟ್ರೋಲ್|പെട്രോൾ|পেট্রোল/.test(
      t,
    )
  )
    return 'fuel'
  if (
    /aspat|dawakhana|hospital|ఆసుపత్రి|అస్పత్రి|अस्पताल|रुग्णालय|மருத்துவமனை|ಆಸ್ಪತ್ರೆ|ആശുപത്രി|হাসপাতাল/.test(
      t,
    )
  )
    return 'hospital'
  if (
    /kitna|entha|fare|dhara|किराया|చార్జీ|కిరాయి|కిరాయ|கட்டணம்|ದರ|নামমাত্র|ভাড়া|നിരക്ക്|भाडे/.test(
      t,
    ) &&
    /auto|ఆటో|ऑटो|ஆட்டோ|ಆಟೋ|ഓട്ടോ|অটো/.test(t)
  )
    return 'fare'
  if (/varsham|vaana|baarish|barish|mausam|వాన|వర్షం|बारिश|मौसम|மழை|ಮಳೆ|മഴ|বৃষ্টি|पाऊस/.test(t))
    return 'air'
  if (
    /\bturn\b|\bnext\b|malupu|tharvatha|modna|agla|తర్వాత|మలుపు|మలుప|అటు|मोड़|अगला|அடுத்த|ಮುಂದಿನ|അടുത്ത|পরের|पुढे/.test(
      t,
    )
  )
    return 'next'
  if (/ente time|entha|samayam|kitna|kithna|der lage|समय|సమయం|எவ்வளவு|ಎಷ್ಟು|എത്ര|কত|किती/.test(t))
    return 'trip'
  return ''
}
function autoCost(km, tariff, night) {
  return Math.round(
    (tariff.base + (Math.ceil(Math.max(0, km - tariff.included) * 10 - 1e-8) * tariff.extra) / 10) *
      (night ? tariff.night : 1),
  )
}
function groupStats(r, members) {
  const ppl = members.map((p) => ({ ...p, ...nearest(r, p.pt) }))
  const lead = Math.max(0, ...ppl.filter((p) => p.dist < 350).map((p) => p.pos))
  return {
    lead,
    people: ppl.map((p) => ({ ...p, lag: p.dist > 350 ? null : Math.round(lead - p.pos) })),
  }
}

// APP

const $ = (id) => document.getElementById(id),
  mobile = () => matchMedia('(max-width:760px)').matches
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const bind = (id, f) => ($(id).onclick = f)
for (let el of document.querySelectorAll('[data-i]'))
  el.innerHTML = icon(el.dataset.i, +el.dataset.s || 20)
function read(key, def) {
  try {
    return JSON.parse(localStorage.getItem('mappie-' + key)) ?? def
  } catch {
    return def
  }
}
function save(key, val) {
  try {
    localStorage.setItem('mappie-' + key, JSON.stringify(val))
    return true
  } catch {
    toast('This browser has blocked local storage.')
    return false
  }
}
let timer
function toast(text, ms = 4700) {
  clearTimeout(timer)
  $('msg').textContent = text
  $('msg').hidden = false
  timer = setTimeout(() => ($('msg').hidden = true), ms)
}
window.addEventListener('maperror', (e) => toast(e.detail))
function modal(title, content) {
  hideLayers()
  finishListening()
  $('modal').classList.toggle('voiceOpen', title === 'Ask Mappie')
  $('modalContent').innerHTML =
    '<div class="spread modalhead"><h2>' +
    esc(title) +
    '</h2><button class="close" id="dismiss" aria-label="Close">' +
    icon('X') +
    '</button></div>' +
    content
  if (!$('modal').open) $('modal').showModal()
  $('modal').scrollTop = 0
  bind('dismiss', closeModal)
}
function closeModal() {
  $('modal').close()
  finishListening()
}
$('modal').onclick = (e) => {
  if (e.target === $('modal')) closeModal()
}
const time = (min) =>
  min >= 60
    ? Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '')
    : min + ' min'
const km = (k) => (k < 1 ? Math.round(k * 1000) + ' m' : k.toFixed(1) + ' km')
const hour = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
let lang = read('language', 'en-IN')
if (!cues[lang]) lang = 'en-IN'
document.documentElement.lang = lang
const defaults = { road: 1.1, pm: 1, detour: 40 }
let prefs = read('prefs', defaults),
  voice = read('voice', true),
  ends = places.slice(0, 2),
  mode = 'auto',
  kind = 1,
  options = [],
  pair = [],
  pending = 0,
  locked = false,
  nav = null,
  temp = null,
  fix = null,
  three = null,
  loading3D = false
let pinned = null
const current = () => pinned || pair[kind]
const fromInput = $('from'),
  toInput = $('to')
const state = { rivers: null, greens: false, aq: null }
let mapLayers = L.layerGroup().addTo(map)
let activeSearch = -1,
  searchTimer = null,
  searchId = 0,
  results = [],
  pick = -1
const val = (s, d) => (Number.isFinite(s) ? Math.round(s) : d)
const bands = [
  [50, '#32c77a', 'Good'],
  [100, '#f1c634', 'Moderate'],
  [150, '#ff9034', 'Unhealthy for sensitive groups'],
  [200, '#f35252', 'Unhealthy'],
  [300, '#aa5ac6', 'Very unhealthy'],
  [Infinity, '#942d53', 'Hazardous'],
]
const band = (v) => bands.find(([limit]) => v <= limit) || bands[5]
function credit() {
  $('credit').innerHTML =
    (flags.sat ? 'Imagery © Esri, Maxar, Earthstar Geographics · ' : '') +
    (flags.water ? 'Natural Earth · ' : '') +
    (typeof flowEnabled !== 'undefined' && flowEnabled ? '© TomTom · ' : '') +
    (flags.air ? 'CAMS / Open-Meteo · ' : '') +
    '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · OpenMapTiles · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>'
  $('sat').classList.toggle('street', flags.sat)
  $('sat').innerHTML = '<span>' + (flags.sat ? 'Streets' : 'Satellite') + '</span>'
  $('sat').ariaLabel = flags.sat ? 'Switch to street map' : 'Switch to satellite map'
}
function renderModes() {
  const copy = ui()
  $('start').innerHTML =
    icon(transit() ? 'Ticket' : 'Navigation', 19) +
    (transit() ? 'Tickets & schedules' : lang === 'en-IN' ? 'Start navigation' : esc(copy.navigate))
  $('language').innerHTML = icon('Languages', 17) + lang.slice(0, 2).toUpperCase()
  $('transitInfo').hidden = !transit()
  $('transitInfo').innerHTML = transit()
    ? icon('Info', 16) +
      '<span>' +
      esc(copy[mode]) +
      ' · Road approximation only. Check service times and actual stops before travel.</span>'
    : ''
  $('planner').classList.toggle('transit', transit())
  $('modes').classList.toggle('translated', lang !== 'en-IN')
  $('steps').title = transit() ? 'Preview road geometry' : 'View directions'
  $('modes').innerHTML = Object.entries(modes)
    .map(
      ([key, [label, ic]]) =>
        '<button data-mode="' +
        key +
        '" class="' +
        (key === mode ? 'active' : '') +
        '" aria-pressed="' +
        (key === mode) +
        '">' +
        icon(ic, 20) +
        '<span>' +
        esc(
          copy[
            { auto: 'car', motor_scooter: 'bike', bicycle: 'cycle', pedestrian: 'walk' }[key] || key
          ] || label,
        ) +
        '</span>' +
        '</button>',
    )
    .join('')
  $('modes')
    .querySelectorAll('button')
    .forEach(
      (b) =>
        (b.onclick = () => {
          modeChosen = true
          // While browsing there is no route to book or recompute yet.
          if (mode !== b.dataset.mode) plan(ends, b.dataset.mode, false, false, kind, true)
          else if (!browsing && rideLinks[mode]) booking(mode)
          refreshMarkerArt()
        }),
    )
}
function renderChoices() {
  if (!pair.length) return
  renderPaths()
  $('choices').innerHTML = pair
    .map(
      (r, i) =>
        '<button data-kind="' +
        i +
        '" class="choice ' +
        (i ? 'eco' : 'normal') +
        (kind === i && r === current() ? ' selected' : '') +
        '" aria-pressed="' +
        (kind === i && r === current()) +
        '"><span class="iconbox">' +
        icon(i ? 'Leaf' : 'Zap', 23) +
        '</span><span class="copy"><strong>' +
        (i ? 'Eco' : 'Normal') +
        ' Maps' +
        (i === kind && r === current()
          ? '<span class="check">' + icon('Check', 11) + '</span>'
          : '') +
        '</strong><small>' +
        km(r.km) +
        ' &nbsp;·&nbsp; ' +
        esc(via(r)) +
        '</small></span><span class="eta">' +
        time(r.mins).replace(/(min|h)/g, '<em>$1</em>') +
        '</span></button>',
    )
    .join('')
  $('choices')
    .querySelectorAll('button')
    .forEach((b) => (b.onclick = () => select(+b.dataset.kind)))
  const [a, b] = pair,
    diff = a.major - b.major
  let insight =
    a === b
      ? options.length === 1
        ? 'Only one route returned.'
        : !Number.isFinite(a.major) && (!a.air || a.air.snapshot)
          ? 'Eco data unavailable. Showing fastest route.'
          : 'Both modes favor the same route.'
      : diff > 0.09
        ? km(diff) + ' less travel near major roads.'
        : 'Lower modeled PM2.5 along the route.'
  if (!kind && a !== b)
    insight =
      b.mins > a.mins
        ? 'Save ' + time(b.mins - a.mins) + ' compared with Eco Maps.'
        : 'Similar travel time to Eco Maps.'
  if (kind && a !== b && !(diff > 0.09) && !(b.air?.pm2_5[0] < a.air?.pm2_5[0]))
    insight = 'Selected for your ride preferences.'
  if (!pair.includes(current()))
    insight = 'Custom path · ' + km(current().km) + ' · ' + time(current().mins)
  if (current()?.plan?.closures.length) insight = 'Disruption reported on this path.'
  $('insight').innerHTML =
    '<b>' +
    icon(kind ? 'Sprout' : 'Clock3', 18) +
    (kind ? 'Eco insight' : 'Time comparison') +
    icon('ChevronRight', 14) +
    '</b><small>' +
    esc(insight) +
    '</small>'
}
function climate() {
  const a = current()?.air,
    v = val(a?.us_aqi[0], null),
    t = temp?.current,
    w = t?.weather_code
  const ic =
    w == null
      ? 'CloudSun'
      : w === 0
        ? 'Sun'
        : w <= 2
          ? 'CloudSun'
          : w === 3
            ? 'Cloud'
            : w < 50
              ? 'CloudFog'
              : w >= 95
                ? 'CloudLightning'
                : w >= 71 && w < 80
                  ? 'Snowflake'
                  : 'CloudRain'
  $('climate').innerHTML =
    (t
      ? icon(ic, 22, 'wx') +
        '<span class="degree">' +
        Math.round(t.temperature_2m) +
        '°C</span><i></i>'
      : '') +
    '<b>' +
    (v == null
      ? icon('Wind', 18)
      : '<span class="dot" style="--color:' + band(v)[1] + '"></span>') +
    'AQI ' +
    (v ?? '–') +
    (a?.snapshot || temp?.snapshot ? '*' : '') +
    '</b>'
  $('climate').title =
    'Route air quality and departure planner' + (a?.snapshot ? ' · saved forecast' : '')
}
function select(i) {
  if (nav || !pair.length || locked) return
  pinned = pair[i]
  kind = i
  renderChoices()
  drawRoute()
  climate()
  routeChanged()
}
function layout() {
  const panel = $('planner').getBoundingClientRect()
  if ($('planner').hidden) return { l: 60, r: 85, t: 125, b: 105 }
  if (mobile()) document.documentElement.style.setProperty('--sheet', panel.height + 'px')
  return mobile()
    ? { l: 38, r: 53, t: 130, b: panel.height + 78 }
    : { l: panel.right + 84, r: 115, t: 154, b: 164 }
}
function fitBounds(bounds, limit = 16, pad) {
  const { l, r, t, b } = pad || layout(),
    s = map.getSize()
  const scale = Math.max(
    0.31,
    Math.min(1, (s.y - (mobile() ? $('planner').offsetHeight : 0) - 110) / (mobile() ? 208 : 250)),
  )
  let top = mobile() ? 57 + (t - 57) * scale : t * scale,
    bottom = mobile()
      ? $('planner').offsetHeight + Math.max(18, (b - $('planner').offsetHeight) * scale)
      : b * scale
  if (s.y - top - bottom < 55) {
    top = 40
    bottom = Math.max(0, s.y - top - 60)
  }
  map.fitBounds(bounds, {
    paddingTopLeft: [l, top],
    paddingBottomRight: [r, bottom],
    maxZoom: limit,
    animate: false,
  })
}
function fitRoute() {
  if (!pair.length) return
  if (three) three.fit()
  const bounds = L.latLngBounds(options.flatMap((r) => r.path))
  fitBounds(bounds)
}
function centerAt(pt, z) {
  if (three) three.center(pt, z)
  const pos = map.project(pt, z),
    s = map.getSize(),
    offset = mobile()
      ? [0, Math.min(s.y * 0.4, $('planner').offsetHeight / 2 - 20)]
      : [-$('planner').getBoundingClientRect().right / 2, 0]
  map.setView(map.unproject(pos.add(offset), z), z, { animate: false })
}
function marker(pt, html, opts = {}) {
  return L.marker(pt, {
    icon: L.divIcon({ html, iconSize: [0, 0], iconAnchor: [0, 0], className: 'routeIcon' }),
    interactive: false,
    keyboard: false,
    ...opts,
  }).addTo(mapLayers)
}
function drawRoute() {
  mapLayers.clearLayers()
  const r = current()
  if (!r) return
  if (three) three.update(r, pair[1 - kind], kind)
  if (flags.air && map.getZoom() < 10) return
  const palette = !pair.includes(r)
    ? ['#434389', '#6862b1']
    : kind
      ? ['#056c52', '#10b982']
      : ['#354ab4', '#6079ff']
  const other = pair[1 - kind] === r ? options.find((p) => p !== r) || r : pair[1 - kind],
    weight = mobile() ? 7 : 8.5
  const line = (p, col, w, interactive = false) =>
    L.polyline(p, {
      color: col,
      weight: w,
      lineJoin: 'round',
      lineCap: 'round',
      interactive,
      smoothFactor: 0.5,
      bubblingMouseEvents: false,
    }).addTo(mapLayers)
  if (!nav)
    for (const alt of options)
      if (alt !== r && alt !== other) {
        line(alt.path, '#ffffffdd', weight + 3)
        line(
          alt.path,
          alt === pair[1] ? '#4dba9a' : alt === pair[0] ? '#8371ed' : '#9996be',
          weight - 1,
          true,
        ).on('click', () => pickPath(alt))
      }
  if (r !== other && !nav) {
    line(other.path, '#ffffffed', weight + 4)
    line(other.path, kind ? '#8371ed' : '#4cbb99', weight - 0.7, true).on('click', () =>
      pickPath(other),
    )
  }
  line(r.path, '#ffffff', weight + 5)
  line(r.path, palette[0], weight + 1)
  line(r.path, palette[1], weight - 2.2)
  if (map.getZoom() >= 11) {
    let last,
      spots = 0
    for (let j = 1; j < r.path.length - 1; j++) {
      const p = map.latLngToContainerPoint(r.path[j])
      if (!last) last = p
      if (p.distanceTo(last) < 107 || p.distanceTo(map.latLngToContainerPoint(r.path.at(-1))) < 50)
        continue
      if (p.x < 0 || p.y < 0 || p.x > innerWidth || p.y > innerHeight) continue
      const prev = map.latLngToContainerPoint(r.path[j - 1]),
        next = map.latLngToContainerPoint(r.path[j + 1])
      const angle = Math.atan2(next.y - prev.y, next.x - prev.x) / rad
      if (prev.distanceTo(next) < 2) continue
      marker(
        r.path[j],
        '<div style="position:absolute;left:-7px;top:-7px;color:white;transform:rotate(' +
          angle +
          'deg)">' +
          icon('ChevronRight', 14) +
          '</div>',
      )
      last = p
      if (++spots > 20) break
    }
  }
  const showNames = map.getZoom() >= 11 && (!mobile() || map.getZoom() > 12)
  marker(
    r.path[0],
    '<div style="position:absolute;left:-12px;top:-12px" class="pin"></div>' +
      (showNames ? '<span class="namepin">' + esc(ends[0].name) + '</span>' : ''),
    { zIndexOffset: 1000 },
  )
  marker(
    r.path.at(-1),
    '<svg class="endpin" width="40" height="49" viewBox="0 0 40 49" style="position:absolute;left:-20px;top:-46px"><path d="M20 47S2 32 2 19a18 18 0 0 1 36 0C38 32 20 47 20 47Z" fill="#f4514d" stroke="white" stroke-width="3"/><circle cx="20" cy="19" r="7" fill="white"/></svg>' +
      (showNames ? '<span class="namepin end">' + esc(ends[1].name) + '</span>' : ''),
    { zIndexOffset: 1000 },
  )
  if (
    !nav &&
    map.getZoom() >= 7 &&
    map.latLngToContainerPoint(r.path[0]).distanceTo(map.latLngToContainerPoint(r.path.at(-1))) >
      135
  ) {
    const shown = [...new Set([r, other, ...options])]
    const occupied = []
    shown.forEach((route, i) => {
      if (mobile() && i >= 2) return
      const eco = route === pair[1] && (route !== pair[0] || kind === 1),
        normal = route === pair[0] && !eco
      let best = -1,
        pt
      for (let j = 21; j <= 79; j += 3) {
        const mid = at(route, j / 100),
          xy = map.latLngToContainerPoint(mid)
        if (occupied.some((p) => Math.abs(xy.x - p.x) < 110 && Math.abs(xy.y - p.y) < 64)) continue
        const gap = Math.min(
          2500,
          ...shown.filter((x) => x !== route).map((x) => nearest(x, mid).dist),
        )
        const n = (1 + gap) * (1 - Math.abs(j - 50) / 70)
        if (n > best) {
          pt = mid
          best = n
        }
      }
      if (!pt) return
      occupied.push(map.latLngToContainerPoint(pt))
      const label = eco ? 'Eco' : normal ? 'Normal' : 'Alternate'
      const el = marker(
        pt,
        '<button class="callout ' +
          (eco ? 'eco' : normal ? 'below' : 'alternate') +
          (route === r ? ' active' : '') +
          '" aria-label="' +
          label +
          ' route, ' +
          time(route.mins) +
          '">' +
          icon(eco ? 'Leaf' : normal ? 'Zap' : 'Route', 17) +
          time(route.mins) +
          '</button>',
        { interactive: true, zIndexOffset: 1200 },
      )
      const b = el.getElement().querySelector('button')
      L.DomEvent.disableClickPropagation(b)
      b.onclick = () => pickPath(route)
    })
  }
}
function setInputs() {
  const shown = browsing ? draft : ends
  fromInput.value = shown[0]?.name || ''
  toInput.value = shown[1]?.name || ''
}
async function plan(
  newEnds = ends,
  newMode = mode,
  reroute = false,
  force = false,
  newKind = kind,
  openRides = false,
  skip = [],
) {
  // Without both places there is nothing to route yet; just remember the choice.
  if (!newEnds[0]?.name || !newEnds[1]?.name) {
    mode = newMode
    kind = newKind
    renderModes()
    refreshMarkerArt()
    return false
  }
  hideSearch()
  cancelPick()
  map.closePopup()
  const job = ++pending
  locked = true
  if (!reroute) $('loading').hidden = false
  try {
    let routes = await routesFor(newEnds, newMode, force, skip)
    if (job !== pending) return
    if (!routes.length) throw Error('No route returned for those points.')
    const sample = demoKey(newEnds) && !force
    let skyData = sample ? await sky : null
    if (job !== pending) return
    if (skyData) routes.forEach((r) => (r.air = { ...skyData.air, snapshot: true }))
    const update = Promise.allSettled([
      forecast(routes),
      sample ? Promise.resolve() : measure(routes),
      json(weatherURL(newEnds[0].pt)),
    ])
    if (!sample) {
      const initial = await Promise.race([update, new Promise((res) => setTimeout(res, 3400))])
      if (initial?.[0].status === 'fulfilled')
        routes.forEach((r, i) => (r.air = initial[0].value[i]))
    }
    if (job !== pending) return
    if (skip.length)
      routes = routes.filter((q) => !skip.some((p) => nearest(q, p.pt).dist < (p.radius || 40)))
    if (!routes.length) throw Error('No clear alternative found. Existing route kept.')
    clearPoi(true)
    clearStep()
    resetConditions()
    offered = ''
    $('entranceAlert').hidden = true
    ends = newEnds
    mode = newMode
    kind = newKind
    leaveBrowse()
    options = routes
    pinned = null
    departOffset = 0
    pair = rankPaths()
    refreshMarkerArt()
    prepareRide(routes)
    temp = skyData ? { ...skyData.temp, snapshot: true } : null
    setInputs()
    renderModes()
    renderChoices()
    climate()
    routeChanged()
    if (openRides && rideLinks[mode] && !$('modal').open) booking(mode)
    if (!reroute) {
      collapse()
      if (flags.air) clearAir()
      drawRoute()
      fitRoute()
    } else if (nav) {
      nav.index = 0
      nav.off = 0
      nav.done = 0
      renderGuide()
      announce()
      toast(ui().rerouted)
    }
    drawRoute()
    update.then((values) => {
      if (job !== pending) return
      const [a, , w] = values
      if (a.status === 'fulfilled') routes.forEach((r, i) => (r.air = a.value[i]))
      if (w.status === 'fulfilled') temp = w.value
      if (nav) {
        climate()
        return
      }
      const old = current()
      pair = rankPaths()
      renderChoices()
      climate()
      if (old !== current()) {
        routeChanged()
        drawRoute()
        if (!flags.air) fitRoute()
      }
    })
  } catch (e) {
    if (job === pending) {
      toast(e.message, 6500)
      setInputs()
    }
    return false
  } finally {
    if (job === pending) {
      locked = false
      $('loading').hidden = true
    }
  }
  return true
}
function collapse() {
  document.querySelector('#handle button').textContent = 'View routes'
  $('planner').classList.remove('expanded')
  $('planner').scrollTop = 0
  layout()
}
bind('cancel', () => {
  pending++
  locked = false
  $('loading').hidden = true
  setInputs()
})
bind('swap', () => {
  if (!browsing) return plan([...ends].reverse())
  draft.reverse()
  setInputs()
  renderBrowse()
})
bind('in', () => (three ? three.zoom(1) : map.zoomIn()))
bind('out', () => (three ? three.zoom(-1) : map.zoomOut()))
bind('fit', () => {
  if (nav) nav.follow = false
  if (flags.air) clearAir()
  collapse()
  fitRoute()
})
bind('sat', () => base(!flags.sat))
function base(s) {
  flags.sat = s
  redraw()
  credit()
  if (three) three.base(s)
}
document.querySelector('#handle button').title = 'Show travel modes and route details'
let yStart = 0
function expand(s) {
  document.querySelector('#handle button').textContent = s ? 'Show map' : 'View routes'
  $('planner').classList.toggle('expanded', s)
  layout()
  if (!nav && !flags.air && !s) fitRoute()
}
$('handle').onclick = () => expand(!$('planner').classList.contains('expanded'))
$('handle').ontouchstart = (e) => (yStart = e.touches[0].clientY)
$('handle').ontouchend = (e) => {
  const dy = e.changedTouches[0].clientY - yStart
  if (Math.abs(dy) > 20) {
    e.preventDefault()
    expand(dy < 0)
  }
}
map.on('zoomend', drawRoute)
map.on('dragstart', () => {
  if (nav) nav.follow = false
  if (following) {
    following = false
    setGpsState(gpsState)
  }
})
let resizeTimer
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    layout()
    map.invalidateSize()
    if (activeSearch < 0 && !nav && !flags.air) fitRoute()
  }, 140)
})
new ResizeObserver(layout).observe($('planner'))
function hideSearch() {
  searchId++
  clearTimeout(searchTimer)
  activeSearch = -1
  $('search').hidden = true
  $('planner').classList.remove('searching')
  setInputs()
}
function endpoint(place, which) {
  const next = (browsing ? draft : ends).slice()
  next[which] = place
  hideSearch()
  if (browsing) {
    draft[which] = place
    setInputs()
    renderBrowse()
    if (!next[0] || !next[1]) {
      centerAt(place.pt, Math.max(14, map.getZoom()))
      return
    }
  }
  plan(next)
}

// Browse state: the map with no route. The Hyderabad example only loads on request.
let browsing = true,
  browseError = ''
const draft = [null, null]
const draftLayer = L.layerGroup().addTo(map)
function leaveBrowse() {
  browsing = false
  draft.fill(null)
  draftLayer.clearLayers()
  document.body.classList.remove('browsing')
}
function enterBrowse() {
  browsing = true
  document.body.classList.add('browsing')
  ends = [0, 1].map(() => ({ name: '', desc: '', pt: places[0].pt }))
  fromInput.value = toInput.value = ''
  renderBrowse()
}
function renderBrowse() {
  const card = $('browseCard')
  if (!card || !browsing) return
  draftLayer.clearLayers()
  draft.forEach((place, i) => {
    if (place)
      L.circleMarker(place.pt, {
        radius: 9,
        color: '#fff',
        weight: 3,
        fillColor: i ? '#f4514d' : '#0baf83',
        fillOpacity: 1,
      })
        .bindTooltip(esc(place.name))
        .addTo(draftLayer)
  })
  const located = fix && fix.acc <= 1000
  card.innerHTML = browseError
    ? '<strong>We could not get your location</strong><p>' +
      esc(browseError) +
      '</p><button class="primary wide" data-browse="locate">Retry location</button><button class="secondary wide" data-browse="manual">Enter location manually</button><button class="secondary wide" data-browse="search">Search for a place</button><button class="secondary wide" data-browse="demo">Show the Hyderabad demo trip</button>'
    : '<strong>Where would you like to go?</strong><p>' +
      (located
        ? 'You are near ' + esc(lastPlace || fix.pt.map((n) => n.toFixed(4)).join(', ')) + ' (±' + Math.round(fix.acc) + ' m).'
        : fix
          ? 'Your location is only approximate (±' + Math.round(fix.acc) + ' m). Choose your start on the map or search for it.'
          : gpsState === 'locating'
            ? 'Finding your location…'
          : 'This map view is not your location yet.') +
      '</p>' +
      (located
        ? '<button class="primary wide" data-browse="here">Start from my location</button>'
        : '<button class="primary wide" data-browse="locate">Use my location</button>') +
      '<button class="secondary wide" data-browse="search">Search for a place</button><button class="secondary wide" data-browse="demo">Show the Hyderabad demo trip</button>'
  card.querySelectorAll('[data-browse]').forEach(
    (button) =>
      (button.onclick = () => {
        const action = button.dataset.browse
        if (action === 'locate') {
          browseError = ''
          locate('show')
          renderBrowse()
        } else if (action === 'here') useCurrentLocation(0)
        else if (action === 'demo') plan(places.slice(0, 2))
        else {
          browseError = ''
          renderBrowse()
          ;(action === 'manual' ? fromInput : toInput).focus()
        }
      }),
  )
}
window.addEventListener('mappie:location-error', (e) => {
  browseError = e.detail.message
  renderBrowse()
})
window.addEventListener('mappie:location', () => {
  if (fix) browseError = ''
})
// "Open map": show where the rider actually is, or say why that is not possible.
function openAtUser() {
  map.invalidateSize()
  if (!browsing) {
    fitRoute()
    return
  }
  browseError = ''
  if (fix && Date.now() - fix.time < 60000 && fix.acc <= 1000) {
    following = true
    centerAt(fix.pt, 16)
  } else locate('show')
  renderBrowse()
}

// Names for coordinates, newest request wins at each call site.
const reverseCache = new Map()
async function reverseName(pt, ms = 6500) {
  const key = pt.map((n) => n.toFixed(4)).join(',')
  if (reverseCache.has(key)) return reverseCache.get(key)
  const data = await json(
    'https://photon.komoot.io/reverse?' +
      new URLSearchParams({ lat: pt[0].toFixed(5), lon: pt[1].toFixed(5), limit: 1, lang: 'en' }),
    ms,
  )
  const p = data.features?.[0]?.properties
  if (!p) return null
  const name = [...new Set([p.name || p.street, p.locality || p.district, p.city].filter(Boolean))]
    .slice(0, 3)
    .join(', ')
  if (name) reverseCache.set(key, name)
  return name || null
}
// A fix from the shared watch, waiting for one if needed.
function nextFix(timeout = 16000) {
  if (fix && Date.now() - fix.time < 15000 && fix.acc <= 150) return Promise.resolve(fix)
  return new Promise((resolve, reject) => {
    let rough = null
    const done = (fn, value) => {
      clearTimeout(timer)
      window.removeEventListener('mappie:location', heard)
      window.removeEventListener('mappie:location-error', failed)
      fn(value)
    }
    const heard = () => {
      if (!fix) return
      rough = fix
      if (fix.acc <= 150) done(resolve, fix)
    }
    const failed = (e) => done(reject, Object.assign(Error(e.detail.message), { code: e.detail.code }))
    const timer = setTimeout(
      () =>
        rough
          ? done(resolve, rough)
          : done(reject, Object.assign(Error('Finding your location timed out.'), { code: 3 })),
      timeout,
    )
    window.addEventListener('mappie:location', heard)
    window.addEventListener('mappie:location-error', failed)
    locate('show')
  })
}
async function currentPlace() {
  const here = await nextFix()
  let name = null
  try {
    name = await reverseName(here.pt)
  } catch {}
  return {
    name: name ? 'Current location · ' + name : 'Current location (' + here.pt.map((n) => n.toFixed(5)).join(', ') + ')',
    desc: 'Accurate to about ' + Math.round(here.acc) + ' m',
    pt: here.pt.slice(),
    accuracy: here.acc,
  }
}
async function useCurrentLocation(which) {
  toast('Finding your location…', 3000)
  try {
    const place = await currentPlace()
    if (place.accuracy > 500)
      toast('Your location is only accurate to about ' + Math.round(place.accuracy) + ' m. Check the start point.', 7000)
    endpoint(place, which)
  } catch (error) {
    toast(error.message, 6500)
  }
}
function cancelPick() {
  pick = -1
  $('pick').hidden = true
  $('map').style.cursor = ''
}
function point(pt) {
  const name = pt.map((n) => n.toFixed(5)).join(', ')
  return { pt, name, desc: 'Dropped pin' }
}
function startPick(which) {
  if (three) exit3D()
  hideSearch()
  pick = which
  collapse()
  $('pick').hidden = false
  $('pick').innerHTML =
    'Tap the map to set ' +
    (which ? 'destination' : 'start') +
    ' <button id="unpick">Cancel</button>'
  bind('unpick', cancelPick)
  $('map').style.cursor = 'crosshair'
}
let highlighted = -1
function suggestions(list, q, status = '') {
  const i = activeSearch
  if (i < 0) return
  results = list
  highlighted = -1
  $('search').innerHTML =
    (!q
      ? '<button data-gps>' +
        icon('LocateFixed', 18) +
        'Use my location</button><button data-pin>' +
        icon('MapPinPlus', 18) +
        'Choose on map</button>'
      : '') +
    list
      .map(
        (p, j) =>
          '<button data-hit="' +
          j +
          '">' +
          icon('MapPin', 18) +
          '<span>' +
          esc(p.name) +
          '<small>' +
          esc(p.desc) +
          '</small></span></button>',
      )
      .join('') +
    (status ? '<p>' + esc(status) + '</p>' : '')
  $('search')
    .querySelectorAll('[data-hit]')
    .forEach((b) => (b.onclick = () => endpoint(list[+b.dataset.hit], i)))
  const gps = $('search').querySelector('[data-gps]')
  if (gps)
    gps.onclick = () => {
      hideSearch()
      useCurrentLocation(i)
    }
  const drop = $('search').querySelector('[data-pin]')
  if (drop) drop.onclick = () => startPick(i)
}
function query(q, go = false) {
  const which = activeSearch,
    job = ++searchId
  clearTimeout(searchTimer)
  const coord = localCoords(q),
    list = coord
      ? [coord]
      : places.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 4 : 3)
  if (go && list.length) return endpoint(list[0], which)
  suggestions(list, q, !list.length ? 'Looking up places…' : '')
  if (q.length < 2 || coord) {
    if (!list.length) suggestions([], q, 'Enter a longer place name.')
    return
  }
  searchTimer = setTimeout(
    async () => {
      try {
        const other = await searchOnline(q, map.getCenter())
        if (job !== searchId) return
        const all = [...list, ...other.filter((p) => !list.some((k) => distance(k.pt, p.pt) < 80))]
        if (go && all.length) return endpoint(all[0], which)
        suggestions(all, q, all.length ? '' : 'No results. Try a nearby landmark or coordinates.')
      } catch {
        if (job === searchId)
          suggestions(list, q, 'Online search unavailable. Try coordinates or pick on the map.')
      }
    },
    go ? 0 : 550,
  )
}
;[fromInput, toInput].forEach((el, i) => {
  el.onfocus = () => {
    cancelPick()
    hideLayers()
    activeSearch = i
    $('search').hidden = false
    $('planner').classList.add('searching')
    el.select()
    query('')
  }
  el.oninput = () => query(el.value.trim())
  el.onkeydown = (e) => {
    if (e.key === 'Escape') {
      el.blur()
      hideSearch()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (highlighted >= 0) endpoint(results[highlighted], i)
      else if (el.value.trim()) query(el.value.trim(), true)
    }
    if (['ArrowUp', 'ArrowDown'].includes(e.key) && results.length) {
      e.preventDefault()
      highlighted = (highlighted + (e.key === 'ArrowUp' ? -1 : 1) + results.length) % results.length
      $('search')
        .querySelectorAll('[data-hit]')
        .forEach((b, j) => {
          b.classList.toggle('highlight', j === highlighted)
          if (j === highlighted) b.scrollIntoView({ block: 'nearest' })
        })
    }
  }
})
let pointJob = 0
function mapPoint(pt) {
  if (nav) return
  if (pick >= 0) {
    const i = pick
    cancelPick()
    const chosen = point(pt)
    endpoint(chosen, i)
    // Replace the coordinates with a readable name once it arrives.
    reverseName(pt)
      .then((name) => {
        if (!name) return
        chosen.name = name
        setInputs()
        renderBrowse()
        if (!browsing) drawRoute()
      })
      .catch(() => {})
    return
  }
  const job = ++pointJob
  const chosen = point(pt)
  const atUser = fix && distance(fix.pt, pt) <= Math.max(25, Math.min(fix.acc, 80))
  const el = document.createElement('div')
  el.className = 'pointCard'
  el.innerHTML =
    (atUser ? '<small>Current location</small>' : '') +
    '<b class="pointName">Finding address…</b><p>Latitude ' +
    pt[0].toFixed(5) +
    '<br>Longitude ' +
    pt[1].toFixed(5) +
    '</p><div class="row"><button class="secondary" data-end="0">From here</button><button class="primary" data-end="1">To here</button></div>'
  const popup = three
    ? three.popup(pt, el)
    : L.popup({
        autoPanPaddingTopLeft: [mobile() ? 12 : $('planner').getBoundingClientRect().right + 10, 85],
        autoPanPaddingBottomRight: [60, mobile() ? $('planner').offsetHeight + 8 : 30],
        minWidth: 230,
      })
        .setLatLng(pt)
        .setContent(el)
        .openOn(map)
  el.querySelectorAll('[data-end]').forEach(
    (button) =>
      (button.onclick = () => {
        if (three) popup.remove()
        else map.closePopup()
        endpoint(chosen, +button.dataset.end)
      }),
  )
  reverseName(pt)
    .catch(() => null)
    .then((name) => {
      if (job !== pointJob) return
      chosen.name = atUser ? 'Current location · ' + (name || chosen.name) : name || chosen.name
      el.querySelector('.pointName').textContent = name || 'No address found here'
      setInputs()
    })
}
map.on('click', (e) => {
  if (activeSearch >= 0) {
    hideSearch()
    return
  }
  if (!$('layerPanel').hidden) {
    hideLayers()
    return
  }
  if (flags.air && pick === -1) {
    probeAir(e.latlng)
    return
  }
  mapPoint([e.latlng.lat, e.latlng.lng])
})
document.addEventListener('mousedown', (e) => {
  if (activeSearch >= 0 && !e.target.closest('.fields')) hideSearch()
  if (!e.target.closest('#layerPanel,#layers') && !e.target.closest('#map')) hideLayers()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('modal').open) {
    hideSearch()
    hideLayers()
    cancelPick()
  }
})
function hideLayers() {
  $('layerPanel').hidden = true
  $('layers').setAttribute('aria-expanded', 'false')
  $('layers').classList.remove('active')
}

function preferencePanel() {
  const range = (id, name, max, v, step) =>
    '<label class="spread" for="' +
    id +
    '">' +
    name +
    '<b id="' +
    id +
    'Value"></b></label><input id="' +
    id +
    '" type="range" min="0" max="' +
    max +
    '" value="' +
    v +
    '" step="' +
    step +
    '">'
  modal(
    'Eco preferences',
    '<p>Balance arrival time with modeled particle levels and distance close to major roads.</p>' +
      range('road', 'Avoid major roads', 2, prefs.road, 0.1) +
      range('pm', 'Prioritize lower PM2.5', 2, prefs.pm, 0.1) +
      range('detour', 'Maximum extra time', 100, prefs.detour, 5) +
      '<div class="rule"></div><p>Normal Maps always picks the quickest returned option. Eco Maps may choose the same route.</p><div class="row" style="margin-top:17px"><button class="secondary" id="reset">Reset</button><button class="primary" id="apply">Apply preferences</button></div>',
  )
  const update = () => {
    for (let key of Object.keys(defaults))
      $(key + 'Value').textContent =
        key === 'detour'
          ? $('detour').value + '%'
          : +$(key).value === 0
            ? 'Off'
            : +$(key).value < 0.8
              ? 'Low'
              : +$(key).value < 1.4
                ? 'Balanced'
                : 'High'
  }
  for (let key of Object.keys(defaults)) $(key).oninput = update
  update()
  bind('reset', () => {
    for (let k of Object.keys(defaults)) $(k).value = defaults[k]
    update()
  })
  bind('apply', () => {
    prefs = Object.fromEntries(Object.keys(defaults).map((key) => [key, +$(key).value]))
    save('prefs', prefs)
    closeModal()
    if (!options.length) return
    pair = rankPaths()
    select(kind)
    if (!flags.air) fitRoute()
  })
}
bind('compare', preferencePanel)
function plannerInfo() {
  const r = current()
  if (!r) return
  const a = r.air,
    [fast, eco] = pair
  const line = (i) => {
    const q = pair[i]
    return (
      '<div class="item"><span class="iconbox">' +
      icon(i ? 'Leaf' : 'Zap') +
      '</span><span><strong>' +
      (i ? 'Eco Maps' : 'Normal Maps') +
      '</strong><small>' +
      km(q.km) +
      ' · ' +
      time(q.mins) +
      '</small></span><div><b>' +
      (Number.isFinite(q.major) ? km(q.major) : '—') +
      '</b><small>near major roads</small></div></div>'
    )
  }
  const best = a ? Math.min(...a.pm2_5.slice(0, 7).filter(Number.isFinite)) : null
  const next = a?.pm2_5.indexOf(best)
  const max = a ? Math.max(1, ...a.pm2_5.slice(0, 7).filter(Number.isFinite)) : 1
  const h = (i) => hour(a.time[i] + 'Z')
  let data = '<p>Air forecasts are unavailable. Check your connection and refresh to try again.</p>'
  if (a) {
    const v = Math.round(a.us_aqi[0])
    data =
      '<p class="row"><span class="dot" style="--color:' +
      band(v)[1] +
      '"></span><b>US AQI ' +
      v +
      '</b> · ' +
      band(v)[2] +
      '</p>' +
      '<h3>Cleaner departure window</h3><p>' +
      (a.snapshot
        ? 'Saved example for ' + new Date(a.time[0] + 'Z').toLocaleDateString() + '. '
        : next === 0
          ? 'Lowest modeled PM2.5 in this window is now. '
          : 'Lowest modeled PM2.5 around ' + h(next) + '. ') +
      'Average along your route, in µg/m³.</p><div class="forecast">' +
      a.time
        .slice(0, 7)
        .map(
          (t, i) =>
            '<div class="' +
            (i === next ? 'best' : '') +
            '"><span>' +
            h(i) +
            '</span><i style="width:' +
            (44 * a.pm2_5[i]) / max +
            '%;--color:' +
            (i === next ? '#009a70' : '#b2c8d1') +
            '"></i><strong>' +
            (a.pm2_5[i]?.toFixed(1) ?? '—') +
            '</strong></div>',
        )
        .join('') +
      '</div>'
  }
  modal(
    'Route insights',
    '<button id="journeyInfo" class="item">' +
      icon('CloudSun') +
      'Weather by arrival time & comfort</button>' +
      line(0) +
      line(1) +
      '<p>' +
      (fast === eco ? 'Both options use the same path. ' : '') +
      (Number.isFinite(r.major)
        ? 'We sample the path within 34 m of mapped primary roads, trunk roads and motorways. This is a traffic exposure proxy, not a pollution measurement.'
        : 'Road proximity is unavailable for this route.') +
      '</p><div class="rule"></div>' +
      data +
      '<div class="rule"></div><p class="subtle">CAMS via Open-Meteo provides regional forecasts. Conditions may be similar across nearby routes. Actual exposure depends on local traffic, travel time and other factors. Times use your device clock.</p>' +
      (temp?.current
        ? '<p class="subtle">At the start · ' +
          Math.round(temp.current.temperature_2m) +
          '°C' +
          (temp.snapshot ? ' (saved)' : '') +
          '</p>'
        : '') +
      '<button id="refreshAir" class="wide secondary">' +
      icon('RefreshCw', 17) +
      'Refresh conditions</button>',
  )
  bind('journeyInfo', weatherPanel)
  bind('refreshAir', async () => {
    $('refreshAir').disabled = true
    $('refreshAir').textContent = 'Checking forecasts…'
    const routes = options
    try {
      const f = await forecast(routes)
      if (options !== routes) return
      routes.forEach((r, i) => (r.air = f[i]))
      if (!nav) {
        pair = rankPaths()
        renderChoices()
        drawRoute()
        routeChanged()
      }
      try {
        const w = await json(weatherURL(ends[0].pt), 4400)
        if (options === routes) temp = w
      } catch {}
      climate()
      if ($('modal').open && $('refreshAir')) plannerInfo()
    } catch {
      if ($('refreshAir')) {
        $('refreshAir').textContent = 'Unavailable · Retry'
        $('refreshAir').disabled = false
      }
    }
  })
}
bind('insight', plannerInfo)
bind('climate', conditions)
function settings() {
  hideLayers()
  modal(
    'Settings',
    '<button class="item" id="voiceOptions">' +
      icon('AudioLines') +
      'Regional voice & mixed speech</button><label class="spread">Spoken directions<input type="checkbox" id="spoken" ' +
      (voice ? 'checked' : '') +
      '></label><p>Pick a language for on-screen directions, voice and route help.</p><label for="lang">Directions and voice</label><select id="lang">' +
      Object.keys(cues)
        .map(
          (k) =>
            '<option value="' +
            k +
            '" ' +
            (lang === k ? 'selected' : '') +
            '>' +
            cues[k][0] +
            '</option>',
        )
        .join('') +
      '</select><p class="subtle">Road names and the original English instruction remain visible. Voice availability varies by language and device.</p><div class="rule"></div><button id="ecoSettings" class="item">' +
      icon('SlidersHorizontal') +
      '<span>Eco preferences</span>' +
      icon('ChevronRight', 16) +
      '</button><button id="refreshRoute" class="item">' +
      icon('RefreshCw') +
      '<span>Recalculate route online</span>' +
      icon('ChevronRight', 16) +
      '</button><button id="clearGps" class="item">' +
      icon('LocateOff') +
      'Stop location tracking</button><div class="rule"></div><h3>About this map</h3><p>Route times are estimates without live traffic. ' +
      (demoKey(ends) ? 'The opening trip uses saved Valhalla directions from 24 Dec 2026. ' : '') +
      'Air data marked * is a saved forecast. 3D buildings use mapped or estimated heights.</p><h3>Location and privacy</h3><p>Location is optional. Route endpoints, map areas and searches go to the relevant providers. Bookmarks and settings stay in this browser. Use the location control to stop tracking.</p><h3>Data providers</h3><p class="subtle">© OpenStreetMap contributors, OpenMapTiles, OpenFreeMap, CARTO, Valhalla and OSRM via FOSSGIS, Photon by komoot, Esri World Imagery, CAMS and Open-Meteo. Rivers from Natural Earth and OSM. Simplified state outlines by DataMeet India via geoBoundaries, <a href="https://creativecommons.org/licenses/by/2.5/in/" target="_blank" rel="noopener">CC BY 2.5 IN</a>. Boundaries are indicative.</p>',
  )
  bind('voiceOptions', voicePanel)
  $('lang').onchange = () => {
    setLanguage($('lang').value)
  }
  $('spoken').onchange = () => {
    voice = $('spoken').checked
    save('voice', voice)
    if (!voice) speechStop()
  }
  $('ecoSettings').disabled = $('refreshRoute').disabled = !!nav
  bind('ecoSettings', preferencePanel)
  bind('refreshRoute', () => {
    closeModal()
    plan(ends, mode, false, true)
  })
  bind('clearGps', () => {
    closeModal()
    if (nav) endNavigation()
    stopGPS()
    toast('Location tracking stopped.')
  })
}
bind('settings', settings)
function bookmarks() {
  hideLayers()
  let list = read('routes', []),
    key = JSON.stringify([ends.map((p) => p.pt), mode, kind]),
    saved = list.some((r) => r.key === key)
  modal(
    'Saved routes',
    '<p>Available on this device. Opening a saved trip recalculates its route.</p><button class="wide primary" id="saveTrip" ' +
      (saved || nav ? 'disabled' : '') +
      '>' +
      icon(saved ? 'BookmarkCheck' : 'Bookmark', 18) +
      (saved ? 'Current route saved' : 'Save current route') +
      '</button><div class="rule"></div>' +
      (!list.length
        ? '<p class="pending">No saved routes yet</p>'
        : list
            .map(
              ({ ends, kind, mode }, i) =>
                '<div class="row"><button class="item" data-open="' +
                i +
                '">' +
                icon(kind ? 'Leaf' : 'Zap') +
                '<span>' +
                esc(ends[0].name) +
                ' to ' +
                esc(ends[1].name) +
                '<small>' +
                modes[mode][0] +
                ' · ' +
                (kind ? 'Eco' : 'Normal') +
                ' Maps</small></span></button><button data-delete="' +
                i +
                '" class="round" aria-label="Remove saved route">' +
                icon('Trash2', 18) +
                '</button></div>',
            )
            .join('')),
  )
  bind('saveTrip', () => {
    if (save('routes', [{ ends, mode, kind, key }, ...list])) bookmarks()
  })
  document.querySelectorAll('[data-delete]').forEach(
    (b) =>
      (b.onclick = () => {
        list.splice(+b.dataset.delete, 1)
        save('routes', list)
        bookmarks()
      }),
  )
  document.querySelectorAll('[data-open]').forEach((b) => {
    b.disabled = !!nav
    b.onclick = () => {
      const r = list[+b.dataset.open]
      closeModal()
      plan(r.ends, r.mode, false, false, r.kind)
    }
  })
}
bind('bookmarks', bookmarks)
let states,
  rivers,
  area = 'Telangana',
  airLayer,
  gridData,
  aqJob = 0,
  riverGroup = L.layerGroup(),
  aqStore = new Map()
const getStates = () =>
  states ? Promise.resolve(states) : json('data/states.json').then((d) => (states = d))
function layers() {
  const item = (flag, ic, title, desc) =>
    '<button class="item ' +
    (flags[flag] ? 'active' : '') +
    '" data-flag="' +
    flag +
    '" aria-pressed="' +
    flags[flag] +
    '">' +
    icon(ic) +
    '<span>' +
    title +
    '<small>' +
    desc +
    '</small></span>' +
    icon(flags[flag] ? 'CircleCheck' : 'ChevronRight', 17) +
    '</button>'
  $('layers').classList.add('active')
  $('layers').setAttribute('aria-expanded', 'true')
  $('layerPanel').hidden = false
  $('layerPanel').innerHTML =
    '<div class="spread"><h2>Map layers</h2><button class="close" id="closeLayers" aria-label="Close layers">' +
    icon('X', 19) +
    '</button></div><h3>Map type</h3><div class="row"><button class="material ' +
    (!flags.sat ? 'active' : '') +
    '" data-base="street"><i></i>Streets</button><button class="material ' +
    (flags.sat ? 'active' : '') +
    '" data-base="sat"><i></i>Satellite</button></div><h3>Environment</h3>' +
    item('air', 'Wind', 'Air quality · AQI', 'Color map by state') +
    item('water', 'Waves', 'Rivers', 'Rivers, lakes and streams') +
    item('parks', 'Trees', 'Green spaces', 'Parks and woodland') +
    '<button id="routeAir" class="item ' +
    (pointsShown ? 'active' : '') +
    '">' +
    icon('CloudSun') +
    '<span>Route weather & AQI<small>PM2.5, PM10, wind and rain</small></span>' +
    icon(pointsShown ? 'CircleCheck' : 'ChevronRight', 17) +
    '</button><button id="liveFlow" class="item ' +
    (flowEnabled ? 'active' : '') +
    '">' +
    icon('TrafficCone') +
    '<span>Traffic & incidents</span>' +
    icon(flowEnabled ? 'CircleCheck' : 'ChevronRight', 17) +
    '</button>' +
    '<button id="near" class="item">' +
    icon('MapPinned') +
    '<span>Places on route<small>55 categories and booking links</small></span>' +
    icon('ChevronRight', 17) +
    '</button>' +
    '<div class="mobileOnly rule"></div><button id="compactCompass" class="item">' +
    icon('Compass') +
    'Compass &amp; location</button><button id="compactScene" class="item">' +
    icon(three ? 'Map' : 'Box') +
    (three ? 'Return to 2D' : 'View in 3D') +
    '</button><button id="mobileLang" class="item mobileOnly">' +
    icon('Languages') +
    'Language · ' +
    esc(cues[lang][0]) +
    '</button><div class="mobileOnly spread"><button id="mobileSaved" class="secondary">' +
    icon('Bookmark', 16) +
    'Saved</button><button id="mobilePrefs" class="secondary">' +
    icon('Settings', 16) +
    'Settings</button></div>'
  bind('compactCompass', compassPanel)
  bind('compactScene', () => {
    hideLayers()
    collapse()
    $('dimension').click()
  })
  bind('mobileLang', languagePanel)
  bind('liveFlow', trafficPanel)
  bind('routeAir', () => {
    hideLayers()
    toggleSamples()
  })
  bind('near', findNearby)
  bind('closeLayers', hideLayers)
  bind('mobilePrefs', settings)
  bind('mobileSaved', bookmarks)
  document.querySelectorAll('[data-base]').forEach(
    (b) =>
      (b.onclick = () => {
        base(b.dataset.base === 'sat')
        hideLayers()
      }),
  )
  document.querySelectorAll('[data-flag]').forEach(
    (b) =>
      (b.onclick = async () => {
        hideLayers()
        collapse()
        if (three) exit3D()
        const flag = b.dataset.flag
        if (flag === 'air') {
          if (flags.air) {
            clearAir()
            fitRoute()
          } else if (nav) toast('End navigation to explore a statewide AQI map.')
          else await startAir()
          return
        }
        flags[flag] = !flags[flag]
        redraw()
        credit()
        if (flag === 'water') {
          if (flags.water) {
            try {
              rivers ??= await json('data/rivers.json')
              if (flags.water) riverGroup.addTo(map)
            } catch {
              toast('Only local waterways are available.')
            }
            if (!flags.air && !nav && flags.water) {
              centerAt(ends[0].pt, 9)
              toast('Rivers highlighted in blue. Zoom in for small waterways.')
            }
            drawRivers()
          } else {
            riverGroup.remove()
            riverGroup.clearLayers()
          }
        } else
          toast(
            flags.parks ? 'Parks and woodland highlighted in green.' : 'Green spaces layer off.',
          )
      }),
  )
}
bind('layers', () => {
  if ($('layerPanel').hidden) {
    hideSearch()
    layers()
  } else hideLayers()
})
function drawRivers() {
  riverGroup.clearLayers()
  if (!rivers || !flags.water || map.getZoom() > 11.7) return
  const b = map.getBounds().pad(0.2)
  for (const [name, line] of rivers) {
    if (!line.some((p) => b.contains(p))) continue
    const way = L.polyline(line, {
      color: '#0078e9',
      weight: map.getZoom() > 9 ? 3.6 : 2.6,
      opacity: 0.92,
      pane: 'overlayPane',
      smoothFactor: 1,
    }).addTo(riverGroup)
    if (name) way.bindTooltip(esc(name), { sticky: true })
  }
}
map.on('moveend', drawRivers)
function contains(rings, [lat, lon]) {
  return rings.some((ring) => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      let [a, b] = ring[i],
        [c, d] = ring[j]
      if (a > lat !== c > lat && lon < ((d - b) * (lat - a)) / (c - a) + b) inside = !inside
    }
    return inside
  })
}
function clearAir() {
  aqJob++
  flags.air = false
  gridData = null
  airLayer?.remove()
  $('legend').hidden = true
  credit()
  drawRoute()
  map.closePopup()
}
function legend(msg) {
  $('legend').hidden = false
  $('legend').innerHTML =
    '<div class="spread"><b>US AQI</b><select id="stateList" aria-label="Choose state">' +
    [...Object.keys(states).sort(), 'Map area']
      .map((s) => '<option ' + (s === area ? 'selected' : '') + '>' + esc(s) + '</option>')
      .join('') +
    '</select><button class="close" id="exitAir" aria-label="Close air quality">' +
    icon('X', 18) +
    '</button></div><div class="scale">' +
    bands
      .map(
        ([n, c, name], i) =>
          '<div style="border-color:' +
          c +
          '" title="' +
          name +
          '">' +
          ['0–50', '51–100', '101–150', '151–200', '201–300', '301+'][i] +
          '</div>',
      )
      .join('') +
    '</div><p>' +
    esc(msg) +
    '</p>'
  bind('exitAir', () => {
    clearAir()
    fitRoute()
  })
  $('stateList').onchange = (e) => startAir(e.target.value)
}
function interp(vals, u, v) {
  const x = Math.max(0, Math.min(6, Math.floor(u))),
    y = Math.max(0, Math.min(6, Math.floor(v))),
    i = y * 8 + x
  const dx = Math.max(0, Math.min(1, u - x)),
    dy = Math.max(0, Math.min(1, v - y))
  return (
    (vals[i] * (1 - dx) + vals[i + 1] * dx) * (1 - dy) +
    (vals[i + 8] * (1 - dx) + vals[i + 9] * dx) * dy
  )
}
function probeAir(p) {
  if (!gridData || !contains(gridData.rings, [p.lat, p.lng])) return
  const { values, w, s, e, n } = gridData,
    q = Math.round(interp(values, ((p.lng - w) * 7) / (e - w), ((p.lat - s) * 7) / (n - s)))
  const [, color, name] = band(q)
  L.popup()
    .setLatLng(p)
    .setContent(
      '<div class="row"><i class="dot" style="--color:' +
        color +
        '"></i><b>US AQI ' +
        q +
        '</b></div><p>' +
        name +
        ' · Regional model</p>',
    )
    .openOn(map)
}
async function startAir(requested) {
  const job = ++aqJob
  flags.air = true
  gridData = null
  airLayer?.remove()
  credit()
  try {
    await getStates()
    if (job !== aqJob) return
    area =
      requested || Object.keys(states).find((k) => contains(states[k], ends[0].pt)) || 'Map area'
    const center = map.getCenter(),
      y = center.lat,
      x = center.lng
    const rings = states[area] || [
      [
        [y - 1.8, x - 2],
        [y + 1.8, x - 2],
        [y + 1.8, x + 2],
        [y - 1.8, x + 2],
      ],
    ]
    const box = L.latLngBounds(rings.flat()),
      n = box.getNorth(),
      s = box.getSouth(),
      w = box.getWest(),
      e = box.getEast()
    const pad = layout()
    pad.t = mobile() ? 84 : 100
    pad.b = mobile() ? $('planner').offsetHeight + 147 : 180
    pad.l = mobile() ? 19 : $('planner').getBoundingClientRect().right + 47
    pad.r = mobile() ? 40 : 84
    fitBounds(box, 11, pad)
    drawRoute()
    legend('Loading regional air forecast…')
    const points = Array.from({ length: 64 }, (_, i) => [
      s + ((n - s) * Math.floor(i / 8)) / 7,
      w + ((e - w) * (i % 8)) / 7,
    ])
    const id = [area, w, s].join()
    let data = aqStore.get(id)
    if (!data || Date.now() - data.fetched > 1800000) {
      try {
        const raw = await json(airURL(points, 'current=us_aqi,pm2_5'), 12000)
        data = {
          date: raw[0].current.time + 'Z',
          values: raw.map((r) => r.current.us_aqi),
          fetched: Date.now(),
        }
        if (data.values.length !== 64 || !data.values.every(Number.isFinite))
          throw Error('Missing AQI')
        aqStore.set(id, data)
      } catch {
        if (area !== 'Telangana')
          throw Error('Forecast unavailable for this area. Try a different state.')
        data = { ...(await json('data/tg.json')), saved: true }
      }
    }
    if (job !== aqJob) return
    gridData = { ...data, rings, n, s, e, w }
    const canvas = document.createElement('canvas'),
      size = 720
    canvas.height = canvas.width = size
    const ctx = canvas.getContext('2d'),
      xy = (pt) => map.project(pt, 10),
      top = xy([n, w]),
      bot = xy([s, e])
    ctx.beginPath()
    for (let ring of rings) {
      ring.forEach((p, i) => {
        const a = xy(p)
        ctx[i ? 'lineTo' : 'moveTo'](
          ((a.x - top.x) / (bot.x - top.x)) * size,
          ((a.y - top.y) / (bot.y - top.y)) * size,
        )
      })
      ctx.closePath()
    }
    ctx.save()
    ctx.clip('evenodd')
    for (let j = 0; j < size; j += 3) {
      const latitude = map.unproject(L.point(top.x, top.y + ((bot.y - top.y) * j) / size), 10).lat
      for (let i = 0; i < size; i += 3) {
        const val = interp(data.values, (i * 7) / size, ((latitude - s) * 7) / (n - s))
        ctx.fillStyle = band(Math.round(val))[1]
        ctx.fillRect(i, j, 3, 3)
      }
    }
    ctx.restore()
    ctx.strokeStyle = tone('#314f59')
    ctx.lineWidth = 3
    ctx.stroke()
    airLayer = L.imageOverlay(canvas.toDataURL(), box, { opacity: 0.63, pane: 'atmos' }).addTo(map)
    const date = new Date(data.date)
    legend(
      (data.saved ? 'Saved · ' + date.toLocaleDateString() : 'Modeled · ' + hour(date)) +
        ' · 64 samples, interpolated. Tap for AQI.',
    )
  } catch (e) {
    if (job !== aqJob) return
    if (states) legend(e.message)
    else {
      clearAir()
      toast('State boundaries unavailable.')
    }
  }
}
let watch = null,
  accuracyCircle,
  blueDot,
  speedPin,
  gpsPurpose = 'show',
  firstFix = false,
  lastReroute = 0,
  gpsJob = 0,
  following = false,
  gpsState = 'off',
  modeChosen = false,
  glide = 0,
  shownAt = null,
  travelHeading = null
function setGpsState(state) {
  gpsState = state
  $('locate').classList.toggle('active', state !== 'off' && following)
  $('locate').classList.toggle('tracking', state !== 'off' && !following)
  window.dispatchEvent(new CustomEvent('mappie:location', { detail: locationState() }))
}
const locationState = () => ({
  pt: fix?.pt || null,
  accuracy: fix?.acc ?? null,
  heading: travelHeading,
  speed: fix?.speed ?? null,
  time: fix?.time || 0,
  status: gpsState,
  follow: nav ? !!nav.follow : following,
  mode,
  place: lastPlace,
})
function stopWatch() {
  gpsJob++
  if (watch !== null) navigator.geolocation?.clearWatch(watch)
  watch = null
}
function stopGPS() {
  stopHands()
  stopWatch()
  leaveRadio()
  stopCompass()
  lastPlace = ''
  reverseID++
  fix = null
  firstFix = false
  following = false
  travelHeading = null
  cancelAnimationFrame(glide)
  accuracyCircle?.remove()
  blueDot?.remove()
  speedPin?.remove()
  accuracyCircle = blueDot = speedPin = shownAt = null
  window.mappieSpeed.reset()
  three?.gps(null)
  three?.speed(null)
  $('gpsStatus').hidden = true
  setGpsState('off')
}
function gpsMessage(label) {
  $('gpsStatus').hidden = false
  $('gpsStatus').innerHTML =
    icon('LocateFixed', 16) +
    '<span>' +
    esc(label) +
    '</span><button id="stopGps" aria-label="Stop location">' +
    icon('X', 16) +
    '</button>'
  bind('stopGps', () => {
    stopGPS()
    if (nav) {
      nav.preview = true
      renderGuide()
    }
  })
}
function gpsError(err) {
  const label =
    err.code === 1
      ? 'Location permission is off. Allow location in your browser and device settings, then try again.'
      : err.code === 3
        ? 'Finding your location timed out. Move near a window or outdoors and try again.'
        : err.code === 2
          ? 'Your device could not work out its position. Check that location services are on.'
          : 'This browser cannot provide your location.'
  // A lost signal keeps the last known position and keeps watching.
  if (fix && err.code !== 1) {
    gpsMessage('GPS signal lost · showing last position')
    setGpsState('stale')
    return
  }
  stopGPS()
  if (nav) {
    nav.preview = true
    renderGuide()
  }
  toast(label, 7000)
  window.dispatchEvent(new CustomEvent('mappie:location-error', { detail: { code: err.code, message: label } }))
}
function startWatch() {
  stopWatch()
  const job = gpsJob
  try {
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        if (job !== gpsJob) return
        const { latitude, longitude, accuracy } = pos.coords
        if (
          ![latitude, longitude, accuracy].every(Number.isFinite) ||
          Date.now() - pos.timestamp > 60000 ||
          pos.timestamp < (fix?.time || 0)
        )
          return
        // A much rougher reading straight after a good one is noise, unless it has clearly moved.
        if (
          fix &&
          accuracy > Math.max(130, fix.acc * 3) &&
          pos.timestamp - fix.time < 15000 &&
          distance(fix.pt, [latitude, longitude]) < accuracy
        )
          return
        handleFix({
          pt: [latitude, longitude],
          time: pos.timestamp,
          acc: accuracy,
          heading: pos.coords.heading,
          speed: pos.coords.speed,
        })
      },
      (err) => {
        if (job === gpsJob) gpsError(err)
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    )
  } catch {
    gpsError({ code: 1 })
  }
}
function locate(purpose = 'show') {
  if (!isSecureContext || !navigator.geolocation) {
    if (nav) {
      nav.preview = true
      renderGuide()
    }
    const message = !isSecureContext
      ? 'Location needs a secure page: open Mappie over HTTPS or on localhost. You can still choose a point manually.'
      : 'This browser cannot provide your location. You can still choose a point manually.'
    toast(message, 7000)
    window.dispatchEvent(new CustomEvent('mappie:location-error', { detail: { code: 0, message } }))
    return
  }
  gpsPurpose = purpose
  following = true
  firstFix = true
  const fresh = fix && Date.now() - fix.time < 15000
  if (watch !== null && fresh) {
    handleFix(fix)
    return
  }
  gpsMessage('Finding location…')
  setGpsState('locating')
  // Restart only the position watch; compass and voice keep running.
  startWatch()
}
// The marker is created once and then moved, so updates never flicker.
function markerElement() {
  const shown = modeChosen || pair.length ? mode : 'mappie'
  return { shown, html: '<span class="veh">' + window.mappieVehicle.svg(shown) + '</span>' }
}
function turnMarker() {
  const el = blueDot?.getElement()
  if (!el) return
  const turns = window.mappieVehicle.turns(blueDot.options.shown)
  const angle = turns ? (travelHeading ?? (Number.isFinite(compassBearing) ? compassBearing : 0)) : 0
  el.style.setProperty('--turn', angle + 'deg')
  three?.gps(shownAt, angle, markerElement().html)
  placeSpeed()
}
// Its own marker, so changing vehicle never wipes it and it never turns with the car.
function placeSpeed() {
  if (!shownAt) return
  speedPin ||= L.marker(shownAt, {
    icon: L.divIcon({ className: 'mapspeedpin', html: window.mappieSpeed.badge(), iconSize: [0, 0] }),
    pane: 'speed',
    keyboard: false,
    interactive: false,
  }).addTo(map)
  speedPin.setLatLng(shownAt)
  three?.speed(shownAt)
}
function refreshMarkerArt() {
  if (!blueDot) return
  const { shown, html } = markerElement()
  blueDot.options.shown = shown
  const el = blueDot.getElement()
  if (el) el.innerHTML = html
  turnMarker()
}
function placeMarker(pt, acc) {
  if (!blueDot) {
    const { shown, html } = markerElement()
    accuracyCircle = L.circle(pt, {
      color: '#0baf83',
      fillColor: '#38cf94',
      weight: 1,
      opacity: 0.5,
      fillOpacity: 0.12,
      radius: acc,
      interactive: false,
    }).addTo(map)
    blueDot = L.marker(pt, {
      icon: L.divIcon({ className: 'mapvehicle', html, iconSize: [48, 48] }),
      zIndexOffset: 2200,
      keyboard: false,
      interactive: false,
      shown,
    }).addTo(map)
    shownAt = pt
    turnMarker()
    return
  }
  accuracyCircle.setRadius(acc)
  cancelAnimationFrame(glide)
  const from = shownAt || pt,
    began = performance.now()
  // Glide between real fixes only; nothing moves without a new one.
  const length = distance(from, pt) > 600 || document.hidden ? 0 : 900
  const step = (now) => {
    const t = length ? Math.min(1, (now - began) / length) : 1
    shownAt = [from[0] + (pt[0] - from[0]) * t, from[1] + (pt[1] - from[1]) * t]
    blueDot?.setLatLng(shownAt)
    accuracyCircle?.setLatLng(shownAt)
    turnMarker()
    if (t < 1) glide = requestAnimationFrame(step)
  }
  step(began)
}
// Keep the position in view without changing zoom or restarting the camera for tiny moves.
function followTo(pt) {
  const size = map.getSize(),
    at = map.latLngToContainerPoint(pt),
    panel = mobile() || $('planner').hidden ? 0 : $('planner').getBoundingClientRect().right,
    lift = mobile() && !$('planner').hidden ? $('planner').offsetHeight : 0
  const dx = at.x - (size.x + panel) / 2,
    dy = at.y - (size.y - lift) / 2
  if (three) three.follow(pt)
  if (Math.hypot(dx, dy) > 70) map.panBy([dx, dy], { animate: true, duration: 0.8 })
}
setInterval(() => {
  if (watch === null || !fix || document.hidden) return
  const age = Date.now() - fix.time
  blueDot?.getElement()?.classList.toggle('stale', age > 20000)
  if (age > 20000 && gpsState !== 'stale') {
    gpsMessage('No new GPS fix for ' + Math.round(age / 1000) + ' s')
    setGpsState('stale')
  }
}, 5000)
document.addEventListener('visibilitychange', () => {
  // Browsers throttle hidden tabs; ask again on return.
  if (!document.hidden && watch !== null && (!fix || Date.now() - fix.time > 15000)) startWatch()
})
function handleFix(newFix) {
  const before = fix
  fix = newFix
  const { pt, acc } = fix
  window.mappieSpeed.feed(fix)
  // Heading comes from real movement, so a stationary marker does not spin.
  if (Number.isFinite(newFix.heading) && newFix.speed > 0.8) travelHeading = newFix.heading
  else if (before && distance(before.pt, pt) > Math.max(6, acc * 0.6))
    travelHeading =
      (Math.atan2(
        (pt[1] - before.pt[1]) * Math.cos((pt[0] * Math.PI) / 180),
        pt[0] - before.pt[0],
      ) *
        180) /
        Math.PI +
      360
  if (travelHeading !== null) travelHeading %= 360
  placeMarker(pt, acc)
  setGpsState('live')
  updateBearing(newFix)
  rideGPS(newFix)
  const fuzzy = acc > 100
  showFix()
  if (fuzzy) {
    if (typeof gpsPurpose === 'number')
      gpsMessage('Waiting for a more accurate fix · ±' + Math.round(acc) + ' m')
    if (firstFix && gpsPurpose === 'show')
      centerAt(pt, Math.max(7, Math.min(15, Math.round(20 - Math.log2(acc / 10)))))
    if (nav) {
      nav.preview = true
      renderGuide()
    }
    return
  }
  if (firstFix) {
    firstFix = false
    if (typeof gpsPurpose === 'number') {
      endpoint({ name: lastPlace || 'My location', pt }, gpsPurpose)
      gpsPurpose = 'show'
      return
    }
    if (!nav) {
      centerAt(pt, 16)
      if (browsing && gpsPurpose !== 'places') {
        gpsPurpose = 'show'
        renderBrowse()
      } else if (gpsPurpose === 'places' || (!group && !hands && !listeningAlert && !broadcast))
        offerOrigin()
      return
    }
  }
  if (!nav && following) followTo(pt)
  if (!nav || locked || nav.prompt) return
  const r = current(),
    pos = nearest(r, pt)
  if (!nav.started && pos.dist > Math.max(80, 2 * acc)) {
    nav.prompt = true
    nav.preview = true
    renderGuide()
    modal(
      'Start from here?',
      '<p>You are ' +
        km(pos.dist / 1000) +
        ' from the planned route. Use your GPS location as the starting point or keep reviewing the trip.</p><button class="primary wide" id="here">' +
        icon('LocateFixed', 17) +
        'Route from my location</button><button class="secondary wide" id="keep">Keep preview</button>',
    )
    bind('keep', closeModal)
    bind('here', async () => {
      closeModal()
      if (!fix || !nav) return
      const ok = await plan([{ name: 'My location', pt: fix.pt }, ends[1]], mode, true)
      if (nav && ok) {
        nav.prompt = false
        nav.started = true
        nav.preview = false
        nav.follow = true
        if (fix) centerAt(fix.pt, 16)
        renderGuide()
      }
    })
    return
  }
  nav.preview = false
  nav.started = true
  if (nav.follow) {
    // Close in once for turn-by-turn, then pan without zoom jumps.
    if ((three ? three.position().z : map.getZoom()) < 15.5) centerAt(pt, 16)
    else followTo(pt)
  }
  if (acc > 55) {
    renderGuide()
    return
  }
  if (pos.dist > Math.max(mode === 'pedestrian' ? 38 : 65, acc * 1.8)) {
    nav.off++
    if (nav.off >= 3 && Date.now() - lastReroute > 30000) {
      rememberDetour(r)
      lastReroute = Date.now()
      nav.off = 0
      toast('Off route. Calculating a new path…')
      plan([{ name: 'My location', pt }, ends[1]], mode, true)
    }
    return
  }
  nav.off = 0
  nav.done = pos.pos
  if (distance(pt, r.path.at(-1)) < 30 && pos.pos > r.len * 0.88) {
    endNavigation()
    arrivalNote()
    toast(ui().arrived)
    speak(sayTurn({ type: 4, text: 'You have arrived.' }))
    return
  }
  let idx = 0
  while (idx < r.steps.length - 1 && r.d[r.steps[idx + 1].at] <= pos.pos + 8) idx++
  if (idx !== nav.index) {
    nav.index = idx
    announce()
  }
  const next = r.steps[idx + 1],
    remain = next && r.d[next.at] - pos.pos
  if (next && remain > 12 && remain < (mode === 'pedestrian' ? 45 : 140) && nav.last !== idx + 1) {
    nav.last = idx + 1
    speak(sayTurn(next, Math.round(remain / 10) * 10))
  }
  renderGuide()
}
bind('locate', () => {
  if (transit() && nav) {
    toast('Select a road mode to start GPS navigation.')
    return
  }
  // Pressing again recentres; it never switches location off (the pill's X does that).
  if (watch !== null && fix) {
    following = true
    if (nav) {
      clearStep()
      nav.prompt = false
      nav.follow = true
    }
    const at = map.latLngToContainerPoint(fix.pt),
      centre = map.getSize().divideBy(2)
    if (map.getZoom() < 14 || at.distanceTo(centre) > 260) centerAt(fix.pt, Math.max(16, map.getZoom()))
    else followTo(fix.pt)
    setGpsState(gpsState)
    if (Date.now() - fix.time > 15000) startWatch()
    return
  }
  if (nav) {
    clearStep()
    nav.prompt = false
    nav.follow = true
    nav.started = false
  }
  locate(nav ? 'nav' : 'show')
})
function speechStop() {
  window.mappieAssistant?.hush()
  stopCloudVoice()
  window.speechSynthesis?.cancel()
}
function deviceSpeak(text, language = lang) {
  if (!voice || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = language
  u.voice =
    window.speechSynthesis
      .getVoices?.()
      .find((v) => v.lang.toLowerCase().startsWith(language.slice(0, 2))) || null
  window.speechSynthesis.speak(u)
}
function announce() {
  if (nav) speak(sayTurn(current().steps[nav.index]))
}
function directions() {
  const r = current()
  if (!r) return
  modal(
    words(lang)[32],
    (transit()
      ? '<p>Road preview only. Do not use these steps as train or bus directions.</p>'
      : '') +
      '<div class="spread"><button id="langSteps" class="languagePill">' +
      icon('Languages', 17) +
      esc(cues[lang][0]) +
      '</button><button id="tripOverview" class="languagePill">Route summary</button></div><p>' +
      esc(ends[0].name) +
      ' to ' +
      esc(ends[1].name) +
      '</p><h3>' +
      km(r.km) +
      ' · ' +
      time(r.mins) +
      '</h3><div class="rule"></div>' +
      '<button class="secondary wide" id="export">Download GPX track</button>' +
      stepList(r, -1),
  )
  bind('export', async () => {
    const btn = $('export')
    try {
      btn.disabled = true
      const response = await fetch('export.gpx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: ends[0].name + ' to ' + ends[1].name, points: r.path }),
      })
      if (!response.ok) throw Error()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await response.blob())
      a.download = 'Mappie-route.gpx'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    } catch {
      btn.textContent = 'Export unavailable · Retry'
    } finally {
      btn.disabled = false
    }
  })
  bind('langSteps', () => languagePanel(directions))
  bind('tripOverview', conditions)
  $('modalContent')
    .querySelectorAll('[data-step]')
    .forEach(
      (b) =>
        (b.onclick = () => {
          closeModal()
          if (!nav) beginGuide(true)
          jump(+b.dataset.step)
        }),
    )
}
function stepList(r, index) {
  return r.steps
    .map(
      (s, i) =>
        '<button class="item moveStep ' +
        (i === index ? 'active' : '') +
        '" data-step="' +
        i +
        '">' +
        icon(turnSymbol(s)) +
        '<span>' +
        movement(s) +
        '<small>' +
        stepMeta(s) +
        '</small></span></button>',
    )
    .join('')
}
function jump(i) {
  if (!nav) return
  const r = current()
  nav.index = Math.max(0, Math.min(r.steps.length - 1, i))
  nav.follow = false
  nav.prompt = true
  nav.preview = true
  const s = r.steps[nav.index]
  nav.done = r.d[s.at] || 0
  centerAt(r.path[s.at], 16.5)
  highlightStep(r, s)
  renderGuide()
  announce()
}
function renderGuide() {
  if (!nav) return
  const r = current(),
    s = r.steps[nav.index],
    remaining = Math.max(0, r.len - nav.done)
  const scroll = $('guidance').querySelector('.navList')?.scrollTop || 0
  const listed = $('guidance').dataset.step
  const label = nav.preview
    ? transit()
      ? 'Road approximation'
      : 'Route preview'
    : !nav.started
      ? 'Waiting for GPS'
      : nav.off
        ? 'Off route'
        : lang === 'en-IN'
          ? 'Navigating'
          : ui().navigating
  $('guidance').innerHTML =
    '<div class="spread"><div><h2>' +
    esc(label) +
    '</h2><p class="desc">' +
    esc(ui().step) +
    ' ' +
    (nav.index + 1) +
    ' / ' +
    r.steps.length +
    ' · ' +
    km(remaining / 1000) +
    ' left</p></div><button id="audio" class="round" aria-label="Toggle voice">' +
    icon(voice ? 'Volume2' : 'VolumeX') +
    '</button></div><div class="navnow">' +
    icon(turnSymbol(s)) +
    '<div><b>' +
    movement(s, true) +
    '</b><p>' +
    (s.km
      ? 'Continue for ' +
        km(Math.max(0, ((r.d[r.steps[nav.index + 1]?.at] ?? r.len) - nav.done) / 1000))
      : 'Destination') +
    '</p></div></div><div class="navactions"><button class="secondary" id="prev" aria-label="Previous step" ' +
    (!nav.index ? 'disabled' : '') +
    '>' +
    icon('ChevronLeft', 18) +
    '</button><button class="secondary" id="next" aria-label="Next step" ' +
    (nav.index === r.steps.length - 1 ? 'disabled' : '') +
    '>' +
    icon('ChevronRight', 18) +
    '</button><button class="secondary" id="follow">' +
    icon('LocateFixed', 16) +
    'GPS</button><button id="end" class="secondary navend">' +
    (lang === 'en-IN' ? 'End' : esc(ui().stop_nav)) +
    '</button></div><div class="navList">' +
    stepList(r, nav.index) +
    '</div>'
  const list = $('guidance').querySelector('.navList')
  list.scrollTop =
    listed === String(nav.index)
      ? scroll
      : Math.max(0, list.querySelector('.active').offsetTop - list.offsetTop - 42)
  $('guidance').dataset.step = nav.index
  list.querySelectorAll('button').forEach((b) => (b.onclick = () => jump(+b.dataset.step)))
  bind('next', () => jump(nav.index + 1))
  bind('prev', () => jump(nav.index - 1))
  bind('audio', () => {
    voice = !voice
    save('voice', voice)
    if (voice) announce()
    else speechStop()
    renderGuide()
  })
  if (transit()) $('follow').disabled = true
  bind('follow', () => {
    clearStep()
    nav.prompt = false
    nav.follow = true
    nav.started = false
    locate('nav')
  })
  bind('end', endNavigation)
}
function beginGuide(preview = false) {
  if (!current() || locked) return
  if (transit() && !preview) {
    booking(mode)
    return
  }
  if (flags.air) clearAir()
  pinned = current()
  nav = { index: 0, off: 0, done: 0, preview, follow: !preview, prompt: preview, started: false }
  $('plan').hidden = true
  $('guidance').hidden = false
  renderGuide()
  collapse()
  drawRoute()
  if (!preview) {
    locate('nav')
    announce()
    if (current().plan?.closures.length)
      toast('Reported disruption on this path. Review Reports before setting out.')
  }
}
function endNavigation() {
  if (locked) {
    pending++
    locked = false
  }
  nav = null
  clearStep()
  stopGPS()
  stopHands()
  speechStop()
  $('guidance').hidden = true
  $('plan').hidden = false
  collapse()
  renderChoices()
  climate()
  fitRoute()
  drawRoute()
}
bind('steps', directions)
bind('start', () => beginGuide())
window.addEventListener('pagehide', () => {
  stopGPS()
  speechStop()
  finishListening()
})
function exit3D() {
  if (!three) return
  const { pt, z } = three.position()
  three.destroy()
  three = null
  $('glmap').hidden = true
  $('dimension').classList.remove('active')
  $('dimension').innerHTML = icon('Box', 21) + '<b>3D</b>'
  centerAt(pt, z)
  showSamples()
  trafficLayer.sync()
}
bind('dimension', async () => {
  if (three) {
    exit3D()
    return
  }
  if (loading3D || !current()) return
  loading3D = true
  if (flags.air) clearAir()
  $('dimension').innerHTML = '<div class="spinner"></div>'
  try {
    $('glmap').hidden = false
    const center = map.getCenter()
    three = await globe({
      container: $('glmap'),
      route: current(),
      other: pair[1 - kind],
      kind,
      satellite: flags.sat,
      mobile,
      layout,
      flags,
      toast,
      onFail: () => {
        if (three) exit3D()
      },
      onPoint: mapPoint,
      onTurn: syncMapNeedle,
      onDrag: () => {
        following = false
        if (nav) nav.follow = false
      },
    })
    turnMarker()
    syncMapNeedle()
    showSamples()
    trafficLayer.sync()
    $('dimension').innerHTML = icon('Map', 19) + '<b>2D</b>'
    $('dimension').classList.add('active')
  } catch (e) {
    $('glmap').hidden = true
    $('dimension').innerHTML = icon('Box', 21) + '<b>3D</b>'
    toast('3D needs WebGL 2 and map data. Streets and satellite are still available.', 6500)
  } finally {
    loading3D = false
  }
})

// Trip tools shared by the route planner and the active guidance panel.
const rideLinks = {
  auto: [
    ['Ola Cabs', 'https://www.olacabs.com'],
    ['Uber', 'https://www.uber.com/in/en/'],
    ['Rapido', 'https://rapido.bike'],
  ],
  motor_scooter: [
    ['Rapido Bike', 'https://rapido.bike'],
    ['Ola Bike', 'https://www.olacabs.com/bike'],
    ['Uber Moto', 'https://www.uber.com/in/en/ride/ubermoto/'],
  ],
  train: [
    ['IRCTC', 'https://www.irctc.co.in'],
    ['RailYatri', 'https://www.railyatri.in'],
    ['ConfirmTkt', 'https://www.confirmtkt.com'],
  ],
  bus: [
    ['APSRTC', 'https://www.apsrtconline.in'],
    ['redBus', 'https://www.redbus.in'],
    ['AbhiBus', 'https://www.abhibus.com'],
  ],
}
const transit = () => mode === 'train' || mode === 'bus'
const ui = () => uiData[lang.slice(0, 2)].ui
const linkOut = (url, title) =>
  '<a class="outLink" target="_blank" rel="noopener noreferrer" href="' +
  esc(url) +
  '">' +
  esc(title) +
  icon('ExternalLink', 15) +
  '</a>'
const subtitle = () =>
  '<p class="tripText">' + esc(ends[0].name) + ' to ' + esc(ends[1].name) + '</p>'
const lineSummary = () =>
  current()
    ? '<div class="summaryLine">' +
      icon(modes[mode][1], 19) +
      esc(modes[mode][0]) +
      '<span>' +
      km(current().km) +
      '</span><span>' +
      time(current().mins) +
      '</span></div>'
    : ''
const onMap = () => {
  if (three) exit3D()
  if (flags.air) clearAir()
  collapse()
  if (nav) nav.follow = false
}
function setLanguage(code) {
  if (!cues[code]) return
  speechStop()
  lang = code
  save('language', lang)
  renderModes()
  renderChoices()
  drawRoute()
  if (nav) renderGuide()
  chatEpoch++
  chatBusy = false
  chat = []
  updatePlaceBadge()
  document.documentElement.lang = lang
  grid.redraw()
  renderBrowse()
  window.dispatchEvent(new CustomEvent('mappie:language', { detail: lang }))
}
function languagePanel(back) {
  modal(
    'Directions & voice',
    '<p>Choose a language for navigation, route help and spoken directions. English details stay available for reference.</p><div class="langGrid">' +
      Object.entries(uiData)
        .map(
          ([code, d]) =>
            '<button data-language="' +
            code +
            '-IN" aria-pressed="' +
            lang.startsWith(code) +
            '" class="langCard ' +
            (lang.startsWith(code) ? 'active' : '') +
            '"><b lang="' +
            code +
            '">' +
            d.native +
            '</b><small>' +
            d.name +
            '</small></button>',
        )
        .join('') +
      '</div><label class="spread">Spoken directions<input type="checkbox" id="speechSwitch" ' +
      (voice ? 'checked' : '') +
      '></label><p>Voice availability varies by device.</p>',
  )
  $('speechSwitch').onchange = () => {
    voice = $('speechSwitch').checked
    save('voice', voice)
    if (!voice) speechStop()
  }
  document.querySelectorAll('[data-language]').forEach(
    (b) =>
      (b.onclick = () => {
        setLanguage(b.dataset.language)
        if (typeof back === 'function') back()
        else closeModal()
      }),
  )
}
function booking(chosen) {
  if (!rideLinks[chosen]) chosen = 'auto'
  const isTransit = ['bus', 'train'].includes(chosen)
  const external =
    'https://www.google.com/maps/dir/?api=1&origin=' +
    ends[0].pt.join(',') +
    '&destination=' +
    ends[1].pt.join(',') +
    '&travelmode=transit'
  modal(
    'Book a journey',
    subtitle() +
      '<div class="tabs">' +
      Object.keys(rideLinks)
        .map(
          (k) =>
            '<button class="' +
            (k === chosen ? 'active' : '') +
            '" data-book="' +
            k +
            '">' +
            icon(modes[k][1], 19) +
            modes[k][0] +
            '</button>',
        )
        .join('') +
      '</div>' +
      (isTransit
        ? '<p>Check stops, timetables and fares with a provider. The map uses a road-based estimate for ' +
          modes[chosen][0].toLowerCase() +
          ' travel.</p>' +
          linkOut(external, 'Find public transport for this trip')
        : '<p>Choose a provider and confirm pickup, destination and fare there.</p>') +
      (chosen === 'auto'
        ? '<button id="cabCheck" class="wide secondary">' +
          icon('Banknote', 18) +
          'Check auto fare</button>'
        : '') +
      '<div class="links">' +
      rideLinks[chosen].map(([n, url]) => linkOut(url, n)).join('') +
      '</div>' +
      (chosen === mode
        ? '<button class="wide primary" id="showTrip">' +
          icon('Map', 18) +
          'View ' +
          (isTransit ? 'road approximation' : 'route') +
          '</button>'
        : '') +
      (isTransit
        ? '<button class="wide secondary" id="seeStations">' +
          icon('MapPin', 17) +
          'Find ' +
          (chosen === 'train' ? 'railway stations' : 'bus stands') +
          ' along route</button>'
        : ''),
  )
  document
    .querySelectorAll('[data-book]')
    .forEach((b) => (b.onclick = () => booking(b.dataset.book)))
  if ($('cabCheck')) bind('cabCheck', farePanel)
  if ($('showTrip')) bind('showTrip', closeModal)
  if (isTransit)
    bind('seeStations', () => findNearby(chosen === 'train' ? 'station' : 'bus_station'))
}
function emergency() {
  modal(
    ui().emergency + ' · India',
    '<p>Select a number to open your phone’s dialer. Calls are never placed automatically.</p><div class="numbers">' +
      [
        ['112', 'Emergency response'],
        ['108', 'Ambulance'],
        ['101', 'Fire and rescue'],
        ['100', 'Police'],
        ['1033', 'National highway assistance'],
      ]
        .map(
          ([n, label]) =>
            '<a href="tel:' +
            n +
            '">' +
            icon('PhoneCall', 17) +
            '<b>' +
            n +
            '</b><span>' +
            label +
            '</span></a>',
        )
        .join('') +
      '</div><p>' +
      (fix
        ? 'Location · ' +
          fix.pt.map((n) => n.toFixed(5)).join(', ') +
          ' · ±' +
          Math.round(fix.acc) +
          ' m'
        : 'Use the GPS control to see your coordinates.') +
      '</p><button id="emHospital" class="secondary wide">' +
      icon('Hospital', 18) +
      'Find hospitals</button><button id="emPolice" class="secondary wide">' +
      icon('Shield', 18) +
      'Find police stations</button>',
  )
  bind('emHospital', () => {
    findNearby('hospital', fix ? 'near' : 'start')
  })
  bind('emPolice', () => findNearby('police', fix ? 'near' : 'start'))
}
function movement(s, brief = false) {
  const line = sayTurn(s),
    hazard = warning(lang, s)
  return (
    '<span lang="' +
    lang +
    '">' +
    esc(line) +
    '</span>' +
    (lang !== 'en-IN' && !brief ? '<small lang="en">' + esc(s.text) + '</small>' : '') +
    (hazard ? '<span class="warning">' + icon('TriangleAlert', 14) + esc(hazard) + '</span>' : '')
  )
}
function stepMeta(s) {
  const extra = trafficData?.samples?.find((p) => p.index === s.at)
  return (
    (s.km
      ? km(s.km) + ' · ' + (s.sec < 60 ? Math.round(s.sec) + ' s' : time(Math.round(s.sec / 60)))
      : words(lang)[17]) + (extra ? ' · ' + extra.speed + ' km/h · ' + extra.level : '')
  )
}
let stepSpot
function clearStep() {
  stepSpot?.remove()
  stepSpot = null
}
function highlightStep(r, s) {
  clearStep()
  stepSpot = L.circleMarker(r.path[s.at], {
    radius: 9,
    color: '#fff',
    weight: 3,
    fillColor: '#165ce2',
    fillOpacity: 1,
  }).addTo(map)
  stepSpot
    .bindPopup('<b>' + movement(s) + '</b><p>' + stepMeta(s) + '</p>', { autoPan: false })
    .openPopup()
}
bind('fold', () => {
  hideSearch()
  $('planner').hidden = true
  $('unfold').hidden = false
  document.body.classList.add('folded')
  if (!nav && !flags.air) fitRoute()
})
bind('unfold', () => {
  $('planner').hidden = false
  $('unfold').hidden = true
  document.body.classList.remove('folded')
  if (!nav && !flags.air) fitRoute()
})
bind('language', languagePanel)
bind('bookRide', () => booking(mode))
bind('help', emergency)
bind('openPlaces', () => findNearby())
bind('traffic', toggleFlow)
bind('ask', () => (window.mappieAssistant ? window.mappieAssistant.open() : assistant()))
bind('compass', () => {
  compassPanel()
  enableCompass()
})

// Places • switch multiple categories together without a request per chip.
const poiLayer = L.layerGroup().addTo(map)
let poiKind = 'route',
  poiSelection = new Set(),
  poiData = [],
  poiJob = 0,
  poiStatus = '',
  poiSearch = '',
  poiLimit = 24,
  poiFocus = null
let poiDelay
function updatePlaceBadge() {
  $('placeTitle').textContent = 'Places' + (poiSelection.size ? ' · ' + poiSelection.size : '')
  $('openPlaces').classList.toggle('on', !!poiSelection.size)
}
function clearPoi(reset = false) {
  clearTimeout(poiDelay)
  poiJob++
  poiLayer.clearLayers()
  poiData = []
  poiFocus = null
  poiStatus = ''
  poiLimit = 24
  if (!reset) poiSelection.clear()
  updatePlaceBadge()
}
function placeScope() {
  const origin = poiKind === 'near' && fix ? fix.pt : ends[poiKind === 'end' ? 1 : 0].pt
  return poiScope(current(), poiKind, origin)
}
function selectedPlaces() {
  const types = Array.from(poiSelection)
  const all = poiData.filter((p) => poiSelection.has(p.type))
  if (types.length < 2) return all
  const buckets = types.map((k) => all.filter((p) => p.type === k))
  const sorted = []
  for (let row = 0; row < Math.max(...buckets.map((b) => b.length)); row++)
    for (let b of buckets) if (b[row]) sorted.push(b[row])
  return sorted
}
function placeLabel(p) {
  return (
    esc(catalog[p.type].label) +
    ' · ' +
    km(p.dist / 1000) +
    (poiKind === 'route' ? ' off route' : ' away')
  )
}
function openPlace(item) {
  poiFocus = item
  const p = item,
    t = p.tags,
    cfg = catalog[p.type]
  const tags = [
    'addr:street',
    'addr:city',
    'opening_hours',
    'phone',
    'contact:phone',
    'cuisine',
    'operator',
    'brand',
    'wheelchair',
    'fee',
    'website',
  ]
  const names = {
    'addr:street': 'Street',
    'addr:city': 'City',
    opening_hours: 'Hours',
    'contact:phone': 'Phone',
  }
  const lines = tags
    .filter((k) => t[k])
    .map((k) => '<dt>' + esc(names[k] || k) + '</dt><dd>' + esc(t[k]) + '</dd>')
    .join('')
  const links = (partners[p.type] || []).map(([label, url]) => linkOut(url, label)).join('')
  const url = p.osm
    ? 'https://www.openstreetmap.org/' + p.osm
    : 'https://www.openstreetmap.org/?mlat=' +
      p.pt[0] +
      '&mlon=' +
      p.pt[1] +
      '#map=17/' +
      p.pt.join('/')
  modal(
    p.name,
    '<p class="row">' +
      icon(cfg.icon, 20) +
      placeLabel(p) +
      '</p><div class="row" style="margin:14px 0"><button class="secondary" id="placeLocate">' +
      icon('Map', 17) +
      'On map</button><button class="primary" id="placeRoute" ' +
      (nav ? 'disabled' : '') +
      '>' +
      icon('Navigation', 17) +
      'Directions</button></div>' +
      (nav ? '<p>End navigation before changing the destination.</p>' : '') +
      '<h3>' +
      esc(ui().tags_label) +
      '</h3>' +
      (lines ? '<dl class="tagList">' + lines + '</dl>' : '<p>' + esc(ui().no_details) + '</p>') +
      linkOut(url, 'View OpenStreetMap details') +
      (links
        ? '<h3>' + esc(ui().quick_actions) + '</h3><div class="links">' + links + '</div>'
        : '') +
      '<button class="secondary wide" id="backPlaces">All places</button>',
  )
  bind('placeRoute', () => {
    closeModal()
    endpoint({ name: p.name, pt: p.pt }, 1)
  })
  bind('placeLocate', () => {
    closeModal()
    onMap()
    centerAt(p.pt, 17)
    map.closePopup()
    L.popup()
      .setLatLng(p.pt)
      .setContent(
        '<b>' +
          esc(p.name) +
          '</b><p>' +
          placeLabel(p) +
          '</p><button class="secondary" id="placeMore">View details</button>',
      )
      .openOn(map)
    bind('placeMore', () => openPlace(p))
  })
  bind('backPlaces', () => findNearby())
}
function mapPlaces() {
  poiLayer.clearLayers()
  const visible = selectedPlaces().slice(0, 120)
  const used = []
  for (const p of visible) {
    const v = map.latLngToContainerPoint(p.pt)
    if (used.some((o) => v.distanceTo(o) < 26)) continue
    used.push(v)
    const c = catalog[p.type]
    const marker = L.marker(p.pt, {
      title: p.name,
      icon: L.divIcon({
        className: 'poiMarkWrap',
        iconSize: [31, 31],
        iconAnchor: [15, 32],
        html:
          '<span class="poiMark" style="background:' +
          c.color +
          '">' +
          icon(c.icon, 16) +
          '</span>',
      }),
    })
    marker
      .on('click', () => openPlace(p))
      .bindTooltip(esc(p.name))
      .addTo(poiLayer)
  }
}
map.on('zoomend', () => {
  if (poiSelection.size) mapPlaces()
})
function poiResults() {
  updatePlaceBadge()
  if (!$('poiList')) return
  const items = selectedPlaces()
  $('openAll').textContent = items.length
    ? 'Show ' + Math.min(120, items.length) + ' on map'
    : 'View map'
  $('openAll').disabled = !items.length
  $('poiState').textContent = poiSelection.size ? poiStatus : 'Choose one or more categories.'
  $('poiList').innerHTML =
    items
      .slice(0, poiLimit)
      .map(
        (p, i) =>
          '<button class="item" data-poi-index="' +
          i +
          '">' +
          icon(catalog[p.type].icon, 18) +
          '<span>' +
          esc(p.name) +
          '<small>' +
          placeLabel(p) +
          '</small></span>' +
          icon('ChevronRight', 14) +
          '</button>',
      )
      .join('') +
    (items.length > poiLimit
      ? '<button class="secondary wide" id="morePOI">More results</button>'
      : '')
  $('poiList')
    .querySelectorAll('[data-poi-index]')
    .forEach((b) => (b.onclick = () => openPlace(items[+b.dataset.poiIndex])))
  if ($('morePOI'))
    bind('morePOI', () => {
      poiLimit += 24
      poiResults()
    })
}
function loadPlaces() {
  clearPoi(true)
  const job = poiJob
  if (!poiSelection.size) {
    poiResults()
    return
  }
  const scope = placeScope(),
    types = [...poiSelection]
  poiStatus = 'Checking mapped places…'
  poiResults()
  poiDelay = setTimeout(async () => {
    let tile = [],
      osm = [],
      loaded = false,
      done = false
    function refresh() {
      if (job !== poiJob) return
      poiData = uniquePOIs([...osm, ...tile])
      const count = selectedPlaces().length
      poiStatus = count
        ? count +
          ' matches · ' +
          (scope.partial
            ? 'Sampled route'
            : scope.all
              ? 'Within 800 m of route'
              : 'Within 2.2 km') +
          (done ? '' : ' · Updating…')
        : !done
          ? 'Checking mapped places…'
          : loaded
            ? 'No matches in the available map data.'
            : 'Place services unavailable. Try again later.'
      mapPlaces()
      poiResults()
    }
    await Promise.allSettled([
      tilePlaces(scope).then((res) => {
        tile = res.items
        loaded = !!res.loaded || loaded
        refresh()
      }),
      osmPlaces(scope, types).then((items) => {
        osm = items
        loaded = true
        refresh()
      }),
    ])
    done = true
    refresh()
  }, 270)
}
function categories() {
  const filter = poiSearch.trim().toLowerCase()
  const entries = Object.entries(catalog).filter(([id, c]) =>
    [id.replaceAll('_', ' '), c.label].join(' ').toLowerCase().includes(filter),
  )
  $('categories').innerHTML =
    entries
      .map(
        ([id, c]) =>
          '<button data-place="' +
          id +
          '" aria-pressed="' +
          poiSelection.has(id) +
          '" class="category ' +
          (poiSelection.has(id) ? 'active' : '') +
          '">' +
          icon(c.icon, 16) +
          '<span>' +
          esc(c.label) +
          '</span></button>',
      )
      .join('') || '<p>No categories found.</p>'
  $('categories')
    .querySelectorAll('[data-place]')
    .forEach(
      (el) =>
        (el.onclick = () => {
          const k = el.dataset.place
          if (poiSelection.has(k)) poiSelection.delete(k)
          else poiSelection.add(k)
          el.setAttribute('aria-pressed', String(poiSelection.has(k)))
          el.classList.toggle('active', poiSelection.has(k))
          loadPlaces()
        }),
    )
}
function findNearby(type, scope) {
  if (!current()) return
  hideLayers()
  onMap()
  let reload = false
  if (typeof type === 'string' && catalog[type]) {
    poiSelection = new Set([type])
    poiKind = scope || 'route'
    reload = true
  }
  if (poiKind === 'near' && !fix) {
    poiKind = 'start'
    reload = true
  }
  poiSearch = ''
  modal(
    'Places on your trip',
    '<div class="tabs">' +
      [
        ['route', 'Along route'],
        ['start', 'Start'],
        ['end', 'End'],
        ['near', 'GPS'],
      ]
        .map(
          ([k, v]) =>
            '<button data-scope="' +
            k +
            '" class="' +
            (poiKind === k ? 'active' : '') +
            '">' +
            v +
            '</button>',
        )
        .join('') +
      '</div><div class="poiFind">' +
      icon('Search', 16) +
      '<input type="search" id="placeFilter" placeholder="Search 55 categories" aria-label="Filter categories"></div><div class="spread poiToggle"><button id="allTypes">' +
      esc(ui().show_all) +
      '</button><button id="noTypes">' +
      esc(ui().hide_all) +
      '</button></div><div id="categories"></div><div id="poiState" class="subtle"></div><div class="row"><button class="primary" id="openAll">View map</button><button class="secondary" id="retryPoi" aria-label="Reload places">' +
      icon('RefreshCw', 17) +
      '</button></div><div id="poiList"></div>',
  )
  $('placeFilter').oninput = () => {
    poiSearch = $('placeFilter').value
    categories()
  }
  document.querySelectorAll('[data-scope]').forEach(
    (b) =>
      (b.onclick = () => {
        const k = b.dataset.scope
        if (k === 'near' && !fix) {
          closeModal()
          locate('places')
          return
        }
        poiKind = k
        document
          .querySelectorAll('[data-scope]')
          .forEach((a) => a.classList.toggle('active', a === b))
        loadPlaces()
      }),
  )
  bind('allTypes', () => {
    poiSelection = new Set(Object.keys(catalog))
    categories()
    loadPlaces()
  })
  bind('noTypes', () => {
    clearPoi()
    categories()
    poiResults()
  })
  bind('retryPoi', loadPlaces)
  bind('openAll', () => {
    const pts = selectedPlaces()
      .slice(0, 120)
      .map((p) => p.pt)
    closeModal()
    if (pts.length) fitBounds(L.latLngBounds(pts), 16)
  })
  categories()
  if (reload || (poiSelection.size && !poiData.length)) loadPlaces()
  else poiResults()
}

// Device compass, heading, location name and the option to move the trip origin.
let compassBearing = null,
  compassSource = '',
  bearingTime = 0,
  gpsDirection = null,
  lastPlace = '',
  reverseID = 0,
  lastGeoAt = 0,
  lastGeoPoint = null
const bearingText = (v) =>
  Number.isFinite(v)
    ? (Math.round(v) % 360) +
      '° ' +
      ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(v / 45) % 8]
    : 'Heading unavailable'
function showFix() {
  if (!fix) return
  const prefix = fix.acc > 100 ? 'Approximate' : lastPlace || 'GPS'
  gpsMessage(
    prefix.slice(0, 26) +
      ' · ±' +
      Math.round(fix.acc) +
      ' m' +
      (Number.isFinite(compassBearing) ? ' · ' + bearingText(compassBearing) : ''),
  )
}
function displayBearing() {
  const b = compassBearing || 0
  const dial = document.querySelector('.dial .needle')
  if (dial) {
    dial.style.transform = 'rotate(' + b + 'deg)'
    dial.style.opacity = Number.isFinite(compassBearing) ? 1 : 0.2
  }
  syncMapNeedle()
  if ($('compassRead')) {
    $('compassRead').textContent = bearingText(compassBearing)
    $('compassSource').textContent =
      compassSource || compassReason || 'Enable the compass or move with GPS enabled.'
    $('currentCoords').textContent = fix
      ? [
          lastPlace || 'GPS',
          fix.pt.map((n) => n.toFixed(5)).join(', '),
          '±' + Math.round(fix.acc) + ' m',
          window.mappieSpeed.text(),
        ]
          .filter(Boolean)
          .join(' · ')
      : 'No GPS position yet.'
  }
  turnMarker()
}
let compassEvents = 0,
  compassReason = ''
function orient(event) {
  let value
  if (Number.isFinite(event.webkitCompassHeading)) value = event.webkitCompassHeading
  else if (event.absolute && Number.isFinite(event.alpha)) value = 360 - event.alpha
  else return
  compassEvents++
  const rotation = window.screen?.orientation?.angle ?? window.orientation ?? 0
  compassBearing = (value + rotation + 360) % 360
  compassSource = 'Device compass'
  compassReason = ''
  bearingTime = Date.now()
  displayBearing()
  turnMarker()
}
function stopCompass() {
  window.removeEventListener('deviceorientationabsolute', orient)
  window.removeEventListener('deviceorientation', orient)
  compassBearing = null
  gpsDirection = null
  compassSource = ''
  lastGeoPoint = null
  bearingTime = 0
  displayBearing()
}
function compassStatus(text) {
  compassReason = text
  if ($('compassSource') && !compassSource) $('compassSource').textContent = text
}
async function enableCompass() {
  const C = window.DeviceOrientationEvent
  if (!isSecureContext) return compassStatus('The compass needs a secure page (HTTPS or localhost).')
  if (!C) return compassStatus('This browser has no orientation sensor support.')
  try {
    // iOS asks for permission, and only straight from a tap.
    if (C.requestPermission && (await C.requestPermission()) !== 'granted')
      return compassStatus('Motion access was refused. Allow it in Safari settings, then tap Enable compass.')
  } catch {
    return compassStatus('Tap Enable compass to allow motion access.')
  }
  compassEvents = 0
  window.addEventListener('deviceorientationabsolute', orient)
  window.addEventListener('deviceorientation', orient)
  compassStatus('Waiting for the compass sensor…')
  setTimeout(() => {
    if (!compassEvents && !compassSource)
      compassStatus(
        'No compass sensor was detected, which is normal on laptops. A heading appears from GPS once you move.',
      )
  }, 3500)
}
function mapBearing() {
  return three ? three.bearing() : 0
}
// The map's needle shows which way the map is turned; the dial shows which way you face.
function syncMapNeedle() {
  const needle = $('compass').querySelector('.needle')
  if (needle) needle.style.transform = 'rotate(' + -mapBearing() + 'deg)'
  if ($('mapBearing'))
    $('mapBearing').textContent = three
      ? 'Map bearing ' + Math.round((mapBearing() + 360) % 360) + '°'
      : 'Street map is north-up'
}
function updateBearing(f) {
  gpsDirection = Number.isFinite(f.heading) && f.heading >= 0 ? f.heading : null
  if (gpsDirection !== null && (f.speed > 1.4 || Date.now() - bearingTime > 5000)) {
    compassBearing = gpsDirection
    compassSource = 'GPS course'
  } else if (Date.now() - bearingTime > 10000 && gpsDirection === null) {
    compassBearing = null
    compassSource = ''
  }
  displayBearing()
  if (
    f.acc > 140 ||
    (lastGeoPoint && (Date.now() - lastGeoAt < 40000 || distance(f.pt, lastGeoPoint) < 600))
  )
    return
  const id = ++reverseID
  lastGeoPoint = f.pt
  lastGeoAt = Date.now()
  const q = new URLSearchParams({
    lat: f.pt[0].toFixed(4),
    lon: f.pt[1].toFixed(4),
    limit: 1,
    lang: 'en',
  })
  json('https://photon.komoot.io/reverse?' + q, 6200)
    .then((data) => {
      if (!fix || id !== reverseID) return
      const p = data.features[0]?.properties
      if (!p) return
      lastPlace = [
        ...new Set([p.street || p.name, p.locality || p.district, p.city].filter(Boolean)),
      ]
        .slice(0, 2)
        .join(', ')
      showFix()
      displayBearing()
      renderBrowse()
    })
    .catch(() => {})
}
function originHere() {
  if (!fix || fix.acc > 100) {
    closeModal()
    locate(0)
    return
  }
  closeModal()
  map.closePopup()
  endpoint({ name: lastPlace || 'My location', pt: fix.pt }, 0)
}
function offerOrigin() {
  if (gpsPurpose === 'places') {
    gpsPurpose = 'show'
    poiKind = 'near'
    findNearby()
    loadPlaces()
    return
  }
  if (!fix || nav || distance(fix.pt, ends[0].pt) < 150 || $('modal').open) return
  const el = document.createElement('div')
  el.innerHTML =
    '<b>Use your current location?</b><p>' +
    km(distance(fix.pt, ends[0].pt) / 1000) +
    ' from your planned start.</p><button id="fromGPS" class="primary">Start here</button><button id="keepStart" class="secondary">Keep route</button>'
  L.popup({ autoPan: false }).setLatLng(fix.pt).setContent(el).openOn(map)
  el.querySelector('#fromGPS').onclick = originHere
  el.querySelector('#keepStart').onclick = () => {
    map.closePopup()
    fitRoute()
  }
}
function compassPanel() {
  modal(
    'Compass & location',
    '<div class="dial"><span class="needle"></span><i>N</i><i>E</i><i>S</i><i>W</i></div><div class="compassText"><h2 id="compassRead"></h2><p id="compassSource"></p><p id="currentCoords"></p><p id="mapBearing"></p></div><button class="secondary wide" id="northUp">North up</button><button class="primary wide" id="enableCompass">' +
      icon('Compass') +
      'Enable compass</button><div class="row" style="margin-top:10px"><button id="getFix" class="secondary">' +
      icon('LocateFixed', 17) +
      'Find me</button><button class="secondary" id="originGPS" ' +
      (nav ? 'disabled' : '') +
      '>Use as start</button></div><button class="secondary wide" id="stopSensors">Stop compass and GPS</button>',
  )
  displayBearing()
  bind('northUp', () => {
    three?.north()
    syncMapNeedle()
  })
  bind('enableCompass', enableCompass)
  bind('originGPS', originHere)
  bind('getFix', () => {
    closeModal()
    if (nav) {
      nav.follow = true
      nav.prompt = false
    }
    locate(nav ? 'nav' : 'show')
  })
  bind('stopSensors', () => {
    stopGPS()
    if (nav) {
      nav.preview = true
      nav.prompt = true
      renderGuide()
    }
    closeModal()
  })
}

// Conditions sampled on the selected path, independent of the statewide layer.
let pointsShown = false,
  pointLayer = L.layerGroup().addTo(map),
  sampleID = 0,
  readings = [],
  sampleRoute = null,
  sampleTime = 0
function weatherLabel(n) {
  return n == null
    ? 'Weather unavailable'
    : n === 0
      ? 'Clear'
      : n === 1
        ? 'Mostly clear'
        : n === 2
          ? 'Partly cloudy'
          : n === 3
            ? 'Overcast'
            : n < 50
              ? 'Fog'
              : n < 60
                ? 'Drizzle'
                : n < 70
                  ? 'Rain'
                  : n < 80
                    ? 'Snow'
                    : n < 85
                      ? 'Showers'
                      : n < 90
                        ? 'Snow showers'
                        : 'Thunderstorms'
}
function weatherDetails(w, tempObj) {
  const result = []
  if (Number.isFinite(w?.temperature_2m))
    result.push(Math.round(w.temperature_2m) + '°C · ' + weatherLabel(w.weather_code))
  if (Number.isFinite(w?.wind_speed_10m))
    result.push('Wind ' + Math.round(w.wind_speed_10m) + ' km/h')
  const rain = tempObj?.hourly?.precipitation_probability?.[0]
  if (Number.isFinite(rain)) result.push(rain + '% rain')
  return result.join(' · ') || 'Weather unavailable'
}
function resetConditions() {
  sampleID++
  readings = []
  sampleRoute = null
  pointLayer.clearLayers()
  sampleTime = 0
}
function sampleHTML(d) {
  const v = d.air?.us_aqi
  return (
    '<strong>' +
    esc(d.name) +
    '</strong><p>' +
    esc(weatherDetails(d.wx?.current, d.wx)) +
    '</p><p>' +
    (Number.isFinite(v)
      ? 'US AQI ' + Math.round(v) + ' · ' + band(v)[2]
      : 'Air quality unavailable') +
    '</p><p>PM2.5 ' +
    (d.air?.pm2_5 ?? '—') +
    ' · PM10 ' +
    (d.air?.pm10 ?? '—') +
    ' µg/m³</p>'
  )
}
// Weather and air readings sit above the route lines, in a pane (2D) or as DOM markers (3D).
function readingChips(d, more = 0) {
  const t = d.wx?.current?.temperature_2m,
    code = d.wx?.current?.weather_code,
    v = d.air?.us_aqi
  const sky = code === 0 ? '☀' : code <= 3 ? '⛅' : code <= 48 ? '🌫' : code <= 67 ? '🌧' : code <= 77 ? '❄' : code <= 82 ? '🌦' : '⛈'
  const el = document.createElement('div')
  el.className = 'readingChips'
  el.innerHTML =
    (Number.isFinite(t) ? '<span class="wx"><i aria-hidden="true">' + sky + '</i>' + Math.round(t) + '°</span>' : '') +
    (Number.isFinite(v) ? '<span class="aq" style="--aq:' + band(v)[1] + '">AQI ' + Math.round(v) + '</span>' : '') +
    (more ? '<span class="more">+' + more + '</span>' : '')
  return el
}
function showSamples() {
  pointLayer.clearLayers()
  three?.readings([])
  if (!pointsShown || !current()) return
  if (!map.getPane('readings')) map.createPane('readings').style.zIndex = 620
  const usable = readings.filter(
    (d) => Number.isFinite(d.wx?.current?.temperature_2m) || Number.isFinite(d.air?.us_aqi),
  )
  // Readings that would overlap at this zoom share one marker and one popup.
  const groups = []
  for (const d of usable) {
    const pixel = map.project(d.pt, map.getZoom())
    const near = !three && groups.find((g) => g.pixel.distanceTo(pixel) < 82)
    if (near) near.items.push(d)
    else groups.push({ pixel, items: [d] })
  }
  const details = (items) => '<div class="readingPopup">' + items.map(sampleHTML).join('<hr>') + '</div>'
  if (three) {
    three.readings(groups.map((g) => ({ pt: g.items[0].pt, el: readingChips(g.items[0]), html: details(g.items) })))
    return
  }
  for (const { items } of groups) {
    L.marker(items[0].pt, {
      pane: 'readings',
      title: items[0].name,
      icon: L.divIcon({ className: 'reading', html: readingChips(items[0], items.length - 1).outerHTML, iconSize: [0, 0] }),
    })
      .bindPopup(details(items), { maxHeight: 260 })
      .addTo(pointLayer)
  }
}
map.on('zoomend', showSamples)
async function sampleTrip(fresh = false) {
  const r = current()
  if (!r) return
  if (!fresh && sampleRoute === r && Date.now() - sampleTime < 600000 && readings.length) {
    showSamples()
    return
  }
  const id = ++sampleID
  const points = Array.from({ length: 7 }, (_, i) => at(r, i / 6))
  const lists =
    'latitude=' +
    points.map((p) => p[0].toFixed(4)).join(',') +
    '&longitude=' +
    points.map((p) => p[1].toFixed(4)).join(',')
  const [a, b] = await Promise.allSettled([
    json(airURL(points, 'current=us_aqi,pm2_5,pm10')),
    json(
      'https://api.open-meteo.com/v1/forecast?' +
        lists +
        '&current=temperature_2m,weather_code,wind_speed_10m&hourly=precipitation_probability&forecast_hours=1',
    ),
  ])
  if (id !== sampleID || r !== current()) return
  if (!a.value && !b.value) {
    if (pointsShown) toast('No live readings available. Try again later.')
    pointsShown = false
    pointLayer.clearLayers()
    return
  }
  sampleRoute = r
  sampleTime = Date.now()
  readings = points.map((pt, i) => ({
    pt,
    name: i === 0 ? 'Start' : i === 6 ? 'Destination' : km((r.km * i) / 6) + ' along route',
    air: a.value?.[i]?.current,
    wx: b.value?.[i],
  }))
  showSamples()
}
async function toggleSamples() {
  if (pointsShown) {
    pointsShown = false
    showSamples()
    return
  }
  onMap()
  fitRoute()
  pointsShown = true
  toast('Loading weather and air readings…', 2000)
  await sampleTrip()
}
function conditions() {
  hideLayers()
  const r = current()
  if (!r) return
  const a = r.air,
    v = val(a?.us_aqi[0], null)
  modal(
    'Route summary',
    subtitle() +
      lineSummary() +
      (transit() ? '<p>Approximate road distance and time.</p>' : '') +
      '<div class="summaryBlock"><b>' +
      icon('CloudSun', 18) +
      'Weather at the start' +
      (temp?.snapshot ? ' · saved' : '') +
      '</b><p>' +
      esc(weatherDetails(temp?.current, temp)) +
      '</p><b>' +
      icon('Wind', 18) +
      'Route air quality' +
      (a?.snapshot ? ' · saved' : '') +
      '</b><p>' +
      (v === null
        ? 'Unavailable'
        : 'US AQI ' + v + ' · ' + band(v)[2] + ' · PM2.5 ' + a.pm2_5[0].toFixed(1) + ' µg/m³') +
      '</p><b>' +
      icon('TrafficCone', 18) +
      'Traffic</b><p>' +
      esc(trafficSummary()) +
      '</p></div><button id="when" class="wide primary">' +
      icon('CalendarClock', 18) +
      'Compare departure times</button><button id="points" class="wide secondary">' +
      icon('MapPinned', 18) +
      (pointsShown ? 'Hide weather markers' : 'Weather and air quality on map') +
      '</button><div class="row" style="margin-top:12px"><button id="flowDetails" class="secondary">Traffic</button><button id="updateNow" class="secondary">' +
      icon('RefreshCw', 16) +
      'Refresh</button></div><div id="routeSamples"></div>',
  )
  bind('when', plannerInfo)
  bind('points', () => {
    closeModal()
    toggleSamples()
  })
  bind('flowDetails', trafficPanel)
  bind('updateNow', async () => {
    $('updateNow').disabled = true
    $('updateNow').textContent = 'Updating…'
    await refreshConditions()
    if ($('modal').open && $('updateNow')) conditions()
  })
  const holder = $('routeSamples')
  sampleTrip().then(() => {
    if (holder && holder === $('routeSamples') && readings.length)
      holder.innerHTML =
        '<h3>Along the route</h3>' +
        readings.map((d) => '<div class="sampleCard">' + sampleHTML(d) + '</div>').join('')
  })
}
async function refreshConditions() {
  const routes = options
  if (!routes.length) return
  const [w, a] = await Promise.allSettled([
    json(weatherURL(ends[0].pt)),
    forecast(routes),
    pointsShown || $('routeSamples') ? sampleTrip(true) : null,
  ])
  if (routes !== options) return
  if (w.value) temp = w.value
  if (a.value) routes.forEach((r, i) => (r.air = a.value[i]))
  climate()
  loadForecast(routes)
  if (!nav) {
    const old = current()
    pair = rankPaths()
    renderChoices()
    if (current() !== old) {
      routeChanged()
      drawRoute()
    }
  }
}
function routeChanged() {
  renderPaths()
  paintReports()
  if (map.getZoom() && flags.air) clearAir()
  if (sampleRoute !== current()) resetConditions()
  if (pointsShown) sampleTrip()
  if (poiSelection.size) loadPlaces()
  refreshTrafficIfNeeded()
  chatEpoch++
  chatBusy = false
  chat = []
}
// Service availability contains only booleans. Assistant and speech consent
// are independent, optional and scoped to this tab.
let connected = { traffic: false, ai: false, speech: false },
  useAI = false,
  enhancedVoice = false
let trafficData = null,
  trafficID = 0,
  flowEnabled = false,
  flowError = ''
const sampleGroup = L.layerGroup().addTo(map)
// Flow tiles, incidents and the traffic card live in app/traffic.js.
const trafficLayer = window.mappieTraffic({
  L,
  map,
  three: () => three,
  esc,
  km: (v) => km(v),
  hour: (d) => hour(d),
  details: () => trafficPanel(),
  off: () => disableFlow(),
  route: () => (trafficData && trafficData.route === current() ? trafficData.samples : []),
})
const canFlow = () => connected.traffic === true
const canAsk = () => connected.ai === true
async function checkAvailability() {
  try {
    const data = await json('/services', 4500)
    connected = {
      traffic: data.traffic === true,
      ai: data.ai === true,
      speech: data.speech === true,
    }
  } catch {}
}
checkAvailability()
function chatOptions() {
  modal(
    'Route answers',
    '<p>Quick questions use the route already on your phone.</p><label class="spread">Online answers<input type="checkbox" id="sendAI" ' +
      (useAI ? 'checked' : '') +
      '></label><p>For other questions, share your message, trip names, steps and conditions with the online assistant. Answers can be inaccurate. This choice lasts until you reload.</p><button class="wide primary" id="saveAnswer">Done</button>',
  )
  bind('saveAnswer', () => {
    useAI = canAsk() && $('sendAI').checked
    assistant()
  })
}
function enableFlow() {
  if (flowEnabled) return
  flowEnabled = true
  flowError = ''
  $('traffic').classList.add('active')
  $('traffic').setAttribute('aria-pressed', 'true')
  trafficLayer.start()
  credit()
  if (current()) renderPaths()
  checkTraffic()
}
function disableFlow() {
  pathTraffic.clear()
  trafficID++
  flowEnabled = false
  trafficLayer.stop()
  sampleGroup.clearLayers()
  trafficData = null
  flowError = ''
  $('traffic').classList.remove('active')
  $('traffic').setAttribute('aria-pressed', 'false')
  if (current()) renderPaths()
  credit()
}
// The one-press switch on the map.
async function toggleFlow() {
  if (flowEnabled) return disableFlow()
  if (!canFlow()) await checkAvailability()
  if (!canFlow()) return trafficPanel()
  enableFlow()
}
function trafficSummary() {
  if (!flowEnabled) return flowError || 'Live traffic is off.'
  const incidents = trafficLayer.incidents(),
    samples = trafficData?.samples || [],
    middle = samples[Math.floor(samples.length / 2)]
  return (
    (middle
      ? middle.level + ' · ' + middle.speed + ' km/h, free flow ' + middle.free + ' km/h'
      : trafficData
        ? 'No flow data on this route'
        : 'Traffic layer is on') +
    ' · ' +
    (incidents ? incidents.length + ' incidents nearby' : 'Incident feed unavailable')
  )
}
function trafficTarget(type, params) {
  const query = type === 'speed' ? { point: params.point } : { bbox: params.bbox }
  return '/traffic/' + type + '?' + new URLSearchParams(query)
}
function refreshTrafficIfNeeded() {
  if (trafficData?.route !== current()) {
    trafficData = null
    sampleGroup.clearLayers()
    trafficLayer.redraw()
    if (flowEnabled) checkTraffic()
  }
}
// Speeds at a few points of the chosen route, for the route cards and the traffic card.
async function checkTraffic() {
  if (!canFlow() || !flowEnabled || browsing || !current()) return
  const job = ++trafficID,
    r = current()
  compareSpeeds(options, job)
  const indices = [
    ...new Set(
      [0.15, 0.5, 0.85].map((f) => r.steps.filter((s) => r.d[s.at] <= r.len * f).at(-1)?.at ?? 0),
    ),
  ]
  const result = await Promise.allSettled(
    indices.map(async (index) => {
      const pt = r.path[index],
        request = trafficTarget('speed', { point: pt.join(','), unit: 'KMPH' })
      const { flowSegmentData: v } = await json(request)
      if (!Number.isFinite(v?.currentSpeed) || !(v.freeFlowSpeed > 0)) throw Error('Missing flow')
      const ratio = v.currentSpeed / v.freeFlowSpeed
      const [color, level] = v.roadClosure
        ? ['#c1272d', 'Closed']
        : ratio >= 0.75
          ? ['#2eab30', 'Free flow']
          : ratio >= 0.35
            ? ['#c98807', 'Slow']
            : ratio >= 0.15
              ? ['#f18237', 'Heavy']
              : ['#e70704', 'Very slow']
      return {
        pt,
        index,
        name: r.steps.find((s) => s.at === index)?.name || km(r.d[index] / 1000) + ' from start',
        speed: v.currentSpeed,
        free: v.freeFlowSpeed,
        color,
        level,
      }
    }),
  )
  if (job !== trafficID || current() !== r || !flowEnabled) return
  const samples = result.filter((x) => x.status === 'fulfilled').map((x) => x.value)
  trafficData = { route: r, samples, when: Date.now() }
  pathTraffic.set(r, samples)
  renderPaths()
  sampleGroup.clearLayers()
  for (const sample of samples)
    L.circleMarker(sample.pt, {
      color: 'white',
      weight: 2,
      fillOpacity: 1,
      fillColor: sample.color,
      radius: 7,
    })
      .bindPopup(
        '<b>' +
          esc(sample.level) +
          '</b><p>' +
          esc(sample.name) +
          ' · ' +
          sample.speed +
          ' km/h<br>Free flow ' +
          sample.free +
          ' km/h</p>',
      )
      .addTo(sampleGroup)
  trafficLayer.redraw()
  if ($('modal').open && $('flowToggle')) trafficPanel()
}
function trafficPanel() {
  hideLayers()
  const data = flowEnabled && trafficData?.route === current() ? trafficData : null,
    incidents = flowEnabled ? trafficLayer.incidents() : null,
    middle = map.getCenter(),
    externalURL =
      'https://www.google.com/maps/@?api=1&map_action=map&center=' +
      (!browsing && current() ? at(current(), 0.5) : [middle.lat, middle.lng]).join(',') +
      '&zoom=13&layer=traffic'
  modal(
    ui().traffic_live,
    (!browsing && current() ? subtitle() : '') +
      '<div class="summaryBlock"><b>' +
      icon('TrafficCone', 18) +
      'Road conditions</b><p>' +
      esc(canFlow() ? trafficSummary() : 'Live traffic is unavailable here.') +
      '</p></div><p>' +
      (canFlow()
        ? 'Traffic colours cover the visible map. With a route planned, a few points along it are sampled too. Refreshes every two minutes while the map is open.'
        : 'You can still compare estimated travel times or check traffic in Google Maps.') +
      '</p>' +
      (canFlow()
        ? '<button class="wide primary" id="flowToggle">' +
          (flowEnabled ? 'Turn off traffic' : 'Show live traffic') +
          '</button>'
        : '<button class="wide secondary" id="retryFlow">Check again</button>') +
      linkOut(externalURL, 'Open traffic in Google Maps') +
      (data
        ? '<p class="subtle">Sampled at ' +
          hour(data.when) +
          '. Route times exclude live delay.</p><h3>Road speeds</h3>' +
          (data.samples
            .map(
              (p, i) =>
                '<button data-speed="' +
                i +
                '" class="item"><i class="dot" style="--color:' +
                p.color +
                '"></i><span>' +
                esc(p.name) +
                '<small>' +
                p.level +
                ' · ' +
                p.speed +
                ' km/h · free flow ' +
                p.free +
                ' km/h</small></span></button>',
            )
            .join('') || '<p>No live speed is available on this route.</p>')
        : '') +
      (flowEnabled
        ? '<h3>Nearby incidents</h3>' +
          ((incidents || [])
            .slice(0, 100)
            .map(
              (p, i) =>
                '<button class="item" data-incident="' +
                i +
                '">' +
                icon('TriangleAlert', 17) +
                '<span>' +
                esc(p.kind[0]) +
                '<small>' +
                esc([p.text, p.where].filter(Boolean).join(' · ')) +
                (p.delay != null ? ' · ' + p.delay + ' min delay' : '') +
                '</small></span></button>',
            )
            .join('') ||
            '<p>' +
              (incidents ? 'No incidents reported in this area.' : 'Incident feed unavailable.') +
              '</p>') +
          '<button class="secondary wide" id="flowRefresh">Refresh traffic</button>'
        : ''),
  )
  if ($('retryFlow'))
    bind('retryFlow', async () => {
      const b = $('retryFlow')
      b.disabled = true
      b.textContent = 'Checking…'
      await checkAvailability()
      if ($('modal').open && b === $('retryFlow')) trafficPanel()
    })
  if ($('flowToggle'))
    bind('flowToggle', () => {
      closeModal()
      if (flowEnabled) return disableFlow()
      onMap()
      if (!browsing) fitRoute()
      enableFlow()
    })

  if ($('flowRefresh'))
    bind('flowRefresh', () => {
      closeModal()
      trafficLayer.refresh()
      checkTraffic()
    })
  document.querySelectorAll('[data-speed],[data-incident]').forEach(
    (el) =>
      (el.onclick = () => {
        const p =
          el.dataset.speed != null
            ? data.samples[+el.dataset.speed]
            : incidents[+el.dataset.incident]
        closeModal()
        onMap()
        centerAt(p.pt, 16)
      }),
  )
}
setInterval(() => {
  if (!document.hidden && flowEnabled) checkTraffic()
}, 120000)
$('traffic').setAttribute('aria-pressed', 'false')
setInterval(() => {
  if (!document.hidden && current()) refreshConditions()
}, 600000)

// Route assistant. Every trip has a local answer path for common questions.
let chat = [],
  listening = null,
  chatBusy = false,
  chatEpoch = 0
function greeting() {
  const r = current()
  return ui()
    .greeting.replaceAll('{src}', () => ends[0].name)
    .replaceAll('{dst}', () => ends[1].name)
    .replaceAll('{dist}', r.km.toFixed(1))
    .replaceAll('{mins}', r.mins)
}
function quickAnswer(q, action = '') {
  const recognized = action || speechIntent(q)
  if (['fuel', 'hospital', 'fare'].includes(recognized)) return voiceReply(recognized, q)
  if (!action) action = recognized

  const w = words(lang),
    r = current(),
    a = r.air,
    local = lang !== 'en-IN'
  const timed = () =>
    w[25] +
    ' · ' +
    km(r.km) +
    '\n' +
    w[26] +
    ' · ' +
    r.mins +
    ' ' +
    ui().minutes +
    (transit() ? ' (road estimate)' : '')
  if (
    action === 'next' ||
    /\b(next|directions?|instructions?|turn|steps?)\b|మలుపు|ముందు|मोड़|आगे|दिशा|திருப்பம்|ಮುಂದೆ|അടുത്ത|পরে|वळण/i.test(
      q,
    )
  ) {
    const num = q.match(/step\s*(\d+)/i),
      i = Math.max(
        0,
        Math.min(r.steps.length - 1, num ? Number(num[1]) - 1 : nav ? nav.index + 1 : 0),
      ),
      s = r.steps[i]
    return {
      text:
        ui().step +
        ' ' +
        (i + 1) +
        ' · ' +
        sayTurn(s) +
        (s.km ? ' · ' + km(s.km) : '') +
        (warning(lang, s) ? '\n' + warning(lang, s) : ''),
      link: 'directions',
    }
  }
  if (
    action === 'air' ||
    /\b(aqi|pm2|air|pollution|weather|rain(y|ing)?|temperature)\b|వాతావరణ|గాలి|मौसम|हवा|காற்று|வானிலை|ಗಾಳಿ|ಹವಾಮಾನ|কালবৈশাখী|আবহাওয়া|हवामान|കാലാവസ്ഥ/i.test(
      q,
    )
  ) {
    const v = val(a?.us_aqi[0], null)
    const weather = local
      ? temp?.current
        ? Math.round(temp.current.temperature_2m) + '°C'
        : w[31]
      : weatherDetails(temp?.current, temp)
    return {
      text:
        w[27] +
        ' · ' +
        weather +
        (temp?.snapshot ? ' (saved)' : '') +
        '\n' +
        ui().aqi_label +
        ' · ' +
        (v === null ? w[31] : v + ' US AQI · PM2.5 ' + a.pm2_5[0].toFixed(1) + ' µg/m³') +
        (a?.snapshot ? ' (saved)' : ''),
      link: 'conditions',
    }
  }
  if (
    action === 'traffic' ||
    /traffic|incident|congest|jam|ట్రాఫిక్|ट्रैफिक|वाहतूक|போக்குவரத்து|ಸಂಚಾರ|গাড়ি|ഗതാഗത/i.test(q)
  )
    return { text: trafficData ? trafficSummary() : w[30], link: 'traffic' }
  if (/emergency|help me|ambulance|urgent|अत्यावश्यक|అత్యవసర/i.test(q))
    return { text: ui().emergency + ' · India 112', link: 'sos' }
  if (/\b(cab|uber|ola|rapido|book|ticket|bus fare|train fare)\b/i.test(q))
    return { text: 'Choose a service to confirm fares and availability.', link: 'book' }
  if (/fuel|petrol|diesel|gas station/i.test(q))
    return { text: catalog.fuel.label + ' · ' + w[29], link: 'fuel' }
  const k = Object.keys(catalog).find(
    (k) =>
      q.toLowerCase().includes(k.replaceAll('_', ' ')) ||
      q.toLowerCase().includes(catalog[k].label.toLowerCase()),
  )
  if (k) return { text: catalog[k].label + ' · ' + w[29], link: k }
  if (/\b(eco|green|clean|fastest|compare)\b/i.test(q)) {
    const [normal, eco] = pair
    return {
      text:
        'Normal · ' +
        km(normal.km) +
        ' · ' +
        time(normal.mins) +
        '\nEco · ' +
        km(eco.km) +
        ' · ' +
        time(eco.mins) +
        (normal === eco
          ? '\nBoth modes selected the same route.'
          : Number.isFinite(eco.major)
            ? '\nNear major roads · ' + km(normal.major) + ' vs ' + km(eco.major)
            : ''),
      link: 'compare',
    }
  }
  if (
    action === 'trip' ||
    /\b(time|arriv\w*|when|far|route|distance|how long|duration|trip|summary)\b|ఎంత|సమయం|दूरी|समय|वेळ|நேரம்|ದೂರ|সময়|ദൂരം/i.test(
      q,
    )
  )
    return { text: timed(), link: 'directions' }
  return {
    text: local
      ? [w[25], w[26], w[28], w[27], ui().traffic_live].join(' · ')
      : 'I can check this trip’s distance, time, directions, nearby places, traffic and air quality. Try “What’s my next turn?” or “Where can I find fuel?”',
  }
}
async function askOnline(q) {
  const r = current()
  const context = {
    from: ends[0].name,
    to: ends[1].name,
    mode: modes[mode][0],
    approximation: transit(),
    km: r.km,
    minutes: r.mins,
    route: !pair.includes(r) ? 'Selected alternative' : kind ? 'Eco' : 'Normal',
    traffic: trafficSummary(),
    conditions: quickAnswer('', 'air').text,
    currentStep: (nav?.index ?? 0) + 1,
    steps: r.steps.slice(0, 75).map((s) => [s.text, km(s.km)]),
  }
  const res = await json('/ask_assistant', 22000, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: uiData[lang.slice(0, 2)].name, trip: context, question: q }),
  })
  const answer = res.choices?.[0]?.message?.content?.trim()
  if (!answer) throw Error('No answer')
  return answer
}
function finishListening() {
  if (listening) {
    const currentMic = listening
    listening = null
    currentMic.abort()
  }
  if (typeof cancelRec === 'function') cancelRec()
}
function renderMessages() {
  const log = $('chatBox')
  if (!log) return
  const labels = {
    fare: 'Auto fare',
    traffic: ui().traffic_live,
    directions: words(lang)[32],
    conditions: 'Route summary',
    sos: ui().emergency,
    book: 'Bookings',
    compare: 'Compare routes',
  }
  log.innerHTML = chat
    .map(
      ({ text, user, link }) =>
        '<div class="bubble ' +
        (user ? 'user' : '') +
        '">' +
        esc(text) +
        (link
          ? '<button data-chat-link="' +
            esc(link) +
            '">' +
            esc(labels[link] || 'Find ' + catalog[link]?.label) +
            icon('ChevronRight', 15) +
            '</button>'
          : '') +
        '</div>',
    )
    .join('')
  log.querySelectorAll('button').forEach(
    (b) =>
      (b.onclick = () => {
        const k = b.dataset.chatLink
        const fn = {
          fare: farePanel,
          directions,
          traffic: trafficPanel,
          conditions,
          sos: emergency,
          book: () => booking(mode),
          compare: plannerInfo,
        }[k]
        if (fn) fn()
        else if (catalog[k]) findNearby(k, fix ? 'near' : 'route')
      }),
  )
  log.scrollTop = log.scrollHeight
  $('sendChat').disabled = chatBusy
  $('chatStatus').textContent = chatBusy
    ? 'Checking your route…'
    : useAI && canAsk()
      ? 'Online answers · Check important details'
      : 'Answers from this trip'
}
async function ask(q, action = '') {
  if (!q.trim() || chatBusy || !current()) return
  const r = current(),
    epoch = ++chatEpoch
  chatBusy = true
  chat.push({ user: true, text: q })
  $('question').value = ''
  renderMessages()
  let answer = quickAnswer(q, action)
  const intent = speechIntent(q)
  if (!action && intent.startsWith('report:')) answer = await voiceReport(intent.slice(7))
  else if (!action && !intent && useAI && canAsk()) {
    try {
      answer = { text: await askOnline(q), link: answer.link }
    } catch {
      answer.text = 'Online answers are unavailable.\n' + answer.text
    }
  }
  if (epoch !== chatEpoch || r !== current()) return
  chat.push(answer)
  if (chat.length > 50) chat = chat.slice(-48)
  chatBusy = false
  renderMessages()
  if ($('modal').open && $('question')) speak(answer.text)
}
function assistant() {
  if (!current()) return
  const w = words(lang)
  if (!chat.length) chat.push({ text: greeting() })
  modal(
    'Ask Mappie',
    voiceHero() +
      lineSummary() +
      '<div class="spread assistBar"><small id="chatStatus"></small>' +
      (canAsk()
        ? '<button class="round" id="assistSettings" aria-label="Route answer preferences">' +
          icon('Settings2', 18) +
          '</button>'
        : '') +
      '<button class="round" id="silence" aria-label="Stop speech">' +
      icon('VolumeX', 18) +
      '</button></div><div id="chatBox" role="log"></div><div class="quickAsk">' +
      [
        ['trip', w[26]],
        ['next', w[28]],
        ['air', ui().aqi_label],
        ['traffic', ui().traffic_live],
      ]
        .map(([k, label]) => '<button data-query="' + k + '">' + esc(label) + '</button>')
        .join('') +
      '</div><form id="askForm"><button type="button" id="mic" aria-label="Voice input">' +
      icon('Mic', 18) +
      '</button><input maxlength="600" autocomplete="off" id="question" aria-label="Ask about your route" placeholder="' +
      esc(ui().ask_placeholder) +
      '"><button type="submit" id="sendChat" aria-label="Send">' +
      icon('SendHorizontal', 19) +
      '</button></form>',
  )
  bind('speakOptions', voicePanel)
  renderMessages()
  if ($('assistSettings')) bind('assistSettings', chatOptions)
  bind('silence', speechStop)
  bind('mic', micInput)
  $('askForm').onsubmit = (e) => {
    e.preventDefault()
    ask($('question').value.trim())
  }
  document
    .querySelectorAll('[data-query]')
    .forEach((b) => (b.onclick = () => ask(b.textContent, b.dataset.query)))
}
$('modal').addEventListener('close', finishListening)

// Resolve both trip ends together, including disconnected land masses.
function editTrip() {
  hideSearch()
  const formEnds = ends.map((p, i) => ({ ...p, ...(browsing && draft[i]) }))
  let seq = 0,
    timer
  modal(
    'Change your trip',
    '<form id="tripForm">' +
      ['From', 'To']
        .map(
          (n, i) =>
            '<label for="trip' +
            i +
            '">' +
            n +
            '</label><input id="trip' +
            i +
            '" class="entryField" autocomplete="off" required placeholder="Place or latitude, longitude" value="' +
            esc(formEnds[i].name) +
            '"><div id="pickTrip' +
            i +
            '"></div>',
        )
        .join('') +
      '<div class="spread"><button type="button" class="languagePill" id="useGPSHere">' +
      icon('LocateFixed', 16) +
      'My location</button><button type="button" class="languagePill" id="swapTrip">' +
      icon('ArrowUpDown', 16) +
      'Swap</button></div><p id="editMessage" role="status"></p><button type="submit" id="tripSubmit" class="wide primary">' +
      icon('Route', 18) +
      'Find routes</button></form>',
  )
  const feedback = $('editMessage')
  function fill() {
    for (const i of [0, 1]) {
      $('trip' + i).value = formEnds[i]?.name || ''
      $('pickTrip' + i).innerHTML = ''
    }
  }
  const optionsFor = async (q) => {
    const point = localCoords(q)
    if (point) return [point]
    const local = places.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
    if (local.length) return local.slice(0, 4)
    return (await searchOnline(q, map.getCenter())).slice(0, 4)
  }
  for (const i of [0, 1]) {
    const input = $('trip' + i),
      holder = $('pickTrip' + i)
    input.onfocus = () => input.select()
    input.oninput = () => {
      const id = ++seq
      clearTimeout(timer)
      holder.innerHTML = ''
      feedback.textContent = ''
      const query = input.value.trim()
      if (query.length < 2) return
      timer = setTimeout(async () => {
        try {
          const list = await optionsFor(query)
          if (id !== seq || !holder.isConnected) return
          holder.innerHTML = list
            .map(
              (p, j) =>
                '<button type="button" class="item" data-j="' +
                j +
                '">' +
                icon('MapPin', 17) +
                '<span>' +
                esc(p.name) +
                '<small>' +
                esc(p.desc) +
                '</small></span></button>',
            )
            .join('')
          holder.querySelectorAll('button').forEach(
            (b) =>
              (b.onclick = () => {
                formEnds[i] = list[+b.dataset.j]
                input.value = formEnds[i].name
                holder.innerHTML = ''
                feedback.textContent = ''
              }),
          )
        } catch {
          feedback.textContent = 'Place search unavailable. You can also enter coordinates.'
        }
      }, 460)
    }
  }
  bind('swapTrip', () => {
    seq++
    clearTimeout(timer)
    const old = [$('trip0').value, $('trip1').value]
    formEnds.reverse()
    fill()
    $('trip0').value = old[1]
    $('trip1').value = old[0]
  })
  bind('useGPSHere', () => {
    const accept = (pt) => {
      if (feedback !== $('editMessage')) return
      seq++
      formEnds[0] = { name: 'My location', pt }
      $('trip0').value = 'My location'
      $('pickTrip0').innerHTML = ''
      feedback.textContent = ''
    }
    if (fix && Date.now() - fix.time < 15000 && fix.acc < 100) {
      accept(fix.pt)
      return
    }
    if (!navigator.geolocation) {
      feedback.textContent = 'GPS is unavailable on this device.'
      return
    }
    feedback.textContent = 'Finding location…'
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (p.coords.accuracy <= 100) accept([p.coords.latitude, p.coords.longitude])
        else feedback.textContent = 'GPS accuracy is low. Choose your starting point manually.'
      },
      () =>
        (feedback.textContent =
          'Location access unavailable. Choose your starting point manually.'),
      { enableHighAccuracy: true, timeout: 14000 },
    )
  })
  $('tripForm').onsubmit = async (e) => {
    e.preventDefault()
    clearTimeout(timer)
    const job = ++seq,
      button = $('tripSubmit')
    feedback.textContent = 'Checking both locations…'
    button.disabled = true
    try {
      const resolved = []
      for (const i of [0, 1]) {
        if (job !== seq || feedback !== $('editMessage') || !$('modal').open) return
        const q = $('trip' + i).value.trim()
        const location = formEnds[i].name === q ? formEnds[i] : q && (await optionsFor(q))[0]
        if (!location) {
          feedback.textContent = 'Choose a valid ' + (i ? 'destination.' : 'starting point.')
          return
        }
        resolved.push(location)
      }
      if (job !== seq || feedback !== $('editMessage') || !$('modal').open) return
      if (distance(resolved[0].pt, resolved[1].pt) < 25) {
        feedback.textContent = 'These points are too close. Select two different locations.'
        return
      }
      closeModal()
      plan(resolved)
    } catch {
      feedback.textContent =
        'Could not resolve that trip. Check your connection or use coordinates.'
    } finally {
      button.disabled = false
    }
  }
}
bind('editTrip', editTrip)

// Route selection is independent of background ranking. GPS follows the pinned geometry.
const pathTraffic = new Map(),
  reportLayer = L.layerGroup().addTo(map),
  groupLayer = L.layerGroup().addTo(map)
let rider = read('ride', { memory: true }),
  memory = read('memory', []),
  incidentsLocal = read('events', []),
  shared = [],
  departOffset = 0
const allReports = () => [...incidentsLocal, ...shared].filter((r) => r.end > Date.now())
const rankPaths = () =>
  rankJourneys(options, prefs, rider, memory, allReports(), Date.now() + departOffset * 3600000)
function recompute() {
  if (!options.length) return
  const old = current()
  if (!nav) pair = rankPaths()
  else rankPaths()
  renderChoices()
  climate()
  if (old !== current()) {
    drawRoute()
    routeChanged()
  }
}
function pickPath(r) {
  if (locked || nav || !r) return
  pinned = r
  if (pair.includes(r)) kind = pair.indexOf(r)
  renderChoices()
  routeChanged()
  drawRoute()
  climate()
  if (mobile()) collapse()
  if (!flags.air) fitRoute()
  if (!pair.includes(r)) toast('Selected ' + via(r) + ' · ' + time(r.mins), 2300)
}
function miniRoute(r, color) {
  const d = Array.from({ length: 48 }, (_, i) => at(r, i / 47))
  const x = Math.min(...d.map((p) => p[1])),
    y = Math.min(...d.map((p) => p[0]))
  const a = Math.max(0.000001, ...d.map((p) => p[1] - x)),
    b = Math.max(0.000001, ...d.map((p) => p[0] - y))
  const line = d.map(([lat, lon]) => [
    Math.round(((lon - x) / a) * 42 + 6),
    Math.round(31 - ((lat - y) / b) * 24),
  ])
  return (
    '<svg viewBox="0 0 54 38" width="54" height="38" class="miniPath" style="color:' +
    color +
    '"><path d="M1 11L54 28M9 1L20 38M38 0L29 38M0 31L53 8" stroke="#d4dbe8" stroke-width="1.6"/><polyline points="' +
    line.join(' ') +
    '" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.7" fill="none"/>' +
    [line[0], line.at(-1)]
      .map(
        (p) =>
          '<circle cx="' +
          p[0] +
          '" cy="' +
          p[1] +
          '" r="3.3" fill="white" stroke="currentColor" stroke-width="2"/>',
      )
      .join('') +
    '</svg>'
  )
}
const metric = (a, s) => (Number.isFinite(a) ? Math.round(a) + s : '—')
const rideTime = (v) => new Date(v).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function renderPaths() {
  const r = current()
  if (!r) return
  $('pathFlow').innerHTML =
    icon('TrafficCone', 17) +
    (flowEnabled ? 'Live traffic · slowest sampled speeds' : 'Compare live traffic') +
    icon(flowEnabled ? 'Radio' : 'Plus', 16)
  $('pathCount').textContent = options.length
  const ranked = [...new Set([pair[1], pair[0], ...options])]
  $('paths').innerHTML = ranked
    .map((p) => {
      const active = p === r,
        i = options.indexOf(p),
        samples = pathTraffic.get(p),
        d = p.plan
      const sample = samples?.length
        ? samples.reduce((a, b) => (a.speed / a.free < b.speed / b.free ? a : b))
        : null
      const traffic = sample
        ? sample.level + ' · ' + sample.speed + ' km/h'
        : flowEnabled
          ? samples
            ? 'No flow data'
            : 'Checking traffic…'
          : ''
      const label = via(p).replace(/^via /, '')
      const state = d?.closures.length
        ? 'Disruption'
        : p.avoided?.length
          ? 'Remembered'
          : p === pair[1] && p !== pair[0]
            ? 'Eco pick'
            : p === pair[0]
              ? 'Fastest'
              : 'Alternate'
      const color = p === pair[1] ? '#018d71' : p === pair[0] ? '#7563e6' : '#848bad'
      const score = d?.score
      return (
        '<button class="routeLine ' +
        (active ? 'chosen' : '') +
        '" aria-pressed="' +
        active +
        '" data-path="' +
        i +
        '">' +
        miniRoute(p, color) +
        '<span><strong>' +
        esc(label) +
        '</strong><small>' +
        km(p.km) +
        ' · <b style="color:' +
        (sample?.color || (d?.closures.length ? '#b43733' : color)) +
        '">' +
        esc(traffic || state) +
        '</b></small></span><span class="pathTime">' +
        time(p.mins) +
        '<small>' +
        (score != null
          ? icon('Gauge', 14) + ' ' + score + '/100'
          : icon('Clock3', 13) + ' ' + rideTime(Date.now() + departOffset * 36e5 + p.sec * 1000)) +
        '</small></span><i>' +
        (active ? icon('Check', 13) : '') +
        '</i></button>'
      )
    })
    .join('')
  $('paths')
    .querySelectorAll('button')
    .forEach((b) => (b.onclick = () => pickPath(options[+b.dataset.path])))
  const d = r.plan,
    ok = d?.complete
  $('weatherPath').innerHTML =
    '<span class="wxIcon">' +
    icon(ok && d.rain >= 35 ? 'CloudRain' : d?.night ? 'Moon' : 'CloudSun', 28) +
    '</span><span class="wxText"><b>' +
    (ok ? 'Ride comfort · ' + d.score + '/100' : 'Ride forecast') +
    '</b><small>' +
    (ok
      ? 'Rain ' + metric(d.rain, '%') + ' · Feels like ' + metric(d.high, '°')
      : r.weatherPending
        ? 'Checking arrival times…'
        : 'Weather by arrival time') +
    '</small></span>' +
    (!ok
      ? icon('CalendarClock', 20)
      : '<span class="plot">' +
        d.points
          .map((p) => '<i style="height:' + Math.max(6, 5 + p.rain * 0.27) + 'px"></i>')
          .join('') +
        '</span>')
}
async function compareSpeeds(routes, job) {
  await Promise.allSettled(
    routes
      .filter((r) => r !== current())
      .map(async (r) => {
        const info = await Promise.allSettled(
          [0.18, 0.5, 0.82].map(async (f) => {
            const { flowSegmentData: v } = await json(
              trafficTarget('speed', { point: at(r, f).join(','), unit: 'KMPH' }),
            )
            if (!Number.isFinite(v.currentSpeed) || !v.freeFlowSpeed) throw Error()
            const rating = v.currentSpeed / v.freeFlowSpeed
            return {
              speed: v.currentSpeed,
              free: v.freeFlowSpeed,
              level: v.roadClosure
                ? 'Closed'
                : rating >= 0.8
                  ? 'Free flow'
                  : rating >= 0.5
                    ? 'Moderate'
                    : 'Heavy',
              color: rating >= 0.8 ? '#018467' : rating >= 0.5 ? '#b46c00' : '#c94333',
            }
          }),
        )
        if (job === trafficID && flowEnabled) {
          pathTraffic.set(
            r,
            info.flatMap((k) => (k.value ? [k.value] : [])),
          )
          renderPaths()
        }
      }),
  )
}
function prepareRide(routes) {
  pathTraffic.clear()
  departOffset = 0
  routes.forEach((r) => (r.weatherPending = true))
  loadForecast(routes)
  setTimeout(() => {
    if (routes === options) {
      loadLandmarks(routes)
      if (rider.night) nightSurvey(routes)
      pullReports()
    }
  }, 420)
}
let wxRequest = 0
async function loadForecast(routes) {
  const n = ++wxRequest
  const result = await journeyWeather(routes).catch(() => [])
  if (routes !== options || n !== wxRequest) return
  routes.forEach((r, i) => {
    r.weatherPending = false
    r.weatherCells = result[i]
  })
  recompute()
  if ($('modal').open && $('etaSamples')) weatherPanel()
}
async function loadLandmarks(routes) {
  await Promise.allSettled(
    routes.map(async (r) => {
      r.localPois = (await tilePlaces({ ...poiScope(r, 'route'), radius: 220 })).items
      if (routes !== options) return
      landmarks(
        r,
        r.localPois.filter((p) => p.name !== catalog[p.type]?.label),
      )
      if (r === current() && nav) renderGuide()
    }),
  )
}
function weatherPanel(slot = departOffset) {
  const r = current()
  if (!r) return
  if (typeof slot !== 'number') slot = departOffset
  const windows = departures(r, Date.now(), allReports())
  const best = bestDeparture(windows),
    d = windows[slot],
    ok = d.complete
  const hdr = r.weatherPending
    ? 'Getting hourly forecasts…'
    : !best
      ? 'No complete, clear departure window to compare.'
      : best === windows[0]
        ? 'Leaving now looks best.'
        : 'Try leaving at ' + rideTime(best.ms) + '.'
  modal(
    'Ride forecast',
    lineSummary() +
      '<h3>' +
      hdr +
      '</h3><p>Check the weather when you reach each point. Times follow this device. Scores use rain, apparent heat, mapped major roads and reported hazards.</p><div class="windowRow">' +
      windows
        .map(
          (q, i) =>
            '<button class="' +
            (i === slot ? 'marked' : '') +
            '" data-slot="' +
            i +
            '"><small>' +
            (i ? '+' + i + 'h' : 'Now') +
            '</small><b>' +
            (q.score ?? '–') +
            '</b></button>',
        )
        .join('') +
      '</div><div class="scoreBox"><strong>' +
      (ok ? d.score + '/100' : 'Partial data') +
      '</strong><span>Two-wheeler comfort</span></div><p>' +
      (ok
        ? 'Points deducted for rain ' +
          Math.round(d.parts[0]) +
          ', heat ' +
          Math.round(d.parts[1]) +
          ', major roads ' +
          (Number.isFinite(r.major) ? Math.round(d.parts[2]) : 'unavailable') +
          ' and hazards ' +
          d.parts[3] +
          '. '
        : '') +
      d.water +
      ' waterlogging reports on this route. ' +
      (d.closures.length ? 'Disruption reported. ' : '') +
      'Coverage varies. This estimate cannot guarantee road conditions.</p><div id="etaSamples" class="dataRows"><div><b>Arrival</b><b>Rain</b><b>Feels</b><b>AQI</b></div>' +
      d.points
        .map(
          (p, i) =>
            '<button data-point="' +
            i +
            '"><span>' +
            rideTime(p.t) +
            '<small>' +
            (i === 0 ? 'Start' : i === 6 ? 'End' : km(p.f * r.km)) +
            '</small></span><span>' +
            metric(p.rain, '%') +
            '</span><span>' +
            metric(p.heat, '°') +
            '</span><span>' +
            metric(p.aq, '') +
            '</span></button>',
        )
        .join('') +
      '</div><p>Peak values use interpolated hourly model estimates at seven points. A dash means the provider has no reading for that arrival.</p><button class="wide primary" id="setLeave">Compare routes ' +
      (slot ? 'in ' + slot + ' h' : 'now') +
      '</button><button class="wide secondary" id="updateWeather">Refresh forecasts</button>',
  )
  document
    .querySelectorAll('[data-slot]')
    .forEach((b) => (b.onclick = () => weatherPanel(+b.dataset.slot)))
  document.querySelectorAll('[data-point]').forEach(
    (b) =>
      (b.onclick = () => {
        closeModal()
        onMap()
        centerAt(d.points[+b.dataset.point].pt, 16)
      }),
  )
  bind('setLeave', () => {
    departOffset = slot
    closeModal()
    recompute()
    toast(slot ? 'Comparing departures in ' + slot + ' h.' : 'Comparing routes now.')
  })
  bind('updateWeather', () => {
    $('updateWeather').disabled = true
    $('updateWeather').textContent = 'Checking…'
    loadForecast(options)
  })
}
async function nightSurvey(routes) {
  const pts = routes.flatMap((r) => Array.from({ length: 24 }, (_, i) => at(r, i / 23)))
  const box = [
    Math.min(...pts.map((p) => p[0])) - 0.002,
    Math.min(...pts.map((p) => p[1])) - 0.002,
    Math.max(...pts.map((p) => p[0])) + 0.002,
    Math.max(...pts.map((p) => p[1])) + 0.002,
  ]
  if ((box[2] - box[0]) * (box[3] - box[1]) > 0.06) return
  try {
    const query =
      '[out:json][timeout:12][bbox:' +
      box.join(',') +
      '];(way[highway][lit];nwr[shop][opening_hours="24/7"];);out geom 1200;'
    const data = await json(
      'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query),
      14000,
    )
    if (routes !== options) return
    for (const r of routes) {
      const facts = (r.nightData = { lit: 0, open: 0, unlit: 0 })
      for (const item of data.elements) {
        const points = item.geometry || [item],
          k = item.tags.shop
            ? 'open'
            : item.tags.lit === 'yes'
              ? 'lit'
              : item.tags.lit === 'no'
                ? 'unlit'
                : ''
        if (
          k &&
          points.some((p) => p?.lat && nearest(r, [p.lat, p.lon]).dist < (k === 'open' ? 60 : 15))
        )
          facts[k]++
      }
    }
    recompute()
  } catch {}
}
function rideFilters() {
  if (!current()) return
  const optionsList = [
    ['comfort', 'Two-wheeler comfort', 'Penalize rain, heat, traffic corridors and hazards.'],
    ['air', 'Lower AQI', 'Penalize elevated forecast US AQI along the way.'],
    ['heat', 'Avoid high heat', 'Penalize stretches that feel hotter than 32°C.'],
    [
      'night',
      'Night routing',
      'Prefer lighting, busy reports, major roads and 24-hour shops after dark.',
    ],
    ['memory', 'Road memory', 'Keep repeated detours and avoided segments on this device.'],
  ]
  const p = current(),
    n = p.nightData
  modal(
    'Ride filters',
    '<p>Apply these preferences to Eco Maps within your detour limit. Choose a specific path to override them.</p>' +
      optionsList
        .map(
          ([key, name, desc]) =>
            '<label class="spread">' +
            name +
            '<input type="checkbox" id="f_' +
            key +
            '" ' +
            (rider[key] ? 'checked' : '') +
            '></label><p>' +
            desc +
            '</p>',
        )
        .join('') +
      '<p class="fine">' +
      (n
        ? n.lit + ' lit ways · ' + n.unlit + ' unlit ways · ' + n.open + ' mapped 24/7 shops. '
        : 'Lighting and shop coverage may be unavailable. ') +
      'Road type is a proxy for activity. No route is guaranteed safe. Missing forecasts are marked with a dash.</p><button class="primary wide" id="applyRide" ' +
      (nav ? 'disabled' : '') +
      '>Apply to Eco Maps</button><button class="secondary wide" id="rest">Find indoor rest stops</button><button class="secondary wide" id="forgetRoad">Manage road memory</button>',
  )
  bind('applyRide', () => {
    for (let [k] of optionsList) rider[k] = $('f_' + k).checked
    save('ride', rider)
    if (rider.night) nightSurvey(options)
    pinned = null
    kind = 1
    closeModal()
    recompute()
    drawRoute()
    routeChanged()
    fitRoute()
  })
  bind('rest', restStops)
  bind('forgetRoad', memoryPanel)
}
function restStops() {
  poiSelection = new Set(
    ['cafe', 'mall', 'library', 'restaurant', 'hotel'].filter((t) => catalog[t]),
  )
  poiKind = 'route'
  findNearby()
  loadPlaces()
}
function rememberDetour(r) {
  if (!rider.memory || !nav?.started || nav.done < 60 || r.len - nav.done < 130) return
  const pt = at(r, (nav.done + 60) / r.len),
    earlier = read('skips', []).filter((e) => Date.now() - e.time < 30 * 86400000)
  if (
    earlier.some((e) => distance(pt, e.pt) < 45 && Date.now() - e.time > 120000) &&
    !memory.some((e) => distance(pt, e.pt) < 40)
  ) {
    memory.push({ pt, name: via(r), auto: true })
    save('memory', memory)
  } else save('skips', [...earlier, { pt, time: Date.now() }].slice(-40))
}
function memoryPanel() {
  const r = current()
  modal(
    'Road memory',
    '<p>After two separate deviations, Mappie deprioritizes that section on this device. You can also avoid the next part of any listed step. A path may remain if there is no alternative.</p>' +
      memory
        .map(
          (p, i) =>
            '<button class="item" data-forget="' +
            i +
            '">' +
            icon('Trash2') +
            '<span>' +
            esc(p.name) +
            '<small>' +
            (p.auto ? 'Learned from repeated detours' : 'Marked by you') +
            '</small></span></button>',
        )
        .join('') +
      '<button class="secondary wide" id="erase">Clear all memory</button><h3>Choose a section to avoid</h3>' +
      r.steps
        .map((s, i) =>
          s.km > 0.04
            ? '<button class="item" data-avoid="' +
              i +
              '">' +
              icon('RouteOff') +
              esc(s.text) +
              '</button>'
            : '',
        )
        .join(''),
  )
  const update = () => {
    save('memory', memory)
    if (!nav) pinned = null
    recompute()
    memoryPanel()
  }
  bind('erase', () => {
    memory = []
    save('skips', [])
    update()
  })
  document.querySelectorAll('[data-forget]').forEach(
    (b) =>
      (b.onclick = () => {
        memory.splice(+b.dataset.forget, 1)
        update()
      }),
  )
  document.querySelectorAll('[data-avoid]').forEach(
    (b) =>
      (b.onclick = () => {
        const s = r.steps[+b.dataset.avoid]
        memory.push({
          name: s.name || s.text,
          pt: at(r, (r.d[s.at] + Math.min(65, s.km * 500)) / r.len),
        })
        rider.memory = true
        save('ride', rider)
        update()
      }),
  )
}

// Expiring events. Voice reports stay local unless the rider deliberately shares.
const alerts = {
  pothole: 'Pothole',
  water: 'Waterlogging',
  procession: 'Procession',
  festival: 'Festival',
  market: 'Weekly market / santha',
  rally: 'Rally',
  block: 'Road closed',
  lit: 'Well lit',
  busy: 'Busy street',
  dark: 'Poor lighting',
}
const uuid = () => crypto.randomUUID().replaceAll('-', '')
const liveFix = () => fix && Date.now() - fix.time < 20000 && fix.acc <= 65
const sendRide = (action, data = {}) =>
  json('/ride', 8500, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
    keepalive: action === 'leave' || action === 'resolve',
  })
let config = {},
  group = null,
  groupMembers = [],
  listeningAlert = false,
  broadcast = '',
  synced = false,
  sendingGroup = false
function paintReports() {
  reportLayer.clearLayers()
  if (!current()) return
  for (const e of allReports()) {
    if (e.start > Date.now() || map.getZoom() < 10) continue
    const pos = nearest(current(), e.pt)
    if (pos.dist > 3000) continue
    L.circleMarker(e.pt, {
      radius: 9,
      color: 'white',
      weight: 2,
      fillOpacity: 1,
      fillColor: ['lit', 'busy'].includes(e.type) ? '#236ece' : '#dc6442',
    })
      .bindPopup(esc(alerts[e.type]) + ' · until ' + rideTime(e.end))
      .addTo(reportLayer)
  }
}
async function pullReports() {
  const old = JSON.stringify([shared, incidentsLocal])
  try {
    shared = (await sendRide('reports')).items
    synced = true
  } catch {
    synced = false
  }
  shared = shared.filter((e) => e.end > Date.now())
  incidentsLocal = incidentsLocal.filter((e) => e.end > Date.now())
  if (old !== JSON.stringify([shared, incidentsLocal])) recompute()
  paintReports()
}
function keepAlert(data) {
  incidentsLocal.push({ ...data, id: uuid(), mine: true, local: true })
  incidentsLocal = incidentsLocal.filter((e) => e.end > Date.now()).slice(-70)
  save('events', incidentsLocal)
  paintReports()
  recompute()
}
const shownReport = (p, r) => esc(alerts[p.type]) + ' · ' + km(nearest(r, p.pt).dist) + ' from path'
function reportsPanel() {
  const r = current()
  if (!r) return
  const list = allReports().sort((a, b) => nearest(r, a.pt).dist - nearest(r, b.pt).dist)
  modal(
    'Road reports',
    '<p>Mark a hazard, a street condition or an event. Closures and events affect routes only during their active window. Shared reports are unverified.</p><form id="eventForm"><label for="eventKind">What’s happening?</label><select id="eventKind">' +
      Object.entries(alerts)
        .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
        .join('') +
      '</select><label for="eventWhere">Location</label><select id="eventWhere"><option value="gps">My current GPS position</option><option value="center">Map center</option>' +
      r.steps
        .map(
          (s, i) =>
            '<option value="' + i + '">' + (i + 1) + ' · ' + esc(s.name || s.text) + '</option>',
        )
        .join('') +
      '</select><div class="pairField"><label>Starts<select id="delay">' +
      [0, 15, 30, 60, 120, 240, 360, 720]
        .map((v) => '<option value="' + v + '">' + (v ? 'In ' + v + ' min' : 'Now') + '</option>')
        .join('') +
      '</select></label><label>Duration<select id="duration">' +
      [30, 15, 60, 120, 240, 480, 720, 1440]
        .map((v) => '<option value="' + v + '">' + v + ' min</option>')
        .join('') +
      '</select></label></div><label class="spread">Share pin with app members<input type="checkbox" id="sharePin"></label><p id="reportState">' +
      (synced
        ? 'Connected to shared reports.'
        : 'Local reports available. Check the connection for shared reports.') +
      '</p><button type="submit" id="fileReport" class="primary wide">Add report</button></form><button id="talkHazard" class="secondary wide">' +
      icon('Mic', 17) +
      'Hands-free reporting</button><button id="avoidEvent" class="secondary wide">Find a detour</button><h3>Reports · ' +
      list.length +
      '</h3>' +
      list
        .map(
          (e, i) =>
            '<div class="row"><button data-see="' +
            i +
            '" class="item"><span>' +
            shownReport(e, r) +
            '<small>' +
            (e.local ? 'This device' : 'Shared') +
            ' · ' +
            rideTime(e.start) +
            ' – ' +
            rideTime(e.end) +
            '</small></span></button>' +
            (e.mine
              ? '<button class="round" data-del="' +
                i +
                '" aria-label="Remove report">' +
                icon('Trash2') +
                '</button>'
              : '') +
            '</div>',
        )
        .join(''),
  )
  bind('talkHazard', voicePanel)
  $('eventForm').onsubmit = async (ev) => {
    ev.preventDefault()
    let loc = $('eventWhere').value,
      pt
    if (loc === 'gps') {
      if (!liveFix()) {
        $('reportState').textContent = 'Waiting for accurate GPS. Submit again once located.'
        if (!nav) locate('show')
        return
      }
      pt = fix.pt
    } else if (loc === 'center') {
      const c = map.getCenter()
      pt = [c.lat, c.lng]
    } else pt = r.path[r.steps[+loc].at]
    const start = Date.now() + 60000 * Number($('delay').value),
      end = start + 60000 * Number($('duration').value)
    const event = { pt, start, end, type: $('eventKind').value }
    const form = $('eventForm')
    $('fileReport').disabled = true
    if ($('sharePin').checked) {
      try {
        await sendRide('report', event)
        await pullReports()
      } catch {
        if (form === $('eventForm')) {
          $('reportState').textContent = 'Could not share. Clear sharing to save on this device.'
          $('fileReport').disabled = false
        }
        return
      }
    } else keepAlert(event)
    if ($('modal').open && form === $('eventForm')) reportsPanel()
  }
  bind('avoidEvent', async () => {
    const skip = r.plan.hits.filter((e) => !['busy', 'lit'].includes(e.type))
    if (!skip.length) {
      $('reportState').textContent = 'No active reports near the selected path at arrival.'
      return
    }
    const clear = options.find((q) => q.plan.hits.every((e) => ['busy', 'lit'].includes(e.type)))
    closeModal()
    if (clear && !nav) {
      pickPath(clear)
      toast('Selected a path outside the active reports.')
      return
    }
    const start = nav && liveFix() ? { pt: fix.pt, name: 'My location' } : ends[0]
    await plan(
      [start, ends[1]],
      mode,
      !!nav,
      true,
      kind,
      false,
      skip.map((e) => ({ ...e, radius: 75 })),
    )
  })
  document.querySelectorAll('[data-see]').forEach(
    (b) =>
      (b.onclick = () => {
        closeModal()
        onMap()
        centerAt(list[+b.dataset.see].pt, 17)
      }),
  )
  document.querySelectorAll('[data-del]').forEach(
    (b) =>
      (b.onclick = async () => {
        const e = list[+b.dataset.del]
        if (e.local) {
          incidentsLocal = incidentsLocal.filter((p) => p.id !== e.id)
          save('events', incidentsLocal)
        } else
          try {
            await sendRide('remove', { id: e.id })
            await pullReports()
          } catch {
            $('reportState').textContent = 'Could not remove that report.'
            return
          }
        recompute()
        paintReports()
        if ($('modal').open && $('eventForm')) reportsPanel()
      }),
  )
}
function updateRadio() {
  const radio = $('radioStatus'),
    txt = [
      group ? 'Sharing GPS · ' + groupMembers.length : '',
      hands ? 'Mic on' : '',
      listeningAlert ? 'Corridor alerts' : '',
      broadcast ? 'Broadcasting' : '',
    ].filter(Boolean)
  radio.hidden = !txt.length
  radio.textContent = txt.join(' · ') + '  ×'
}
function leaveRadio() {
  if (group) sendRide('leave', group).catch(() => {})
  if (broadcast) sendRide('resolve').catch(() => {})
  group = null
  groupMembers = []
  listeningAlert = false
  broadcast = ''
  groupLayer.clearLayers()
  $('safetyAlert').hidden = true
  updateRadio()
}
function groupUI() {
  if (!$('roster') || !group) return
  const r = current(),
    stats = groupStats(r, groupMembers)
  const stop = r.localPois
    ?.filter(
      (p) =>
        ['cafe', 'fuel', 'restaurant', 'parking', 'mall'].includes(p.type) &&
        p.pos > stats.lead + 100 &&
        p.dist < 180,
    )
    .sort((a, b) => a.pos - b.pos)[0]
  $('roster').innerHTML =
    stats.people
      .map(
        (p, i) =>
          '<button class="item" data-user="' +
          i +
          '">' +
          icon('MapPin') +
          '<span>' +
          esc(p.alias) +
          (p.self ? ' · you' : '') +
          '<small>' +
          (p.lag == null
            ? 'Away from this path'
            : p.lag > 500
              ? 'Falling behind · ' + km(p.lag)
              : p.lag === 0
                ? 'At the front'
                : km(p.lag) + ' back') +
          '</small></span></button>',
      )
      .join('') +
    '<h3>Common stop</h3>' +
    (stop
      ? '<button class="item" id="meet">' +
        icon('MapPinned') +
        esc(stop.name) +
        ' · ' +
        km((stop.pos - stats.lead) / 1000) +
        ' ahead</button>'
      : '<p>No mapped stop ahead yet. Try Places for more options.</p>')
  document.querySelectorAll('[data-user]').forEach(
    (b) =>
      (b.onclick = () => {
        closeModal()
        onMap()
        centerAt(stats.people[+b.dataset.user].pt, 16)
      }),
  )
  if (stop)
    bind('meet', () => {
      closeModal()
      onMap()
      centerAt(stop.pt, 16)
      L.popup().setLatLng(stop.pt).setContent(esc(stop.name)).openOn(map)
    })
}
function groupPanel() {
  if (!current()) {
    toast('Wait for a route to load.')
    return
  }
  modal(
    'Group ride',
    group
      ? '<p>Only share this private code with intended members who already have app access. Live positions expire after 45 seconds. Keep the app open.</p><input aria-label="Group code" class="entryField" id="roomId" readonly value="' +
          group.code +
          '"><button class="secondary wide" id="copyInvite">Copy group code</button><div id="roster"></div><p id="groupState"></p><button class="primary wide" id="leaveGroup">Stop sharing and leave</button>'
      : '<p>Compare everyone’s progress on your selected path. Everyone needs access to this app and the same code. Share current GPS only while the trip is open. The last position expires after 45 seconds.</p><label>Your display name<input id="myName" maxlength="25" class="entryField"></label><label>Group code<input id="roomId" class="entryField" placeholder="Leave empty for a new group"></label><p id="groupState"></p><button id="joinGroup" class="wide primary">Share GPS and start or join</button>',
  )
  if (group) {
    bind('copyInvite', async () => {
      try {
        await navigator.clipboard.writeText(group.code)
        $('groupState').textContent = 'Copied'
      } catch {
        $('roomId').select()
      }
    })
    bind('leaveGroup', () => {
      leaveRadio()
      closeModal()
    })
    groupUI()
  } else
    bind('joinGroup', () => {
      const alias = $('myName').value.trim(),
        code = $('roomId').value.trim().toLowerCase() || uuid()
      if (!alias || !/^[0-9a-f]{32}$/.test(code)) {
        $('groupState').textContent =
          'Enter a display name and a valid code or leave the code blank.'
        return
      }
      group = { alias, code, session: uuid() }
      updateRadio()
      if (!liveFix() && !nav) locate('show')
      if (group) {
        groupPanel()
        syncRiders()
      }
    })
}
function corridor() {
  modal(
    'Ambulance corridor',
    '<p>Opt in to check for a nearby, approaching ambulance. Your current GPS position is shared to check for nearby alerts. Only administrator-verified accounts can broadcast. Use local signals and on-scene instructions. Coverage and location accuracy vary.</p><button id="listenAmb" class="primary wide">' +
      (listeningAlert ? 'Stop alerts' : 'Check with GPS') +
      '</button>' +
      (config.driver
        ? '<h3>Verified driver</h3><p>Set before departure. Use a side only on verified dispatch instructions.</p><select id="lane"><option value="clear">Give way</option><option value="left">Dispatch requests left</option><option value="right">Dispatch requests right</option></select><button class="secondary wide" id="cast">' +
          (broadcast ? 'Stop broadcast' : 'Start verified broadcast') +
          '</button>'
        : '<p>Driver broadcasts are locked for this account.</p>'),
  )
  bind('listenAmb', () => {
    if (listeningAlert) leaveRadio()
    else {
      listeningAlert = true
      updateRadio()
      if (!liveFix() && !nav) locate('show')
      syncRiders()
    }
    closeModal()
  })
  if (config.driver)
    bind('cast', () => {
      if (broadcast) leaveRadio()
      else {
        broadcast = $('lane').value
        updateRadio()
        if (!liveFix() && !nav) locate('show')
        syncRiders()
      }
      closeModal()
    })
}
let lastRadio = 0,
  voiceWarning = ''
async function syncRiders() {
  if (document.hidden || sendingGroup || !(group || broadcast || listeningAlert)) return
  groupMembers = groupMembers.filter((p) => p.time > Date.now() - 45000)
  if (!liveFix()) {
    if ($('groupState'))
      $('groupState').textContent = 'Waiting for a fresh GPS position within 65 m.'
    groupLayer.clearLayers()
    $('safetyAlert').hidden = true
    groupUI()
    return
  }
  sendingGroup = true
  lastRadio = Date.now()
  const pt = fix.pt,
    g = group
  try {
    if (g) {
      const { people } = await sendRide('group', { ...g, pt })
      if (g !== group) {
        sendRide('leave', g).catch(() => {})
        return
      }
      groupMembers = people
      groupLayer.clearLayers()
      for (const p of people)
        if (!p.self)
          L.marker(p.pt, {
            icon: L.divIcon({
              className: 'member',
              html: esc(p.alias.slice(0, 2)),
              iconSize: [34, 34],
            }),
          })
            .bindPopup(esc(p.alias))
            .addTo(groupLayer)
      if ($('groupState')) $('groupState').textContent = 'Last synced ' + rideTime(Date.now())
      groupUI()
      updateRadio()
    }
    if (broadcast) {
      if (!Number.isFinite(fix?.heading) || !(fix?.speed > 1)) {
        $('radioStatus').textContent = 'Broadcast paused · waiting for movement ×'
      } else {
        await sendRide('broadcast', { pt, heading: fix.heading, side: broadcast })
        updateRadio()
      }
    }
    if (listeningAlert) {
      const { side } = await sendRide('listen', { pt })
      if (!listeningAlert) return
      const text = side
        ? 'Ambulance approaching. ' +
          (side === 'clear'
            ? 'Give way when safe.'
            : 'Dispatch requests ' + side + '. Move only if safe.')
        : ''
      $('safetyAlert').hidden = !side
      $('safetyAlert').textContent = text
      if (text && text !== voiceWarning) speak(text)
      voiceWarning = text
    }
  } catch {
    if ($('groupState'))
      $('groupState').textContent = 'Sync unavailable. Check your connection or leave the group.'
    $('safetyAlert').hidden = true
    if (group || broadcast || listeningAlert)
      $('radioStatus').textContent = 'Sync unavailable · stop sharing ×'
  } finally {
    sendingGroup = false
  }
}
function rideGPS(f) {
  if (Date.now() - lastRadio > 4800) syncRiders()
  if (nav && !nav.preview && f.acc <= 40 && distance(f.pt, ends[1].pt) < 55) arrivalNote()
}
setInterval(() => {
  if (!document.hidden) syncRiders()
}, 6000)
setInterval(() => {
  if (!document.hidden && current()) {
    pullReports()
    recompute()
  }
}, 60000)
bind('radioStatus', () => {
  stopHands()
  leaveRadio()
})
bind('safetyAlert', corridor)
map.on('zoomend', () => {
  if (current()) paintReports()
})
sendRide('config')
  .then((v) => (config = v))
  .catch(() => {})

// Mappie's voice screen. Draw two superposed families of moving waveforms.
function aura(compact = false) {
  const id = compact ? 'spark' : 'ocean'
  const waves = Array.from({ length: compact ? 13 : 32 }, (_, i) => {
    const ratio = i / (compact ? 12 : 31)
    const coords = Array.from({ length: 85 }, (_, k) => {
      const t = k / 84,
        x = 360 * t,
        envelope = Math.sin(Math.PI * t)
      const y =
        74 +
        envelope *
          (Math.sin(11 * t - 1.2 + ratio * 3.9) * 42 +
            Math.cos(t * 17 + ratio * 1.4) * 11 +
            (ratio - 0.5) * 21)
      return (k ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
    })
    return (
      '<path d="' + coords.join('') + '" style="animation-delay:-' + (ratio * 2).toFixed(2) + 's"/>'
    )
  }).join('')
  return (
    '<svg aria-hidden="true" viewBox="0 0 360 148" class="aura"><defs><linearGradient id="' +
    id +
    '"><stop stop-color="#866aff"/><stop offset=".32" stop-color="#aa8cff"/><stop offset=".58" stop-color="#64e5fe"/><stop offset=".8" stop-color="#3bf6bb"/><stop offset="1" stop-color="#afffc2"/></linearGradient></defs><g stroke="url(#' +
    id +
    ')" stroke-width="' +
    (compact ? 5 : 1.35) +
    '" fill="none">' +
    waves +
    '</g></svg>'
  )
}
function voiceHero() {
  return (
    '<div class="aiScene">' +
    aura() +
    '<button id="speakOptions">' +
    icon('Languages', 17) +
    esc(mixedLabel()) +
    ' · Voice settings</button></div>'
  )
}
let mixed = read('mixed', false),
  voiceAudio = null,
  utteranceId = 0,
  micCapture = null,
  hands = null
const mixedLabel = () =>
  mixed && lang === 'te-IN' ? 'Tenglish' : mixed && lang === 'hi-IN' ? 'Hinglish' : cues[lang][0]
const sayTurn = (s, meters) => guideLine(lang, s, meters, mixed)
function stopCloudVoice() {
  utteranceId++
  if (voiceAudio) {
    voiceAudio.pause()
    URL.revokeObjectURL(voiceAudio.src)
    voiceAudio = null
  }
}
async function speak(text) {
  if (!voice) return
  const language =
    lang === 'en-IN' ? (/[ఀ-౿]/.test(text) ? 'te-IN' : /[ऀ-ॿ]/.test(text) ? 'hi-IN' : lang) : lang
  speechStop()
  if (!enhancedVoice || !connected.speech) {
    deviceSpeak(text, language)
    return
  }
  const id = utteranceId
  try {
    const res = await fetch('/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 1200), language }),
      signal: AbortSignal.timeout(7500),
    })
    if (!res.ok) throw Error()
    const blob = await res.blob()
    if (id !== utteranceId) return
    voiceAudio = new Audio(URL.createObjectURL(blob))
    await voiceAudio.play()
  } catch {
    if (id === utteranceId) {
      deviceSpeak(text, language)
      if ($('chatStatus')) $('chatStatus').textContent = 'Using device voice for this prompt.'
    }
  }
}
function voicePanel() {
  modal(
    'Voice & language',
    '<label for="voiceLang">Speak and listen in</label><select id="voiceLang">' +
      [
        ...Object.keys(cues).map((k) => [k, cues[k][0]]),
        ['te-IN+', 'Tenglish · తెలుగు + English'],
        ['hi-IN+', 'Hinglish · हिन्दी + English'],
      ]
        .map(
          ([k, v]) =>
            '<option value="' +
            k +
            '" ' +
            (k === lang + (mixed && /^(te|hi)/.test(lang) ? '+' : '') ? 'selected' : '') +
            '>' +
            v +
            '</option>',
        )
        .join('') +
      '</select><p>Try “daggarlo petrol bunk ekkada?” or “paas mein petrol pump kahan hai?” The microphone uses this language and checks several transcript alternatives.</p><label class="spread">Spoken directions<input type="checkbox" id="voiceOn" ' +
      (voice ? 'checked' : '') +
      '></label>' +
      (connected.speech
        ? '<label class="spread">Enhanced speech<input id="voiceOnline" type="checkbox" ' +
          (enhancedVoice ? 'checked' : '') +
          '></label><p>Send voice questions and spoken prompts for online processing. Tap the microphone again to finish or wait 12 seconds.</p>'
        : '') +
      '<p>Device speech support varies by browser and language. Your browser may use the internet for voice input.</p><button class="wide primary" id="useVoice">Save and try Ask Mappie</button><div class="rule"></div><h3>Hands-free hazards</h3><p>Start before riding. With browser voice recognition enabled, say “ikkada gunta undi” to pin a pothole at a fresh GPS fix. Pins stay on this device for two hours. Recording stops on exit or when you turn it off. Save the language first.</p><button class="wide secondary" id="listenHands">' +
      (hands ? 'Stop listening' : 'Start hands-free reports') +
      '</button><p id="handsState"></p>',
  )
  bind('useVoice', () => {
    stopHands()
    const val = $('voiceLang').value || lang
    mixed = val.endsWith('+')
    save('mixed', mixed)
    voice = $('voiceOn').checked
    save('voice', voice)
    enhancedVoice = connected.speech && !!$('voiceOnline')?.checked
    setLanguage(val.replace('+', ''))
    assistant()
  })
  bind('listenHands', () => {
    if (hands) {
      stopHands()
      voicePanel()
      return
    }
    handsFree()
  })
}
function voiceReply(k, query) {
  if (k === 'fare') return { text: fareLine(), link: k }
  const anchor = liveFix() ? fix.pt : ends[0].pt
  const sorted = (current().localPois || [])
    .filter((p) => p.type === k)
    .map((p) => ({ ...p, near: distance(anchor, p.pt) }))
    .sort((a, b) => a.near - b.near)
  const point = sorted[0]
  const dialect =
    lang === 'en-IN'
      ? /[ఀ-౿]|daggar|deggar|ekkad/i.test(query)
        ? 'te'
        : /[ऀ-ॿ]|kaha|paas|nazdeek/i.test(query)
          ? 'hi'
          : 'en'
      : lang.slice(0, 2)
  const prompts = {
    te: ['దగ్గరలో petrol bunk', 'దగ్గరలో hospital', 'దూరం', 'మ్యాప్‌లో చూడండి'],
    hi: ['पास में petrol pump', 'पास में hospital', 'दूरी', 'मैप पर देखिए'],
    ta: [
      'அருகிலுள்ள பெட்ரோல் நிலையம்',
      'அருகிலுள்ள மருத்துவமனை',
      'தூரம்',
      'வரைபடத்தில் பார்க்கவும்',
    ],
    kn: ['ಹತ್ತಿರದ ಪೆಟ್ರೋಲ್ ಬಂಕ್', 'ಹತ್ತಿರದ ಆಸ್ಪತ್ರೆ', 'ದೂರ', 'ನಕ್ಷೆಯಲ್ಲಿ ನೋಡಿ'],
    ml: ['അടുത്ത പെട്രോൾ പമ്പ്', 'അടുത്ത ആശുപത്രി', 'ദൂരം', 'മാപ്പിൽ കാണുക'],
    mr: ['जवळचा पेट्रोल पंप', 'जवळचे रुग्णालय', 'अंतर', 'नकाशावर पहा'],
    bn: ['কাছের পেট্রোল পাম্প', 'কাছের হাসপাতাল', 'দূরত্ব', 'ম্যাপে দেখুন'],
    en: ['Fuel along the route', 'Hospital along the route', 'distance', 'Search on the map'],
  }[dialect]
  return {
    text:
      prompts[k === 'fuel' ? 0 : 1] +
      ' · ' +
      (point
        ? point.name +
          ' · ' +
          prompts[2] +
          ' ' +
          km(point.near) +
          (liveFix() ? ' (GPS)' : ' (' + ends[0].name + ')')
        : prompts[3]),
    link: k,
  }
}
async function voiceReport(type) {
  if (!liveFix())
    return {
      text: 'No fresh, accurate GPS location. Turn on location and try again. Nothing saved.',
    }
  const now = Date.now()
  if (
    !incidentsLocal.some(
      (e) => e.type === type && now - e.start < 90000 && distance(e.pt, fix.pt) < 60,
    )
  )
    keepAlert({ type, start: now, end: now + 7200000, pt: fix.pt })
  return {
    text:
      lang === 'te-IN'
        ? 'ఇక్కడ గుర్తు పెట్టాను.'
        : lang === 'hi-IN'
          ? 'यहाँ निशान लगा दिया।'
          : alerts[type] + ' pinned on this device.',
  }
}
function heard(result) {
  const versions = Array.from(result, (x) => x.transcript.trim()).filter(Boolean)
  return versions.find((t) => speechIntent(t)) || versions[0] || ''
}
function stopHands() {
  if (hands) {
    const rec = hands
    hands = null
    rec.abort()
  }
  updateRadio()
}
function handsFree() {
  window.mappieAssistant?.wakeOff()
  const C = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!C) {
    $('handsState').textContent =
      'Continuous recognition needs browser speech support. Use Report when stopped.'
    return
  }
  try {
    const rec = (hands = new C())
    rec.lang = lang
    rec.continuous = true
    rec.maxAlternatives = 5
    rec.onresult = async (e) => {
      if (hands !== rec || window.speechSynthesis?.speaking) return
      const intent = speechIntent(heard(e.results[e.resultIndex]))
      if (intent.startsWith('report:')) {
        const ans = await voiceReport(intent.slice(7))
        toast(ans.text)
        speak(ans.text)
      }
    }
    rec.onerror = (e) => {
      if (hands === rec && e.error !== 'no-speech') {
        stopHands()
        toast('Voice reporting stopped. Check microphone permissions and language support.')
      }
    }
    rec.onend = () => {
      if (hands === rec)
        setTimeout(() => {
          if (hands === rec)
            try {
              rec.start()
            } catch {
              stopHands()
            }
        }, 500)
    }
    rec.start()
    closeModal()
    updateRadio()
    if (!liveFix() && !nav) locate('show')
  } catch {
    stopHands()
    if ($('handsState')) $('handsState').textContent = 'Microphone unavailable.'
  }
}
function cancelRec() {
  if (!micCapture) return
  const rec = micCapture
  micCapture = null
  rec.onstop = null
  if (rec.state === 'recording') rec.stop()
  rec.stream.getTracks().forEach((t) => t.stop())
}
async function recordAudio(done, seconds = 12) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  let rec
  try {
    rec = new MediaRecorder(stream)
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    throw e
  }
  const chunks = []
  micCapture = rec
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data)
  }
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop())
    if (micCapture !== rec) return
    micCapture = null
    done(new Blob(chunks, { type: rec.mimeType }))
  }
  rec.start()
  setTimeout(() => {
    if (rec.state === 'recording') rec.stop()
  }, seconds * 1000)
}
async function micInput() {
  if (listening) {
    listening.stop()
    return
  }
  if (micCapture) {
    if (micCapture.state === 'recording') micCapture.stop()
    return
  }
  stopHands()
  speechStop()
  const status = $('chatStatus'),
    input = $('question'),
    mic = $('mic')
  const dispatch = (text) => {
    if (!text || input !== $('question') || !$('modal').open) return
    input.value = text
    ask(text)
  }
  try {
    if (enhancedVoice && connected.speech) {
      status.textContent = 'Listening… tap again to send'
      mic.classList.add('on')
      await recordAudio(async (blob) => {
        mic.classList.remove('on')
        status.textContent = 'Transcribing…'
        try {
          const form = new FormData()
          form.set('language', lang === 'en-IN' ? 'unknown' : lang)
          form.set(
            'file',
            blob,
            'voice.' +
              (blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm'),
          )
          const data = await json('/voice/listen', 19000, { method: 'POST', body: form })
          if (!data.transcript) throw Error()
          dispatch(data.transcript)
        } catch {
          status.textContent =
            'Could not transcribe that. Check your language or type the question.'
        }
      })
      if (!$('modal').open || input !== $('question')) cancelRec()
      return
    }
    const C = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!C) {
      status.textContent = 'Voice input is unavailable here. You can type your question.'
      return
    }
    const rec = (listening = new C())
    rec.lang = lang
    rec.maxAlternatives = 5
    rec.onresult = (e) => dispatch(heard(e.results[0]))
    rec.onerror = (e) => {
      status.textContent =
        e.error === 'not-allowed'
          ? 'Allow microphone access in browser settings.'
          : 'Could not hear that. Check the language in Voice settings.'
    }
    rec.onend = () => {
      if (listening === rec) listening = null
      mic.classList.remove('on')
      if (status.textContent.startsWith('Listening')) status.textContent = 'Tap to try again.'
    }
    rec.start()
    mic.classList.add('on')
    status.textContent = 'Listening in ' + mixedLabel() + '…'
  } catch {
    listening = null
    mic.classList.remove('on')
    status.textContent = 'Check microphone permission and language availability.'
  }
}
const rates = { base: 30, included: 1.6, extra: 14, night: 1.5 }
let tariff = read('autoRate', rates)
const fareNight = () => {
  const h = new Date(Date.now() + 19800000 + departOffset * 36e5).getUTCHours()
  return h < 5 || h >= 23
}
function phrase(cost) {
  const k = lang.slice(0, 2)
  return {
    te: 'మీటర్ ప్రకారం ₹@ అవుతుంది. ఆ ధరకు వస్తారా?',
    hi: 'मीटर से ₹@ बनते हैं। इतने में चलेंगे?',
    ta: 'மீட்டர் படி ₹@. இந்தக் கட்டணத்திற்கு வருவீர்களா?',
    kn: 'ಮೀಟರ್ ಪ್ರಕಾರ ₹@. ಅಷ್ಟು ದರಕ್ಕೆ ಬರುತ್ತೀರಾ?',
    ml: 'മീറ്റർ പ്രകാരം ₹@ ആണ്. അതിന് വരാമോ?',
    mr: 'मीटरप्रमाणे ₹@ होतात. या दरात येणार का?',
    bn: 'মিটার অনুযায়ী ₹@ হয়। এই ভাড়ায় যাবেন?',
    en: 'The estimate is ₹@. Could we go by the meter?',
  }[k].replace('@', cost)
}
const fareLine = () => phrase(autoCost(current().km, tariff, fareNight()))
function farePanel() {
  const r = current()
  modal(
    'Auto fare check',
    lineSummary() +
      '<div class="scoreBox" id="estimate"></div><p id="phrase"></p><button id="negotiate" class="secondary wide">' +
      icon('Volume2') +
      'Speak phrase</button><p>Indicative meter estimate for the selected path. Default Telangana tariff, G.O. 46, October 2026. Adjust for other areas. Excludes waiting, luggage and tolls. Verify locally.</p><div class="pairField">' +
      Object.entries({
        base: 'Minimum ₹',
        included: 'Included km',
        extra: '₹ per extra km',
        night: 'Night multiplier',
      })
        .map(
          ([k, v]) =>
            '<label>' +
            v +
            '<input type="number" class="entryField" id="cost_' +
            k +
            '" min="0" step="0.1" value="' +
            tariff[k] +
            '"></label>',
        )
        .join('') +
      '</div><label class="spread">Night · 11 pm to 5 am IST<input type="checkbox" id="isNight" ' +
      (fareNight() ? 'checked' : '') +
      '></label><button id="resetFare" class="wide secondary">Reset Telangana rates</button>',
  )
  const calculate = () => {
    const t = Object.fromEntries(
      Object.keys(rates).map((k) => [k, parseFloat($('cost_' + k).value)]),
    )
    if (!Object.values(t).every((v) => Number.isFinite(v) && v >= 0 && v <= 9999) || !t.night) {
      $('estimate').textContent = 'Enter valid rates'
      $('phrase').textContent = ''
      return
    }
    tariff = t
    save('autoRate', t)
    const amt = autoCost(r.km, t, $('isNight').checked)
    $('estimate').innerHTML = '<strong>₹' + amt + '</strong> Estimated fare'
    $('phrase').textContent = phrase(amt)
  }
  $('modalContent')
    .querySelectorAll('input')
    .forEach((a) => (a.oninput = calculate))
  calculate()
  bind('negotiate', () => {
    voice = true
    speak($('phrase').textContent)
  })
  bind('resetFare', () => {
    tariff = rates
    save('autoRate', rates)
    farePanel()
  })
}

// Entrance records live on the device. Explicit exports can be reused by visitors.
const readAsURL = (blob) =>
  new Promise((resolve, reject) => {
    const f = new FileReader()
    f.onload = () => resolve(f.result)
    f.onerror = reject
    f.readAsDataURL(blob)
  })
async function noteStore(op, value) {
  const db = await new Promise((ok, fail) => {
    const req = indexedDB.open('mappie-entrances', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('notes', { keyPath: 'key' })
    req.onsuccess = () => ok(req.result)
    req.onerror = fail
  })
  return new Promise((resolve, reject) => {
    const tx = db.transaction('notes', op === 'getAll' ? 'readonly' : 'readwrite')
    const task = tx.objectStore('notes')[op](...(value === undefined ? [] : [value]))
    tx.oncomplete = () => {
      resolve(task.result)
      db.close()
    }
    tx.onabort = () => {
      db.close()
      reject(tx.error)
    }
  })
}
function downloadFile(text, name, type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 20000)
}
let offered = ''
async function arrivalNote() {
  const k = ends[1].pt.join()
  if (offered === k) return
  offered = k
  try {
    if ((await noteStore('getAll')).some((n) => distance(n.pt, ends[1].pt) < 80) && offered === k) {
      $('entranceAlert').hidden = false
      $('entranceAlert').onclick = () => {
        $('entranceAlert').hidden = true
        entrances()
      }
    }
  } catch {}
}
function validNote(n) {
  return (
    n &&
    typeof n.name === 'string' &&
    n.name.length < 350 &&
    Array.isArray(n.pt) &&
    n.pt.length === 2 &&
    n.pt.every(Number.isFinite) &&
    Math.abs(n.pt[0]) < 86 &&
    Math.abs(n.pt[1]) <= 180 &&
    typeof n.text === 'string' &&
    n.text.length <= 450 &&
    typeof n.image === 'string' &&
    typeof n.audio === 'string' &&
    (!n.image || /^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/i.test(n.image)) &&
    (!n.audio ||
      /^data:audio\/(webm|mp4|mpeg|ogg|wav)(;codecs=[\w.-]+)?;base64,[\w+/=]+$/i.test(n.audio))
  )
}
async function entrances() {
  const end = ends[1]
  modal(
    'Last 50 metres',
    '<p>' +
      esc(end.name) +
      ' · Save entrance details privately on this device. Export a copy only with permission. Photos may contain location metadata.</p><div id="savedNotes"></div><label for="hint">Gate, landmark or floor</label><input class="entryField" id="hint" maxlength="450" placeholder="Side gate near the blue sign"><label>Entrance photo<input type="file" id="photo" accept="image/jpeg,image/png,image/webp"></label><button class="wide secondary" id="memo">' +
      icon('Mic') +
      'Record a voice note · 20 s</button><audio id="replay" controls hidden></audio><p id="noteStatus"></p><button class="wide primary" id="keepNote">Save entrance</button><label>Import a shared note<input type="file" id="importMemo" accept=".json"></label>',
  )
  let audio = '',
    box = $('savedNotes'),
    status = $('noteStatus')
  async function show() {
    let notes = await noteStore('getAll')
    notes = notes.filter(validNote).sort((a, b) => distance(end.pt, a.pt) - distance(end.pt, b.pt))
    box.innerHTML = notes
      .map(
        (n, i) =>
          '<article class="note"><b>' +
          esc(n.name) +
          '</b><p>' +
          km(distance(n.pt, end.pt)) +
          ' from destination · ' +
          esc(n.text) +
          '</p>' +
          (n.image ? '<img alt="Entrance" src="' + esc(n.image) + '">' : '') +
          (n.audio ? '<audio controls src="' + esc(n.audio) + '"></audio>' : '') +
          '<div class="row"><button data-export-note="' +
          i +
          '">Export</button><button data-note-map="' +
          i +
          '">Show pin</button><button data-delete-note="' +
          i +
          '">Delete</button></div></article>',
      )
      .join('')
    box
      .querySelectorAll('[data-export-note]')
      .forEach(
        (b) =>
          (b.onclick = () =>
            downloadFile(
              JSON.stringify(notes[+b.dataset.exportNote]),
              'Mappie-entrance.json',
              'application/json',
            )),
      )
    box.querySelectorAll('[data-note-map]').forEach(
      (b) =>
        (b.onclick = () => {
          const n = notes[+b.dataset.noteMap]
          closeModal()
          onMap()
          centerAt(n.pt, 18)
          L.popup()
            .setLatLng(n.pt)
            .setContent(esc(n.text || n.name))
            .openOn(map)
        }),
    )
    box.querySelectorAll('[data-delete-note]').forEach(
      (b) =>
        (b.onclick = async () => {
          await noteStore('delete', notes[+b.dataset.deleteNote].key)
          show()
        }),
    )
  }
  bind('memo', async () => {
    if (micCapture) {
      if (micCapture.state === 'recording') micCapture.stop()
      return
    }
    stopHands()
    try {
      await recordAudio(async (data) => {
        if (box !== $('savedNotes')) return
        audio = await readAsURL(data)
        $('replay').src = audio
        $('replay').hidden = false
        $('memo').textContent = 'Record again'
      }, 20)
      if (!$('modal').open || box !== $('savedNotes')) {
        cancelRec()
        return
      }
      $('memo').textContent = 'Stop recording'
    } catch {
      status.textContent = 'Microphone unavailable. Allow microphone access or add a text note.'
    }
  })
  async function persist(note) {
    if (!validNote(note) || !(note.text || note.image || note.audio)) throw Error()
    await noteStore('put', { ...note, key: uuid() })
    offered = ''
    status.textContent = 'Saved on this device'
    await show()
  }
  bind('keepNote', async () => {
    if (micCapture) {
      status.textContent = 'Finish recording first.'
      return
    }
    const file = $('photo').files?.[0]
    if (file?.size > 4500000) {
      status.textContent = 'Select a photo under 4.5 MB.'
      return
    }
    try {
      await persist({
        ...end,
        text: $('hint').value.trim(),
        audio,
        image: file ? await readAsURL(file) : '',
      })
      $('hint').value = ''
      $('photo').value = ''
      audio = ''
      $('replay').hidden = true
    } catch {
      status.textContent = 'Check file format, storage access or add some details.'
    }
  })
  $('importMemo').onchange = async (e) => {
    try {
      const f = e.target.files[0]
      if (f.size > 9500000) throw Error()
      await persist(JSON.parse(await f.text()))
    } catch {
      status.textContent = 'Choose a valid Mappie entrance JSON under 9.5 MB.'
    }
  }
  try {
    await show()
  } catch {
    status.textContent = 'Browser storage unavailable.'
  }
}
function smsPanel() {
  const r = current(),
    body =
      'MAP ' +
      lang.slice(0, 2).toUpperCase() +
      ' ' +
      ends.map((e) => e.pt.map((v) => v.toFixed(5)).join(',')).join(' > ')
  const number = String(config.sms || '').replace(/\s/g, '')
  const active = /^\+?\d{5,15}$/.test(number)
  modal(
    'SMS & offline directions',
    '<p>Save your selected route now to read the steps without mobile data.</p><button class="wide secondary" id="offlineSteps">Download directions · ' +
      esc(cues[lang][0]) +
      '</button><h3>Directions by text</h3>' +
      (active
        ? '<p>Send the message below to ' +
          esc(number) +
          ' for a new driving route. Your start and destination will be shared by SMS. Carrier charges may apply.</p><p class="smsBody">' +
          esc(body) +
          '</p><p>Reply with NEXT and the code you receive for more steps.</p><button class="primary wide" id="compose">Open SMS draft</button>'
        : '<p>Text directions are currently unavailable. You can still download this trip to your device.</p>'),
  )
  bind('offlineSteps', () =>
    downloadFile(
      [
        ends.map((e) => e.name).join(' → '),
        via(r) + ' · ' + km(r.km) + ' · ' + time(r.mins),
        transit() ? 'Road approximation only.' : '',
        ...r.steps.map((s, i) => i + 1 + '. ' + sayTurn(s) + ' · ' + km(s.km)),
      ].join('\n'),
      'Mappie-directions.txt',
      'text/plain;charset=utf-8',
    ),
  )
  if (active)
    bind('compose', () => {
      location.href = 'sms:' + number + '?body=' + encodeURIComponent(body)
    })
}
function riderPanel() {
  if (!current()) {
    toast('Wait for a route to load.')
    return
  }
  const items = [
    ['CloudSun', 'Ride forecast', 'Arrival weather and comfort score', weatherPanel],
    ['HeartPulse', 'Ride filters', 'Night, air quality, heat and two-wheelers', rideFilters],
    ['Mic', 'Voice settings', 'Tenglish, Hinglish and hands-free hazards', voicePanel],
    ['Landmark', 'Landmark directions', 'Preview turns with nearby landmarks', directions],
    ['Banknote', 'Auto fare check', 'Estimate and speak a local phrase', farePanel],
    ['Camera', 'Last 50 metres', 'Save or import photos and voice notes', entrances],
    ['MessagesSquare', 'SMS & offline', 'Request steps or save a text copy', smsPanel],
    ['Users', 'Group ride', 'Share progress and find a common stop', groupPanel],
    ['TriangleAlert', 'Road reports', 'Events, lighting, water and detours', reportsPanel],
    ['Siren', 'Ambulance corridor', 'Receive verified driver alerts', corridor],
    ['History', 'Road memory', 'Review and remove avoided roads', memoryPanel],
    ['TrafficCone', 'Traffic', 'Traffic speed samples and incidents', trafficPanel],
    ['Bookmark', 'Saved routes', 'Reopen a trip', bookmarks],
    ['Settings', 'Settings', 'Language, voice and GPS', settings],
  ]
  modal(
    'Ride tools',
    items
      .map(
        ([ic, label, sub], i) =>
          '<button class="item" data-ride="' +
          i +
          '">' +
          icon(ic, 22) +
          '<span>' +
          label +
          '<small>' +
          sub +
          '</small></span></button>',
      )
      .join(''),
  )
  document
    .querySelectorAll('[data-ride]')
    .forEach((b) => (b.onclick = () => items[+b.dataset.ride][3]()))
}
bind('homeRide', () => {
  if ($('planner').hidden) $('unfold').click()
  else if (mobile()) expand(!$('planner').classList.contains('expanded'))
  else $('fit').click()
})
bind('pathFlow', trafficPanel)
bind('rideOptions', rideFilters)
bind('weatherPath', weatherPanel)
bind('riderTools', riderPanel)
bind('crew', groupPanel)
bind('reports', reportsPanel)
$('miniOrb').innerHTML = aura(true)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopHands()
    finishListening()
  }
})
window.addEventListener('pagehide', () => {
  stopHands()
  cancelRec()
  leaveRadio()
})
$('modal').addEventListener('cancel', finishListening)
credit()
renderModes()
enterBrowse()
for (const id of ['bookRide', 'crew', 'reports', 'riderTools', 'openPlaces', 'climate', 'compare', 'weatherPath', 'rideOptions', 'dimension'])
  $(id)?.addEventListener(
    'click',
    (event) => {
      if (!browsing) return
      event.stopImmediatePropagation()
      event.preventDefault()
      toast('Choose a start and a destination first.')
    },
    true,
  )

// Hook for the cinematic landing page (assets/cinematic). The landing page reuses
// this module's place list, search and route planning instead of duplicating them.
// What the assistant may read and do. Facts come from app and service data only.
const spotOf = (where) => {
  if (where === 'me') return fix?.pt || null
  const i = where === 'destination' ? 1 : 0
  return (browsing ? draft[i] : ends[i])?.pt || null
}
async function pointFor(where) {
  if (where !== 'me' || fix) return spotOf(where)
  try {
    return (await currentPlace()).pt
  } catch {
    return null
  }
}
function assistantContext() {
  const r = browsing ? null : current(),
    [normal, eco] = pair
  const side = (x) =>
    x && {
      km: +x.km.toFixed(1),
      minutes: x.mins,
      ...(Number.isFinite(x.major) && { kmNearMajorRoads: +x.major.toFixed(1) }),
    }
  const name = (i) => (browsing ? draft[i]?.name : ends[i].name) || null
  const step = nav?.index ?? 0
  return {
    time: new Date().toLocaleString('en-IN'),
    location: fix
      ? {
          name: lastPlace || null,
          lat: +fix.pt[0].toFixed(5),
          lon: +fix.pt[1].toFixed(5),
          accuracyM: Math.round(fix.acc),
        }
      : null,
    source: name(0),
    destination: name(1),
    travelMode: modes[mode][0],
    routeMode: kind ? 'Eco Maps' : 'Normal Maps',
    routes:
      r && pair.length
        ? {
            normal: side(normal),
            eco: side(eco),
            sameRoute: normal === eco,
            selected: side(r),
            roadEstimateOnly: transit(),
          }
        : null,
    navigating: !!nav,
    nextSteps: r ? r.steps.slice(step, step + 4).map((s) => [s.text, km(s.km)]) : [],
    traffic: r && trafficData ? trafficSummary() : null,
  }
}
async function assistantPlaces(category, near = 'me') {
  if (!catalog[category]) return { error: 'Unknown place category' }
  const along = near === 'route' && !browsing && !!current()
  const origin = along ? null : await pointFor(near === 'route' ? 'me' : near)
  if (!along && !origin)
    return {
      error: near === 'destination' ? 'Choose a destination first.' : 'Your location is not available.',
    }
  const scope = poiScope(current(), along ? 'route' : 'near', origin)
  const [tile, osm] = await Promise.allSettled([tilePlaces(scope), osmPlaces(scope, [category])])
  if (tile.status === 'rejected' && osm.status === 'rejected')
    return { error: 'Place services are unavailable right now.' }
  const seen = new Set()
  const items = uniquePOIs([...(osm.value || []), ...(tile.value?.items || [])])
    .filter((p) => p.type === category && !seen.has(p.name) && seen.add(p.name))
    .slice(0, 5)
  return {
    category,
    searched: along ? 'within 800 m of the route' : 'within 2.2 km',
    places: items.map((p) => ({
      name: p.name,
      ...(along ? { kmAlongRoute: +(p.pos / 1000).toFixed(1) } : { straightLineM: Math.round(p.dist) }),
    })),
  }
}
const skyWords = (code) =>
  code === 0 ? 'clear' : code <= 3 ? 'partly cloudy' : code <= 48 ? 'fog' : code <= 67 ? 'rain' : code <= 77 ? 'snow' : code <= 82 ? 'rain showers' : 'thunderstorm'
async function assistantConditions(where = 'me') {
  const pt = await pointFor(where)
  if (!pt)
    return {
      error: where === 'destination' ? 'Choose a destination first.' : 'Your location is not available.',
    }
  const [w, a] = await Promise.allSettled([
    json(weatherURL(pt), 9000),
    json(airURL([pt], 'current=us_aqi,pm2_5,pm10'), 9000),
  ])
  const now = w.value?.current,
    air = a.value?.current
  if (!now && !air) return { error: 'Weather and air quality services are unavailable right now.' }
  const rain = w.value?.hourly?.precipitation_probability?.slice(0, 4).filter(Number.isFinite)
  return {
    at: where,
    temperatureC: val(now?.temperature_2m, null),
    weather: now ? skyWords(now.weather_code) : null,
    windKmh: val(now?.wind_speed_10m, null),
    rainChanceNext3h: rain?.length ? Math.max(...rain) : null,
    usAqi: val(air?.us_aqi, null),
    aqiCategory: Number.isFinite(air?.us_aqi) ? band(air.us_aqi)[2] : null,
    pm25: air?.pm2_5 ?? null,
  }
}
async function assistantTraffic() {
  if (!connected.traffic) return { error: 'Live traffic is not configured.' }
  if (browsing || !current()) return { error: 'Plan a route first to check its traffic.' }
  const r = current()
  const results = await Promise.allSettled(
    [0.15, 0.5, 0.85].map(async (f) => {
      const { flowSegmentData: v } = await json(
        trafficTarget('speed', { point: at(r, f).join(','), unit: 'KMPH' }),
      )
      return {
        kmFromStart: +((r.len * f) / 1000).toFixed(1),
        speedKmh: v.currentSpeed,
        freeFlowKmh: v.freeFlowSpeed,
        closed: !!v.roadClosure,
      }
    }),
  )
  const samples = results.filter((x) => x.status === 'fulfilled').map((x) => x.value)
  return samples.length ? { samples } : { error: 'Live traffic is unavailable right now.' }
}
async function assistantGeocode(query) {
  const q = query.trim()
  if (!q) return null
  return (
    localCoords(q) ||
    places.find((p) => p.name.toLowerCase() === q.toLowerCase()) ||
    (await searchOnline(q, map.getCenter()).catch(() => []))[0] ||
    null
  )
}
async function assistantSetEnd(place, which) {
  if (nav) return toast('Stop navigation before changing the trip.')
  if (browsing && which === 1 && !draft[0] && fix) draft[0] = await currentPlace()
  endpoint(place, which)
}
const assistantPanels = {
  directions: () => !browsing && directions(),
  traffic: () => trafficPanel(),
  compare: () => !browsing && plannerInfo(),
  sos: () => emergency(),
  places: () => $('openPlaces').click(),
}

window.mappieBridge = {
  setLanguage,
  languages: () => Object.entries(uiData).map(([code, d]) => [code + '-IN', d.native]),
  lang: () => lang,
  langName: () => uiData[lang.slice(0, 2)].name,
  services: () => connected,
  context: assistantContext,
  findPlaces: assistantPlaces,
  conditions: assistantConditions,
  traffic: assistantTraffic,
  geocode: assistantGeocode,
  setEnd: assistantSetEnd,
  reportHazard: voiceReport,
  show: (panel) => assistantPanels[panel]?.(),
  stopSpeech: () => speechStop(),
  stopHands: () => stopHands(),
  places,
  parseCoords: localCoords,
  search: (text) => searchOnline(text, map.getCenter()),
  plan: (from, to, routeKind = kind) => plan([from, to], mode, false, false, routeKind),
  ends: () => (browsing ? draft.slice() : ends),
  openMap: openAtUser,
  location: locationState,
  currentPlace,
  navigating: () => !!nav,
  notify: (text) => toast(text),
  reverse: reverseName,
  startPick: (which) => startPick(which),
  endpoint: (place, which) => endpoint(place, which),
  kind: () => kind,
  message: () => $('msg').textContent,
  refit: (arrive = false) => {
    map.invalidateSize()
    if (nav || browsing) return
    layout()
    fitRoute()
    if (!arrive || !pair.length) return
    // Coming from the globe: settle on the route from a little further out.
    const centre = map.getCenter(),
      zoom = map.getZoom()
    map.setView(centre, Math.max(map.getMinZoom(), zoom - 1.75), { animate: false })
    map.flyTo(centre, zoom, { duration: 1.5, easeLinearity: 0.2 })
  },
}
window.dispatchEvent(new Event('mappie:ready'))
