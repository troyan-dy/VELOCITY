// Racing gliders in SI units: kilograms, metres, seconds and newtons.
// Every value feeds the free-flight force model in skimmer.ts. None of
// them refers to a course.
export type GliderId = 'vector' | 'swift' | 'titan'

export interface Glider {
  id: GliderId
  name: string
  trait: string
  // Take-off mass with pilot, kg.
  mass: number
  // Level speed with the rotors at cruise pitch, m/s.
  cruise: number
  // Level speed with the booster lit, m/s.
  topSpeed: number
  // Drag area Cd·A of hull, wings and spray, m².
  dragArea: number
  // Extra drag area of the open air brakes as a fraction of dragArea.
  airbrake: number
  // Rotor thrust gained per m/s below the pitch speed, N·s/m.
  rotor: number
  // Keel side force per m/s of sideslip velocity, N·s/m.
  keel: number
  // Lateral load at which the hull starts to slide, N.
  sideForce: number
  // Share of the keel force that leans back into drag at a slip angle.
  scrub: number
  // Yaw authority and yaw response relative to Vector.
  turn: number
  agility: number
}

export const gliders: Glider[] = [
  {
    id: 'vector', name: 'Вектор', trait: 'Сбалансированный ход',
    mass: 480, cruise: 318/3.6, topSpeed: 478/3.6,
    dragArea: 1.57, airbrake: 1.25, rotor: 311,
    keel: 3024, sideForce: 48000, scrub: .22, turn: 1, agility: 1,
  },
  {
    id: 'swift', name: 'Стриж', trait: 'Быстрый разгон и манёвренность',
    mass: 360, cruise: 300/3.6, topSpeed: 450/3.6,
    dragArea: 1.3, airbrake: 1.4, rotor: 324,
    keel: 2650, sideForce: 37800, scrub: .2, turn: 1.1, agility: 1.2,
  },
  {
    id: 'titan', name: 'Титан', trait: 'Высокая скорость на прямых',
    mass: 760, cruise: 330/3.6, topSpeed: 500/3.6,
    dragArea: 2.05, airbrake: 1, rotor: 380,
    keel: 3800, sideForce: 72200, scrub: .26, turn: .88, agility: .82,
  },
]
