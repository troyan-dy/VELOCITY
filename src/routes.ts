// Charts for the additional courses. Each route is plain data plus a scenery
// recipe; course.ts turns it into a playable Course. Headings are
// [station m, heading°] keys and gates are [station m, lateral m, radius m].

export interface Kit {
  at(s: number, side?: number): { x: number; z: number; yaw: number }
  stone(x: number, z: number, w: number, d: number, h: number, yaw: number, lean: number,
    pitch?: number, y?: number): void
  lintel(s: number, flank: number, width: number, depth: number, h: number, level: number,
    grade: number, sweep?: number): void
  clear(x: number, z: number, margin: number): boolean
  rng(): number
}

export interface Route {
  id: 'lagoon' | 'canyon' | 'polar'
  name: string
  trait: string
  finish: number
  seed: number
  headings: number[][]
  gates: number[][]
  scenery(kit: Kit): void
}

// Places a submerged stone only if its whole footprint keeps `gap` metres of
// open water to every guide station, which keeps lines and gates clear.
function rock(kit: Kit, s: number, side: number, gap: number, w: number, d: number,
  h: number, yaw: number, lean: number, pitch = 0) {
  const p = kit.at(s, side)
  if (kit.clear(p.x, p.z, gap + Math.hypot(w, d) / 2)) kit.stone(p.x, p.z, w, d, h, yaw, lean, pitch)
}

// A natural arch: piers stand `span` metres either side of the guide and the
// lintel floats high above the water, so only the piers are solid.
function arch(kit: Kit, s: number, span: number, level: number, depth = 14) {
  for (const sign of [-1, 1]) {
    const p = kit.at(s, sign * span)
    kit.stone(p.x, p.z, 12, depth + 4, level + 10, -p.yaw, -sign * .05)
  }
  kit.lintel(s, 0, span * 2 + 12, depth, 7, level, .02)
}

const lagoon: Route = {
  id: 'lagoon',
  name: 'Лазурные рифы',
  trait: 'Спринт · Плавные повороты',
  finish: 3480,
  seed: 2203,
  headings: [
    [0, 0], [240, 0], [620, 32], [900, 32], [1380, -28], [1620, -28],
    [2140, 24], [2400, 24], [2800, -8], [3200, -8], [3500, 6], [4200, 6],
  ],
  gates: [
    [250, 0, 22], [520, 6, 21], [780, 4, 21], [1040, -3, 21], [1290, -8, 20],
    [1540, -6, 20], [1800, 2, 20], [2060, 8, 20], [2320, 5, 21], [2580, -2, 21],
    [2840, -6, 21], [3100, -3, 21], [3300, 2, 21], [3480, 0, 24],
  ],
  scenery(kit) {
    const { at, stone, rng } = kit
    // A coral arch closes the long left sweep; a lone stack marks the last bend.
    arch(kit, 1665, 40, 30)
    const stack = at(2950, 66)
    stone(stack.x, stack.z, 15, 15, 120, .4, -.06, .02)
    for (const sign of [-1, 1]) {
      const post = at(3520, sign * 46)
      stone(post.x, post.z, 12, 12, 64, -post.yaw, -sign * .08)
      // Low skerries break the surface near the line but leave wide water.
      for (let s = 260; s < 3800; s += 60 + rng() * 70) {
        const w = 9 + rng() * 20
        rock(kit, s, sign * (42 + rng() * 70), 38, w, w * (.45 + rng() * .6), 8 + rng() * 10,
          rng() * 3, -sign * rng() * .1)
        if (rng() < .35) rock(kit, s + 20, sign * (60 + rng() * 60), 38, 6 + rng() * 8,
          5 + rng() * 8, 7 + rng() * 5, rng() * 3, 0)
      }
      // Distant islands keep the horizon readable on a short course.
      for (let s = 0; s < 3860; s += 130 + rng() * 150) {
        const w = 30 + rng() * 60
        rock(kit, s, sign * (170 + rng() * 380), 70, w, w * (.5 + rng() * .5), 24 + rng() * 60,
          rng() * 3, -sign * (.04 + rng() * .16), .04)
      }
    }
  },
}

const canyon: Route = {
  id: 'canyon',
  name: 'Стеклянный каньон',
  trait: 'Слалом · Узкие ворота',
  finish: 4560,
  seed: 7741,
  headings: [
    [0, 0], [210, 0], [380, 26], [450, 26], [640, -10], [720, -10],
    [910, 24], [980, 24], [1170, -12], [1250, -12], [1440, 22], [1540, 22],
    [1840, -24], [2000, -24], [2190, 10], [2260, 10], [2450, -24], [2530, -24],
    [2720, 8], [2800, 8], [3240, 36], [3420, 36], [3610, 2], [3690, 2],
    [3880, -30], [3960, -30], [4200, 0], [5200, 0],
  ],
  gates: [
    [300, 6, 16], [550, -7, 15], [815, 7, 15], [1075, -7, 15], [1345, 7, 15],
    [1520, 2, 15], [1690, -8, 15], [1900, -3, 15], [2095, 7, 15], [2355, -7, 15],
    [2625, 7, 15], [2800, 0, 13], [2960, 0, 13], [3120, 1, 13], [3280, 2, 14],
    [3515, -7, 15], [3785, -7, 15], [3960, -3, 15], [4120, 6, 15], [4330, 0, 16],
    [4560, 0, 20],
  ],
  scenery(kit) {
    const { at, stone, lintel, rng } = kit
    // Sentinels close the learning straight; arches span three of the bends.
    for (const sign of [-1, 1]) {
      const p = at(170, sign * 46)
      stone(p.x, p.z, 14, 18, 150, -p.yaw, -sign * .1)
    }
    arch(kit, 945, 30, 34)
    arch(kit, 2225, 29, 30)
    arch(kit, 3330, 34, 46, 18)
    // The glass gallery: slender staggered pillars lean in and nearly close
    // overhead, while the sea-level gap stays wider than its 13 m gates.
    for (let s = 2790, k = 0; s < 3240; s += 34 + rng() * 14, ++k) {
      for (const sign of [-1, 1]) {
        const p = at(s + sign * 9, sign * (25 + rng() * 4 + (k % 2) * 3))
        stone(p.x, p.z, 8 + rng() * 3, 9 + rng() * 5, 110 + rng() * 70,
          -p.yaw + rng() * .16 - .08, -sign * (.08 + rng() * .04), rng() * .06 - .03)
      }
    }
    for (const [s, level] of [[2880, 84], [3010, 96], [3150, 72]]) lintel(s, 0, 46, 7, 5, level, .04, .05)
    for (const sign of [-1, 1]) {
      // Sheer walls follow every S-bend outside the flight corridor.
      for (let s = 120; s < 4900; s += 36 + rng() * 48) {
        if (s > 2760 && s < 3260) continue
        const w = 9 + rng() * 18, d = 12 + rng() * 26
        rock(kit, s, sign * (40 + rng() * 34 + Math.hypot(w, d) / 2), 31, w, d, 70 + rng() * 120,
          -at(s).yaw + rng() * .6 - .3, -sign * (.05 + rng() * .18), rng() * .1 - .05)
      }
      // A high rim of massive blocks closes the canyon skyline.
      for (let s = 0; s < 4950; s += 80 + rng() * 80) {
        const w = 30 + rng() * 50
        rock(kit, s, sign * (110 + rng() * 220), 80, w, w * (.6 + rng() * .6), 120 + rng() * 140,
          rng() * 3, -sign * (.1 + rng() * .2), .05)
      }
    }
  },
}

const polar: Route = {
  id: 'polar',
  name: 'Полярный фронт',
  trait: 'Марафон · Затяжные виражи',
  finish: 7620,
  seed: 9157,
  headings: [
    [0, 0], [260, 0], [760, 45], [1100, 45], [1700, -20], [2000, -20],
    [2700, 55], [3000, 55], [3700, -15], [4100, -15], [4500, 20], [4750, 20],
    [5150, -25], [5400, -25], [5800, 10], [6000, 10], [6800, 62], [7000, 62],
    [7500, 40], [8600, 40],
  ],
  gates: [
    [280, 0, 20], [560, 6, 19], [840, 8, 19], [1100, 2, 19], [1380, -7, 19],
    [1660, -8, 19], [1930, -2, 19], [2200, 6, 18], [2470, 9, 18], [2740, 4, 18],
    [3010, -2, 18], [3290, -8, 18], [3570, -8, 18], [3850, -2, 18], [4080, 0, 17],
    [4300, 6, 17], [4520, 3, 17], [4740, -2, 17], [4950, -6, 17], [5170, -3, 17],
    [5390, 0, 17], [5600, 5, 17], [5820, 2, 18], [6080, 4, 18], [6340, 8, 18],
    [6600, 8, 18], [6860, 3, 18], [7110, -4, 19], [7370, -5, 19], [7620, 0, 24],
  ],
  scenery(kit) {
    const { at, stone, rng } = kit
    // Ice Gate over the first great sweep.
    arch(kit, 1240, 44, 52, 20)
    // Floating islands drift high above the second section.
    for (let s = 1950; s < 4000; s += 150 + rng() * 110) {
      const side = rng() * 300 - 150, level = 44 + rng() * 70
      for (let k = 0, n = 3 + Math.floor(rng() * 4); k < n; ++k) {
        const p = at(s + rng() * 60 - 30, side + rng() * 70 - 35)
        stone(p.x, p.z, 10 + rng() * 30, 10 + rng() * 26, 12 + rng() * 34,
          rng() * 3, rng() * .4 - .2, rng() * .3 - .15, level + k * 9 + rng() * 20)
      }
    }
    for (const sign of [-1, 1]) {
      // Twin monoliths stand 50 m past the flag.
      const post = at(7670, sign * 54)
      stone(post.x, post.z, 18, 18, 260, -post.yaw, -sign * .06)
      // Towering islands frame the opening sweeps.
      for (let s = 300; s < 1900; s += 110 + rng() * 90) {
        const w = 40 + rng() * 50
        rock(kit, s, sign * (80 + rng() * 160), 46, w, w * (.7 + rng() * .5), 160 + rng() * 140,
          rng() * 3, -sign * (.06 + rng() * .14), .03)
      }
      // Leaning spires anchor the floating section.
      for (let s = 1950; s < 4000; s += 140 + rng() * 120) {
        const w = 16 + rng() * 20
        rock(kit, s, sign * (70 + rng() * 120), 40, w, 16 + rng() * 20, 140 + rng() * 160,
          rng() * 3, -sign * (.15 + rng() * .25), .05)
      }
      // Pressure ridges: dense low ice demands precision late in the race.
      for (let s = 4000; s < 5800; s += 26 + rng() * 30) {
        rock(kit, s, sign * (34 + rng() * 60), 30, 6 + rng() * 14, 5 + rng() * 12, 8 + rng() * 14,
          rng() * 3, -sign * rng() * .08, rng() * .08 - .04)
      }
      // Aurora run: needle towers line the long final arc.
      for (let s = 5850; s < 7900; s += 90 + rng() * 70) {
        rock(kit, s, sign * (52 + rng() * 50), 36, 10 + rng() * 8, 10 + rng() * 8, 160 + rng() * 150,
          rng() * 3, -sign * (.04 + rng() * .08))
      }
      for (let s = 0; s < 8000; s += 160 + rng() * 160) {
        const w = 60 + rng() * 90
        rock(kit, s, sign * (260 + rng() * 420), 120, w, w * (.6 + rng() * .5), 90 + rng() * 200,
          rng() * 3, -sign * (.05 + rng() * .2), .04)
      }
    }
  },
}

export const routes: Route[] = [lagoon, canyon, polar]
