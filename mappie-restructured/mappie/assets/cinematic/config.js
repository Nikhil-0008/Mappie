export const asset = (path) => new URL(path, import.meta.url).href

// Measurements of the official icon (brand/mappie-icon.webp), in image pixels.
export const ICON = {
  file: asset('./brand/mappie-icon.webp'),
  image: 1024,
  tile: { x: 151, y: 150, side: 722, radius: 150 },
  globe: { x: 518, y: 510, r: 236 },
}

// Where the globe looks on the landing page.
export const HOME = { lat: 19, lon: 76 }

export const FOV = 35
export const SUN_RADIUS = 5.2
export const EARTH_ORBIT = 17.5
// Where Earth stops on its orbit for the landing page.
export const EARTH_ANGLE = Math.PI / 2
// Earth is drawn larger while the whole system is on screen.
export const EARTH_SYSTEM_SCALE = 1.95

// Orbits are gentle ellipses: [across, deep] factors applied to the radius.
export const ELLIPSE = [1.08, 0.93]

export function orbitPoint(radius, angle, out) {
  return out.set(Math.cos(angle) * radius * ELLIPSE[0], 0, Math.sin(angle) * radius * ELLIPSE[1])
}

// Art-directed sizes, distances and speeds, not an astronomical scale model.
// `phase` is the orbit angle when the system appears; speeds are radians per second.
export const PLANETS = [
  { name: 'mercury', label: 'Mercury', radius: 1.18, orbit: 9, phase: 2.5, speed: 0.78, spin: 0.9, tilt: 0 },
  { name: 'venus', label: 'Venus', radius: 1.72, orbit: 13, phase: 4.3, speed: 0.55, spin: -0.6, tilt: 0.05, air: '#f1d9a0' },
  { name: 'mars', label: 'Mars', radius: 1.5, orbit: 22, phase: 0.55, speed: 0.34, spin: 1.3, tilt: 0.44, air: '#e88a5c' },
  { name: 'jupiter', label: 'Jupiter', radius: 3.7, orbit: 31, phase: 3.5, speed: 0.19, spin: 1.5, tilt: 0.05, air: '#d9c2a0' },
  { name: 'saturn', label: 'Saturn', radius: 3.05, orbit: 39.5, phase: 5.6, speed: 0.145, spin: 1.35, tilt: 0.47, air: '#e8d5a4' },
  { name: 'uranus', label: 'Uranus', radius: 2.45, orbit: 47, phase: 1.95, speed: 0.11, spin: 0.9, tilt: 1.7, air: '#9fe4ee' },
  { name: 'neptune', label: 'Neptune', radius: 2.4, orbit: 53, phase: 0.98, speed: 0.09, spin: 0.9, tilt: 0.49, air: '#6f97ff' },
]
export const BELT = { inner: 24.6, outer: 27.4 }
export const OUTER_BELT = { inner: 57, outer: 63 }
