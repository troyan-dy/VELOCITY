import * as T from 'three'
import { clamp, random, smooth } from '../course.ts'
import { applyAtmosphere, toneNames } from './atmosphere.ts'

function texture(data: Uint8Array, size: number) {
  const map = new T.DataTexture(data, size, size, T.RGBAFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Per-channel, tileable value noise. Use mip chains on all high frequency maps.
export function makeNoise() {
  const size = 512, rng = random(437224)
  const data = new Uint8Array(size ** 2 * 4)
  const layers = [4, 8, 16, 32, 64, 128, 256, 512].map(scale => {
    const field = new Float32Array(scale ** 2).map(() => rng() - 0.5)
    const result = new Float32Array(size ** 2)
    for (let y = 0; y < size; ++y) {
      const row = y * scale / size, iy = Math.floor(row), v = smooth(row - iy)
      const r0 = iy * scale, r1 = ((iy + 1) % scale) * scale
      for (let x = 0; x < size; ++x) {
        const col = x * scale / size, ix = Math.floor(col), u = smooth(col - ix)
        const jx = (ix + 1) % scale
        result[y * size + x] = (1 - v) * ((1 - u) * field[r0 + ix] + u * field[r0 + jx])
              + v * ((1 - u) * field[r1 + ix] + u * field[r1 + jx])
      }
    }
    return result
  })
  for (let k = 0; k < size ** 2; k++) {
    function blend(first: number, falloff: number) {
      let value = 0
      for (let i = 7; i >= first; i--) value = value * falloff + layers[i][k]
      return 255 * clamp(0.5 + value * 0.72)
    }
    data[4 * k] = blend(1, 0.56)
    data[4 * k + 1] = blend(4, 0.68)
    data[4 * k + 2] = 255 * (0.5 + layers[7][k])
    data[4 * k + 3] = 255 * (0.5 + layers[2][k])
  }
  return texture(data, size)
}

// A periodic wave spectrum. Each component has an integer wave vector,
// so the sampled height field and both partial derivatives meet at the edges.
export function makeSea() {
  const size = 512, rng = random(8402)
  const data = new Uint8Array(size ** 2 * 4)
  const field = new Float32Array(size ** 2)
  const sin = new Float32Array(size).map((_, i) => Math.sin(i / size * Math.PI * 2))
  for (let i = 0; i < 68; i++) {
    const freq = 5 * Math.pow(18, i / 68)
    const a = (rng() - 0.5) * (i % 3 === 0 ? 3.8 : 1.36) + 0.19
    const kx = Math.round(Math.sin(a) * freq), ky = Math.round(Math.cos(a) * freq)
    const amp = (0.55 + rng() * 0.45) / Math.pow(freq, 0.99)
    const phase = Math.floor(rng() * size)
    for (let y = 0, k = 0; y < size; ++y) {
      let u = phase + y * ky
      for (let x = 0; x < size; ++x, ++k) {
        field[k] += amp * sin[u & 511]
        u += kx
      }
    }
  }
  for (let y = 0, k = 0; y < size; ++y) {
    for (let x = 0; x < size; ++x, ++k) {
      const dx = field[y * size + ((x + 1) & 511)] - field[y * size + ((x - 1) & 511)]
      const dz = field[(k + size) & (size ** 2 - 1)] - field[(k - size) & (size ** 2 - 1)]
      data[k * 4] = clamp(0.5 + dx * 3.9) * 255
      data[k * 4 + 1] = clamp(0.5 + dz * 2.65) * 255
      data[k * 4 + 2] = clamp(0.5 + field[k] * 0.51) * 255
      data[k * 4 + 3] = 255
    }
  }
  return texture(data, size)
}

export function paint() {
  const uniforms = {
    noiseMap: {value: makeNoise()},
    sunDir: {value: new T.Vector3(0.337, 0.181, -1).normalize()},
    // Course palette shared by every pass, see atmosphere.ts.
    tone: {value: toneNames.map(() => new T.Vector3())},
    mood: {value: new T.Vector4()},
    nozzles: {value:[new T.Vector4(),new T.Vector4()]},
    clouds: {value:null as T.Texture|null},
    sunDepth: {value:null as T.DepthTexture|null},
    sunMatrix: {value:new T.Matrix4()},
    archPose: {value:new T.Vector4()},
    archRadius: {value:0},
    clock: {value: 0},
  }
  applyAtmosphere(uniforms, 'tide')
  return uniforms
}
export type Paint = ReturnType<typeof paint>
