import { routes } from './routes.ts'
import type { Route } from './routes.ts'

export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
export const damp = (a: number, b: number, k: number, dt: number) => mix(a, b, 1 - Math.exp(-k * dt))

export function random(seed: number) {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0
    return (seed >>> 0) / 4294967296
  }
}

// Stations measure metres along the guide curve. Integrating heading keeps
// the curve smooth and makes gate planes perpendicular to the local tangent.
const headings = [
  [0, 0], [220, 0], [354, 37], [635, 37], [1030, -6],
  [1920, -6], [2180, -39], [2320, -39], [2720, 16],
  [3030, 36], [3330, 10], [3660, -36], [3830, -36],
  [4140, 1], [4330, 1], [4600, 39], [4760, 39],
  [5160, -23], [5430, -23], [5780, 12], [6850, 12],
]
export const finish = 6430

export interface Station { x: number; z: number; yaw: number }

// Integrates a unit-step guide curve from [station m, heading°] keys.
function trace(keys: number[][], length: number) {
  const path: Station[] = [{ x: 0, z: 0, yaw: 0 }]
  for (let s = 1, i = 1; s <= length; ++s) {
    if (s > keys[i][0]) i++
    const [a, left] = keys[i - 1], [b, right] = keys[i]
    const yaw = mix(left, right, smooth((s - a) / (b - a))) * Math.PI / 180
    const p = path[s - 1], mid = (yaw + p.yaw) / 2
    path.push({ x: p.x + Math.sin(mid), z: p.z - Math.cos(mid), yaw })
  }
  function at(s: number, side = 0): Station {
    const idx = clamp(Math.floor(s), 0, path.length - 2), t = s - idx
    const a = path[idx], b = path[idx + 1], yaw = mix(a.yaw, b.yaw, t)
    return {
      x: mix(a.x, b.x, t) + side * Math.cos(yaw),
      z: mix(a.z, b.z, t) + side * Math.sin(yaw),
      yaw,
    }
  }
  return { path, at }
}

const tide = trace(headings, finish + 365)
export const at = tide.at

export const gates = [
  [229, -9.6, 19.8], [424, -2.5, 20.5], [626, 9, 18.7], [807, -6, 18],
  [983, -11, 17], [1195, -4, 17], [1440, 9, 17], [1660, 14, 16],
  [1885, 2, 17], [2050, -12, 17], [2210, -17, 16], [2395, -7, 17],
  [2560, 5, 16], [2720, 15, 16], [2900, 9, 16], [3075, 1, 16],
  [3230, -10, 16], [3380, -16, 16], [3535, -7, 16], [3700, 5, 16],
  [3860, 11, 16], [4015, 2, 16], [4190, -9, 17], [4370, 6, 18],
  [4540, 16, 16], [4700, 6, 16], [4860, -7, 16], [5010, -17, 16],
  [5170, -9, 16], [5360, 4, 17], [5520, 11, 16], [5680, 1, 17],
  [5865, -10, 18], [6050, -5, 17], [6250, 5, 17], [finish, 0, 23],
].map(([s, side, radius]) => ({ s, side, radius, ...at(s, side) }))

// The same footprints are used by collision detection and the stone meshes.
export interface Slab {
  x: number; z: number; y: number; yaw: number; w: number; d: number; h: number
  lean: number; pitch: number; seed: number
  grade?: number
}
export const slabs: Slab[] = []
const { stone, clear, lintel } = workshop(tide, slabs)

// Scenery tools bound to one route. Seeds count from 47 within each course.
function workshop({ path, at }: ReturnType<typeof trace>, slabs: Slab[]) {
  return {
    stone(x: number, z: number, w: number, d: number, h: number, yaw: number, lean: number, pitch = 0, y = -2) {
      slabs.push({x, z, y, w, d, h, yaw, lean, pitch, seed: slabs.length + 47})
    },
    // True when a point keeps `margin` metres from every sampled guide station.
    clear(x: number, z: number, margin: number) {
      for (let s = 0; s < path.length; s += 7) {
        const p = path[s]
        if ((x - p.x) ** 2 + (z - p.z) ** 2 < margin ** 2) return false
      }
      return true
    },
    lintel(s: number, flank: number, width: number, depth: number, h: number,
      level: number, grade: number, sweep = 0) {
      const p = at(s, flank)
      slabs.push({x:p.x,z:p.z,y:level,yaw:-p.yaw+sweep,w:width,d:depth,h,grade,
        lean:.084,pitch:-.027,seed:slabs.length+47})
    },
  }
}

// Framing stones in the approach channel. Positive lean tips a slab east.
stone(-74, -259, 27, 38, 122, 0.055, 0.457, -0.04)
stone(-84, -394, 26, 24, 87, -0.028, 0.322, 0.04)
stone(151, -325, 17, 32, 58, -0.389, -0.46, 0.04)
stone(-38, -534, 14, 14, 64, 0.15, 0.28, 0, 16)
stone(12, -593, 37, 45, 50, -0.58, 0.71)
stone(202, -465, 22, 23, 60, 0.17, 0.47)
stone(-.8, -302, 15, 17, 79, -.318, 0.28, 0.07, 52)
stone(-50, -644, 12, 12, 43, -0.22, 0.29, -0.04)
stone(426, -910, 40, 42, 87, 0.41, 0.75, 0.08, 28)

const rng = random(1317)
for (const sign of [-1, 1]) {
  for (let s = 48; s < finish + 180; s += 59 + rng() * 91) {
    if (s > 140 && s < 600) continue
    const narrow = s > 1830 && s < 5690
    const w = 12 + rng() * 24, d = w * (0.65 + rng() * 0.92)
    const offset = (narrow ? 32 : 43) + 0.51 * Math.hypot(w, d) + rng() * (narrow ? 22 : 66)
    const p = at(s, sign * offset)
    if (!clear(p.x, p.z, 29 + Math.hypot(w, d) * 0.5)) continue
    // Keep an open skyline through the first arc. The towers grow taller
    // on either side of the straight, framing the approach to the chicane.
    const h = (29 + rng() * 109) * mix(.37,1,smooth((s-785)/385))
    stone(p.x, p.z, w, d, h, rng() * 1.8 - 0.9, -sign * (0.13 + rng() * 0.46), rng() * 0.35 - 0.15)
    if (rng() < 0.39) {
      const satellite = at(s + 26, sign * (offset + 18))
      stone(satellite.x, satellite.z, w * 0.62, d * 0.94, h * 0.42, p.yaw + 0.28, -sign * 0.34)
    }
  }

  for (let s = 1080; s < finish + 260; s += 63 + rng() * 99) {
    const p = at(s, sign * (145 + rng() * 470))
    if (!clear(p.x, p.z, 119)) continue
    stone(p.x, p.z, 14 + 63 * rng(), 26 + 32 * rng(), 14 + 126 * rng(),
      rng() * 2 - 1, -sign * (0.16 + rng() * 0.7), 0.17)
    if (rng() < 0.29) {
      const f = at(s, sign * (9 + rng() * 170))
      stone(f.x, f.z, 9 + rng() * 24, 10 + rng() * 22, 17 + rng() * 61,
        -0.69, -sign * 0.48, 0.28, 38 + rng() * 91)
    }
  }
}


// A fractured lintel catches the low sun behind the first three spans.
stone(126,-679,38,33,39,.32,.787,-.116,34)

// Two landmarks on the same sea. These spans join the existing leaning
// piers, leaving the full water channel open even under the lower edge.
lintel(1468,-41,64,16,15,24.3,.047,.034)
lintel(1472,33,83,17.4,15,27.75,.047,.034)
lintel(1469,-1,136,9.3,2.1,22.94,.047,.034)
lintel(1471,-1,141,12,4.2,42.28,.047,.034)

lintel(4050,-34,73,19,17,34,-.324,-.138)
lintel(4047,41,46,22,18,32,.386,.134)
lintel(4056,10,8,16,9,24,-.13,-.272)
lintel(4049,18,5,8,4,19,.25,.631)

// World coordinates use X east and -Z north. Lateral distance is positive
// to the right of an observer looking down the route.
export function bearing(dx: number, dz: number) {
  return Math.atan2(dx, -dz)
}
export function angle(radians: number) {
  return Math.atan2(Math.sin(radians),Math.cos(radians))
}

export interface Gate extends Station { s: number; side: number; radius: number }
export function plane(gate: Gate, x: number, z: number) {
  const dx = x - gate.x, dz = z - gate.z
  const sin = Math.sin(gate.yaw), cos = Math.cos(gate.yaw)
  return { forward: dx*sin - dz*cos, right: dx*cos + dz*sin }
}

// The chart is consulted for recovery and telemetry only. Its coordinates
// never feed the steering integrator. A local projection also works in reverse.
function seek(finish: number, at: Course['at'], x: number, z: number, hint: number) {
  let s = clamp(hint,0,finish)
  for (let i=0; i<5; ++i) {
    const p = at(s)
    const forward = (x-p.x)*Math.sin(p.yaw) - (z-p.z)*Math.cos(p.yaw)
    if (Math.abs(forward)<.001) break
    const next = clamp(s + forward,0,finish)
    if (next === s) break
    s = next
  }
  const p = at(s)
  return {s, side:(x-p.x)*Math.cos(p.yaw)+(z-p.z)*Math.sin(p.yaw)}
}

const shoal = (slabs: Slab[]) => slabs.filter(rock => rock.y <= 0).map(rock => ({
  ...rock, cos:Math.cos(rock.yaw), sin:Math.sin(rock.yaw),
  reach:Math.hypot(rock.w, rock.d)*.5+11,
}))

// Circles along the swept planform, from nose to wing tips. At racing speed
// a 120 Hz tick covers at most 1.11 m, less than the thinnest obstacle.
const probes = [
  [0,3.98,.49], [0,2.1,1.04], [0,0,1.55], [0,-1.96,1.44],
  [-1.86,-1.65,.83], [1.86,-1.65,.83],
  [-2.64,-2.36,.53], [2.64,-2.36,.53],
  [-3.16,-3.02,.31], [3.16,-3.02,.31],
]

export interface Collision {
  id: number
  x: number; y: number; z: number
  nx: number; nz: number
  depth: number
}

function collide(reefs: ReturnType<typeof shoal>, x: number, z: number, yaw = 0, bank = 0, height = 1): Collision | null {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const roll = Math.cos(bank), tilt = Math.sin(bank)
  let deepest: Collision | null = null
  for (const rock of reefs) {
    if (Math.abs(x-rock.x)>rock.reach || Math.abs(z-rock.z)>rock.reach) continue
    for (const [wing, nose, radius] of probes) {
      const h = height - tilt*wing - rock.y
      const px = x + s*nose + c*wing*roll, pz = z - c*nose + s*wing*roll
      const dx = px - rock.x - h*rock.lean, dz = pz - rock.z - h*rock.pitch
      const u = dx*rock.cos-dz*rock.sin, v = dx*rock.sin+dz*rock.cos
      const a = u - clamp(u,-rock.w*.5,rock.w*.5)
      const b = v - clamp(v,-rock.d*.5,rock.d*.5)
      if (a*a+b*b >= radius*radius) continue
      const dist = Math.hypot(a,b)
      let horizontal = 0, vertical = 0, depth = radius-dist
      if (dist>.00001) {
        horizontal = a/dist
        vertical = b/dist
      } else {
        // A fast, square impact can put a probe inside the footprint.
        // Use the nearest face rather than normalizing a zero vector.
        const left = rock.w*.5-Math.abs(u), top = rock.d*.5-Math.abs(v)
        if (left<top) horizontal = Math.sign(u)||1
        else vertical = Math.sign(v)||1
        depth += Math.min(left,top)
      }
      if (deepest && deepest.depth>=depth) continue
      const nx = horizontal*rock.cos+vertical*rock.sin
      const nz = -horizontal*rock.sin+vertical*rock.cos
      deepest = {
        id:rock.seed, x:px-nx*(radius-depth), y:h+rock.y, z:pz-nz*(radius-depth),
        nx,nz,depth,
      }
    }
  }
  return deepest
}

// Binds recovery and collision queries to one route. The functions close over
// their chart, so they work when destructured from a Course.
function navigate(finish: number, at: Course['at'], slabs: Slab[]) {
  const reefs = shoal(slabs)
  const locate = (x: number, z: number, hint: number) => seek(finish, at, x, z, hint)
  const collision = (x: number, z: number, yaw = 0, bank = 0, height = 1) =>
    collide(reefs, x, z, yaw, bank, height)
  const contact = (x: number, z: number, yaw = 0, bank = 0, height = 1) =>
    collision(x, z, yaw, bank, height)?.id ?? 0
  return { locate, collision, contact }
}

export const { locate, collision, contact } = navigate(finish, at, slabs)

export interface Course {
  id: 'tide' | Route['id']
  name: string
  // A short Russian description of the driving style.
  trait: string
  finish: number
  gates: Gate[]
  slabs: Slab[]
  at: (s: number, side?: number) => Station
  locate: (x: number, z: number, hint: number) => { s: number; side: number }
  collision: (x: number, z: number, yaw?: number, bank?: number, height?: number) => Collision | null
  contact: (x: number, z: number, yaw?: number, bank?: number, height?: number) => number
}

function build(route: Route): Course {
  const { id, name, trait, finish, seed } = route
  // The guide runs past the flag so the roll-out stays charted and clear.
  const chart = trace(route.headings, finish + 400)
  const slabs: Slab[] = []
  route.scenery({ ...workshop(chart, slabs), at: chart.at, rng: random(seed) })
  const gates = route.gates.map(([s, side, radius]) => ({ s, side, radius, ...chart.at(s, side) }))
  return { id, name, trait, finish, gates, slabs, at: chart.at, ...navigate(finish, chart.at, slabs) }
}

// Selectable courses in menu order. The original strait comes first and is
// also exported through the legacy aliases above.
export const courses: Course[] = [
  {
    id: 'tide', name: 'Закатный пролив',
    trait: 'Классика · Шиканы между монолитами',
    finish, gates, slabs, at, locate, collision, contact,
  },
  ...routes.map(build),
]
