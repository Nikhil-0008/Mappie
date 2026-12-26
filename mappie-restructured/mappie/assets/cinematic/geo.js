// Geographic helpers. Points are [latitude, longitude] in degrees, as in app.js.
// Unit vectors match the UV layout of THREE.SphereGeometry with an equirectangular map.
const RAD = Math.PI / 180

export function toVector([lat, lon]) {
  const c = Math.cos(lat * RAD)
  return [c * Math.cos(lon * RAD), Math.sin(lat * RAD), -c * Math.sin(lon * RAD)]
}

export function fromVector([x, y, z]) {
  return [Math.asin(Math.max(-1, Math.min(1, y))) / RAD, Math.atan2(-z, x) / RAD]
}

// Central angle between two points, in radians.
export function angle(a, b) {
  const u = toVector(a)
  const v = toVector(b)
  return Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])))
}

export const straightKm = (a, b) => angle(a, b) * 6371

export function bearing([lat1, lon1], [lat2, lon2]) {
  const d = (lon2 - lon1) * RAD
  const y = Math.sin(d) * Math.cos(lat2 * RAD)
  const x =
    Math.cos(lat1 * RAD) * Math.sin(lat2 * RAD) -
    Math.sin(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.cos(d)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

export const compass = (deg) =>
  ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][
    Math.round(deg / 45) % 8
  ]

export function midpoint(a, b) {
  const u = toVector(a)
  const v = toVector(b)
  const m = [u[0] + v[0], u[1] + v[1], u[2] + v[2]]
  const length = Math.hypot(...m)
  return length < 1e-6 ? a : fromVector(m.map((n) => n / length))
}

// Where the globe should look to show the chosen places. A route is viewed a little
// from the side (from the south where possible) so its arc reads as a curve.
export function vantage(from, to) {
  if (!from || !to) return { center: from || to, zoom: from || to ? 0.82 : 1 }
  const span = angle(from, to) / RAD
  const [lat, lon] = midpoint(from, to)
  if (span < 1) return { center: [lat, lon], zoom: 0.78 }
  // Step aside at right angles to the route: southwards, or eastwards when the
  // route runs north-south, which keeps it on the visible side of the globe.
  let side = (bearing(from, to) + 90) * RAD
  const north = Math.cos(side)
  if (north > 0.2 || (north > -0.2 && Math.sin(side) < 0)) side += Math.PI
  const shift = Math.min(18, Math.max(9, span * 0.9))
  return {
    center: [
      Math.max(-60, Math.min(60, lat + shift * Math.cos(side))),
      lon + (shift * Math.sin(side)) / Math.max(0.4, Math.cos(lat * RAD)),
    ],
    zoom: span < 45 ? 0.8 : 1,
  }
}

// Signed shortest turn from one longitude to another.
export const turn = (from, to) => ((((to - from) % 360) + 540) % 360) - 180
