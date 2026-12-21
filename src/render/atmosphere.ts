import type { Vector3, Vector4 } from 'three'
import type { Course } from '../course.ts'

// Named colours shared by the sky, stone, sea and spray passes. GLSL reads
// them as macros over one uniform array, so every pass stays in step.
export const toneNames = [
  'SKY_LOW', 'SKY_HIGH', 'SKY_HOT', 'CIRRUS', 'CLOUD_DARK', 'CLOUD_LIT', 'SILVER', 'SUN_RIM', 'SUN_CORE',
  'ROCK_COOL', 'ROCK_WARM', 'NEAR_COOL', 'NEAR_WARM', 'HAZE', 'HAZE_HOT', 'GLOW',
  'STONE_SHADOW', 'STONE_DARK', 'STONE_LIT', 'STONE_RIM', 'AIR_COOL', 'AIR_WARM', 'STONE_MIST', 'SHADE',
  'WATER_DEEP', 'WATER_CREST', 'REFL_TINT', 'SEA_LIFT', 'SKY_KEY', 'SPARKLE', 'SPARKLE_CORE', 'TRAIL',
  'SEA_SHADE', 'SEA_GLANCE', 'SEA_FOG', 'MIST_COOL', 'MIST_HOT', 'FOAM',
] as const
type Tone = typeof toneNames[number]
type RGB = readonly [number, number, number]

interface Look {
  sun: RGB        // towards the sun or moon, normalized on use
  clear: number
  aurora: number  // strength of the sky ribbons
  gold: number    // raises the reflected-ring threshold over pale warm scenery
  tone: Record<Tone, RGB>
}

// GLOW, SEA_LIFT and SKY_KEY are multipliers or weights; the rest are colours.
const looks: Record<Course['id'], Look> = {
  // The original sunset strait. Every value is the former shader constant.
  tide: { sun: [.337, .181, -1], clear: 0xe88781, aurora: 0, gold: 0, tone: {
    SKY_LOW: [1, .537, .496], SKY_HIGH: [.482, .338, .541], SKY_HOT: [.995, .429, .397],
    CIRRUS: [.856, .365, .394], CLOUD_DARK: [.423, .272, .418], CLOUD_LIT: [.763, .312, .362],
    SILVER: [.348, .177, .063], SUN_RIM: [1, .589, .397], SUN_CORE: [1, .879, .673],
    ROCK_COOL: [.509, .344, .438], ROCK_WARM: [.952, .483, .44], NEAR_COOL: [.391, .292, .384],
    NEAR_WARM: [.758, .376, .409], HAZE: [.787, .458, .512], HAZE_HOT: [1, .593, .487], GLOW: [1, 1, 1],
    STONE_SHADOW: [.088, .151, .166], STONE_DARK: [.2, .096, .099], STONE_LIT: [.966, .379, .201],
    STONE_RIM: [.313, .147, .058], AIR_COOL: [.634, .405, .479], AIR_WARM: [.949, .492, .451],
    STONE_MIST: [.953, .521, .488], SHADE: [.772, .84, .931],
    WATER_DEEP: [.004, .068, .087], WATER_CREST: [.017, .291, .312], REFL_TINT: [.756, .776, .851],
    SEA_LIFT: [1, 1, 1], SKY_KEY: [1, 0, 0], SPARKLE: [1.28, .431, .085], SPARKLE_CORE: [.98, .56, .206],
    TRAIL: [1.743, .487, .084], SEA_SHADE: [.728, .804, .946], SEA_GLANCE: [.504, .386, .421],
    SEA_FOG: [.898, .531, .512], MIST_COOL: [.594, .553, .618], MIST_HOT: [1, .616, .562],
    FOAM: [.836, .827, .812],
  } },
  // Tropical noon: luminous cyan air, turquoise shallows, pale limestone.
  lagoon: { sun: [-.49, .37, -1], clear: 0x9fdcec, aurora: 0, gold: .15, tone: {
    SKY_LOW: [.41, .765, .9], SKY_HIGH: [.016, .27, .61], SKY_HOT: [.51, .77, .98],
    CIRRUS: [.83, .96, 1], CLOUD_DARK: [.665, .85, .91], CLOUD_LIT: [.95, .962, .997],
    SILVER: [.24, .24, .2], SUN_RIM: [1, .97, .86], SUN_CORE: [1, 1, .97],
    ROCK_COOL: [.36, .60, .73], ROCK_WARM: [.64, .79, .79], NEAR_COOL: [.21, .5, .52],
    NEAR_WARM: [.51, .7, .66], HAZE: [.77, .906, .94], HAZE_HOT: [.97, .947, .86], GLOW: [.65, .78, 1],
    STONE_SHADOW: [.34, .46, .48], STONE_DARK: [.6, .56, .47], STONE_LIT: [1, .94, .8],
    STONE_RIM: [.28, .25, .17], AIR_COOL: [.66, .86, .92], AIR_WARM: [.93, .97, .95],
    STONE_MIST: [.88, .97, .99], SHADE: [.8, .91, .98],
    WATER_DEEP: [.01, .24, .3], WATER_CREST: [.06, .68, .66], REFL_TINT: [.8, .9, .95],
    SEA_LIFT: [1, 2, 1.7], SKY_KEY: [.3, .45, .25], SPARKLE: [1.3, 1.22, 1], SPARKLE_CORE: [1, .98, .92],
    TRAIL: [1.5, 1.42, 1.15], SEA_SHADE: [.76, .9, .96], SEA_GLANCE: [.4, .72, .78],
    SEA_FOG: [.74, .91, .95], MIST_COOL: [.8, .9, .92], MIST_HOT: [1, .99, .94], FOAM: [.96, .99, .98],
  } },
  // Amethyst twilight: lavender layers, obsidian walls with golden rims.
  canyon: { sun: [-.42, .06, -1], clear: 0x6b4a8c, aurora: 0, gold: .1, tone: {
    SKY_LOW: [.8, .5, .82], SKY_HIGH: [.19, .09, .36], SKY_HOT: [1, .55, .4],
    CIRRUS: [.62, .38, .72], CLOUD_DARK: [.24, .14, .35], CLOUD_LIT: [.9, .5, .52],
    SILVER: [.44, .24, .05], SUN_RIM: [1, .6, .28], SUN_CORE: [1, .9, .64],
    ROCK_COOL: [.58, .47, .74], ROCK_WARM: [.88, .62, .68], NEAR_COOL: [.3, .2, .4],
    NEAR_WARM: [.64, .38, .5], HAZE: [.74, .56, .86], HAZE_HOT: [1, .7, .6], GLOW: [1.15, 1.05, .9],
    STONE_SHADOW: [.03, .026, .06], STONE_DARK: [.06, .045, .1], STONE_LIT: [.4, .29, .5],
    STONE_RIM: [.78, .46, .12], AIR_COOL: [.5, .38, .66], AIR_WARM: [.94, .62, .58],
    STONE_MIST: [.76, .58, .84], SHADE: [.68, .64, .95],
    WATER_DEEP: [.012, .008, .05], WATER_CREST: [.09, .05, .21], REFL_TINT: [.82, .74, .92],
    SEA_LIFT: [1.5, .8, 1.3], SKY_KEY: [.55, .15, .3], SPARKLE: [1.42, .78, .22], SPARKLE_CORE: [1, .82, .46],
    TRAIL: [1.8, .95, .25], SEA_SHADE: [.7, .68, .96], SEA_GLANCE: [.38, .27, .5],
    SEA_FOG: [.76, .55, .84], MIST_COOL: [.6, .5, .74], MIST_HOT: [1, .72, .56], FOAM: [.86, .8, .92],
  } },
  // Indigo night: metallic moonlight on blue ice under green aurora.
  polar: { sun: [.14, .29, -1], clear: 0x0c1432, aurora: 1, gold: 0, tone: {
    SKY_LOW: [.1, .15, .32], SKY_HIGH: [.012, .018, .07], SKY_HOT: [.19, .27, .495],
    CIRRUS: [.15, .2, .36], CLOUD_DARK: [.035, .045, .11], CLOUD_LIT: [.21, .29, .45],
    SILVER: [.18, .22, .3], SUN_RIM: [.78, .84, .96], SUN_CORE: [.94, .97, 1],
    ROCK_COOL: [.18, .27, .5], ROCK_WARM: [.46, .57, .78], NEAR_COOL: [.08, .13, .3],
    NEAR_WARM: [.3, .4, .62], HAZE: [.13, .19, .37], HAZE_HOT: [.42, .5, .7], GLOW: [.28, .65, 1.94],
    STONE_SHADOW: [.04, .1, .21], STONE_DARK: [.15, .3, .5], STONE_LIT: [.62, .79, .96],
    STONE_RIM: [.28, .48, .62], AIR_COOL: [.09, .14, .3], AIR_WARM: [.3, .38, .57],
    STONE_MIST: [.15, .22, .4], SHADE: [.58, .7, 1],
    WATER_DEEP: [.002, .01, .03], WATER_CREST: [.01, .06, .13], REFL_TINT: [.92, .97, 1.06],
    SEA_LIFT: [1, .8, 1.2], SKY_KEY: [.2, .35, .6], SPARKLE: [.86, .96, 1.2], SPARKLE_CORE: [.95, 1, 1.1],
    TRAIL: [.9, 1.05, 1.3], SEA_SHADE: [.62, .74, 1], SEA_GLANCE: [.07, .1, .21],
    SEA_FOG: [.11, .16, .33], MIST_COOL: [.2, .28, .45], MIST_HOT: [.58, .68, .86], FOAM: [.64, .73, .84],
  } },
}

// Included once per fragment shader. mood = [aurora, gold threshold, daylight, 0].
export const palette = `
  uniform vec3 tone[${toneNames.length}];
  uniform vec4 mood;
${toneNames.map((name, i) => `  #define ${name} tone[${i}]`).join('\n')}
`

interface Palette {
  tone: { value: Vector3[] }
  mood: { value: Vector4 }
  sunDir: { value: Vector3 }
}

// Writes into the shared uniform objects; no material is cloned or recompiled.
export function applyAtmosphere(paint: Palette, id: Course['id']) {
  const look = looks[id] ?? looks.tide
  toneNames.forEach((name, i) => paint.tone.value[i].set(...look.tone[name]))
  paint.mood.value.set(look.aurora, look.gold, id === 'lagoon' ? 1 : 0, 0)
  paint.sunDir.value.set(...look.sun).normalize()
}

export const clearColor = (id: Course['id']) => (looks[id] ?? looks.tide).clear
