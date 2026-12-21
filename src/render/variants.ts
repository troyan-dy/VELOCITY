import {
  abyss, amber, amberLamp, brakeLight, bronze, electric, gunmetal, ivory, lagoon,
  midnight, pearl, red, ruby, saffron, teal, tealLamp, umber, underwing, vermilion,
} from './skin.ts'
import type { Coat } from './skin.ts'

export type AirframeId = 'vector'|'swift'|'titan'

// Paint assignments for the panel layout shared by every airframe.
export interface Livery {
  base: Coat          // upper fuselage and inner wing
  nose: Coat
  blade: Coat         // canopy blades
  deep: Coat          // canopy joint, inner cowl and elevon trailing faces
  accent: Coat        // central cowl
  cowl: [Coat,Coat]   // rear outer cowl, left then right
  band: [Coat,Coat]   // mid wing band and elevons, left then right
  tip: [Coat,Coat]    // trailing wingtip, left then right
  fence: Coat
  under: Coat         // shadowed returns and edges
  glow: Coat          // inset lamps
}

// Wing planform. The root always meets the turbine bay on the same seam.
export interface WingShape {
  span: number
  bulge: number                 // outward bow of the leading edge
  lead: [number,number,number]  // leading edge sweep (a*u + b*u*u)*scale
  trail: [number,number]        // trailing edge sweep a*u + b*u*u
  tip: number                   // tip height
  camber: number
  lift: number                  // raised leading edge at mid-span
  droop: number                 // exponent of the spanwise droop
  edge: number                  // lower skin thickness kept at the tip
  cap: boolean                  // close a blunt tip with an end rib
}

export interface Design {
  id: AirframeId
  livery: Livery
  wing: WingShape
  canopyLamps: boolean
  winglets: boolean
  fins: boolean
}

const designs: Record<AirframeId,Design> = {
  vector: {
    id:'vector',
    livery:{
      base:ivory, nose:red, blade:ivory, deep:ruby, accent:red,
      cowl:[ivory,red], band:[ivory,red], tip:[ivory,ruby],
      fence:vermilion, under:underwing, glow:brakeLight,
    },
    wing:{
      span:1.826, bulge:.09, lead:[.912,.088,3.58], trail:[.711,.396],
      tip:-.328, camber:.061, lift:.088, droop:1.268, edge:.005, cap:false,
    },
    canopyLamps:false, winglets:false, fins:false,
  },
  // Agile sport glider: cranked fighter sweep and tall blade winglets.
  swift: {
    id:'swift',
    livery:{
      base:pearl, nose:midnight, blade:midnight, deep:lagoon, accent:teal,
      cowl:[pearl,pearl], band:[teal,teal], tip:[midnight,midnight],
      fence:electric, under:abyss, glow:tealLamp,
    },
    wing:{
      span:1.7, bulge:.05, lead:[3.25,-.76,1], trail:[.62,.36],
      tip:-.21, camber:.055, lift:.07, droop:1.15, edge:.012, cap:true,
    },
    canopyLamps:true, winglets:true, fins:false,
  },
  // Heavy fast glider: broad clipped wing, stepped shoulders, twin fins.
  titan: {
    id:'titan',
    livery:{
      base:gunmetal, nose:amber, blade:gunmetal, deep:bronze, accent:amber,
      cowl:[gunmetal,gunmetal], band:[amber,amber], tip:[bronze,bronze],
      fence:saffron, under:umber, glow:amberLamp,
    },
    wing:{
      span:1.78, bulge:.085, lead:[1.24,.19,1], trail:[.55,.445],
      tip:-.049, camber:.078, lift:.112, droop:.79, edge:.058, cap:true,
    },
    canopyLamps:false, winglets:false, fins:true,
  },
}

export const airframes = Object.keys(designs) as AirframeId[]

export function design(id: AirframeId = 'vector'): Design {
  if (!Object.prototype.hasOwnProperty.call(designs,id)) {
    throw new RangeError(`Unknown airframe: ${String(id)}`)
  }
  return designs[id]
}
