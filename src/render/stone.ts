import * as T from 'three'
import { mix, random, slabs } from '../course.ts'
import type { Slab } from '../course.ts'
import type { Paint } from './maps.ts'
import { atmosphere } from './sky.ts'
import { inSunlight } from './sunlight.ts'

interface Batch {
  pos: number[]
  uv: number[]
  detail: number[]
}
type Corner = [number, number, number, number, number, number]

function append(batch: Batch, slab: Slab) {
  const { w, h, d, x, y, z, lean, pitch, yaw, seed } = slab
  const fw = w / 2, fd = d / 2, rng = random(seed * 17671)
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const bevel = Math.min(1.46, 0.039 * (fw + fd))
  const sx = (rng() - 0.5) * 0.74, sz = (rng() - 0.5) * 0.69
  const sides = [
    [-fw + bevel, fd], [fw - bevel, fd], [fw, fd - bevel],
    [fw, -fd + bevel], [fw - bevel, -fd], [-fw + bevel, -fd],
    [-fw, -fd + bevel], [-fw, fd - bevel],
  ]
  function face(a: Corner, b: Corner, c: Corner) {
    for (const p of [a, b, c]) {
      batch.pos.push(p[0], p[1], p[2])
      batch.uv.push(p[3], p[4])
      batch.detail.push(p[5], seed)
    }
  }
  function point(u: number, v: number, t: number, along: number, edge: number): Corner {
    const top = h + sx * u + sz * v
    const rise = t * top + (y > 0 ? (1 - t) * (v * .33 - u * .59) : 0)
    return [x + c * u + s * v + rise * lean, y + rise, z + c * v - s * u + rise * pitch,
      along, rise, edge]
  }

  const rows = Math.ceil(h / (seed < 58 ? 3.2 : 8))
  const corners = sides.map(([u, v]) => Array.from({length: rows + 1}, (_, row) => {
    const chip = rng() < 0.18 ? 0.8 : 0.13
    return [u - Math.sign(u) * rng() * chip, v - Math.sign(v) * rng() * chip, row / rows]
  }))

  for (let i = 0; i < sides.length; ++i) {
    const j = (i + 1) % sides.length
    const length = Math.hypot(sides[i][0] - sides[j][0], sides[i][1] - sides[j][1])
    const cols = Math.max(1, Math.ceil(length / (seed < 58 ? 4 : 9)))
    let prev: Corner[] = []
    for (let row = 0; row <= rows; ++row) {
      const strip = []
      const a = corners[i][row], b = corners[j][row]
      for (let col = 0; col <= cols; ++col) {
        const f = col / cols
        const err = col === 0 || col === cols ? 0 : (rng() - 0.5) * 0.18
        const u = mix(a[0], b[0], f) + err, v = mix(a[1], b[1], f) - err
        strip.push(point(u, v, row / rows, f * length, i % 2 ? 0.38 : Math.min(f, 1 - f) * length))
        if (row && col) {
          face(prev[col - 1], prev[col], strip[col - 1])
          face(prev[col], strip[col], strip[col - 1])
        }
        if (col && (row === rows || !row)) {
          const center = point(0, 0, row / rows, 0, 5)
          if (row) face(strip[col - 1], strip[col], center)
          else face(strip[col], strip[col - 1], center)
        }
      }
      prev = strip
    }
  }
}

export function makeStones(paint: Paint) {
  const group = new T.Group()
  const material = new T.ShaderMaterial({
    uniforms: paint,
    vertexShader: `
      attribute vec2 detail;
      varying vec3 world, nrm;
      varying vec4 data;
      void main() {
        world = position;
        nrm = normal;
        data = vec4(uv, detail);
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      ${atmosphere}
      ${inSunlight}
      varying vec3 world, nrm;
      varying vec4 data;
      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
        p3 += dot(p3, p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      void main() {
        if(world.y < -.35) discard;
        vec3 v = cameraPosition-world;
        float dist = length(v);
        v /= dist;
        vec3 n = normalize(nrm);
        vec2 st = data.xy + data.w * vec2(5.173,.327);
        st.x += st.y*.034;
        vec4 mass = texture2D(noiseMap, st * vec2(.022,.016));
        vec4 grit = texture2D(noiseMap, st * vec2(.164,.126));
        vec4 rust = texture2D(noiseMap, st * vec2(.055,.041) + .418);
        // Fractured masonry. Slightly meandering joints and exposed bright lips.
        vec2 p = st * vec2(.182,.157) + .024*(rust.rr-.5) + .008*(grit.rg-.5);
        float b = hash(floor(p));
        vec2 grid = abs(fract(p + .5)-.5);
        float e = min(grid.x,grid.y);
        float line = 1.-smoothstep(.004, .011+.25*fwidth(e),e);
        float lip = smoothstep(.003,.012,e)*(1.-smoothstep(.014,.022,e));
        float vein = smoothstep(.038,.077, abs(mass.r-.305)+.014*grit.r);
        float layer = hash(vec2(floor(st.y*1.24),data.w));
        float crust = .36*mass.r + .38*rust.g + .32*grit.r + .17*grit.g + .1*layer;
        float pits = smoothstep(.51,.89,crust + .21*b);
        float patina = smoothstep(.38,.72,mass.g*.6 + rust.r*.4);
        float bounce = smoothstep(.34,.88,-n.x) * (.034+.345*exp(-abs(world.y-17.)*.079));
        float shine = dot(n,sunDir) + (crust-.67)*.227 + .059*(mass.g-.5) + bounce;
        float light = smoothstep(-.104,.591,shine);
        // A multisample fragment can interpolate just outside a thin bevel.
        // Do not let a negative edge distance produce a white sparkle.
        float edge = exp(-2.2*max(0.,data.z));
        vec3 shadow = vec3(.085,.148,.172) + vec3(.039,.032,.024)*b;
        shadow += vec3(.042,.044,.036) * (crust-.55)*1.6;
        shadow += vec3(.032,.025,.018) * (pits*patina + lip);
        float polish = pow(max(0.,dot(reflect(-v,n),sunDir)),8.);
        float rough = clamp(1.07*crust + .25*b + .22*patina - .39,0.,1.25);
        vec3 lit = mix(vec3(.226,.106,.096),vec3(.995,.411,.229), rough);
        lit += vec3(.355,.235,.122) * pow(pits,3.) * (.31+patina+polish);
        lit += vec3(.24,.134,.07) * lip;
        float exposure = exposureAt(world+n*1.382);
        vec3 col = mix(shadow, lit, light*(.39+.61*exposure));
        col *= (.78+.22*vein) * (1.-.64*line) * (.8+.2*smoothstep(.15,.55,crust));
        col += vec3(.35,.168,.061) * edge * (.11+.77*light) * (.25+grit.r);
        col += vec3(.087,.043,.027) * smoothstep(.84,1.,crust + .16*b);
        col += vec3(.31,.142,.046)*smoothstep(.77,1.04,crust + .113*mass.r)*
               smoothstep(-.095,.197,shine)*(.26+.74*grit.b);
        col *= mix(vec3(.788,.834,.94),vec3(1.),exposure);

        float warm = pow(max(dot(-v,sunDir),0.),6.);
        float haze = 1. - exp(-pow(max(dist - 82.,0.)*.00423,1.14));
        vec3 air = mix(vec3(.634,.405,.479),vec3(.949,.492,.451),warm);
        float mist = exp(-max(0.,world.y)*.116) * smoothstep(52.,227.,dist);
        col = mix(col, air, haze*.94);
        col = mix(col, vec3(.953,.521,.488),mist*.48);
        float dissolve = smoothstep(440.,775.,dist);
        if (dissolve >= 1.) discard;
        if (dissolve > 0.) col = mix(col,atmosphere(-v),dissolve);
        gl_FragColor = vec4(col,1.);
      }
    `,
  })
  // Batch by world sector so the rear and distant ruins can be culled cheaply.
  const sectors = new Map<number, Batch>()
  for (const slab of slabs) {
    const id = Math.floor(slab.z / 300) * 100 + Math.floor(slab.x / 380)
    if (!sectors.has(id)) sectors.set(id, {pos: [], uv: [], detail: []})
    append(sectors.get(id)!, slab)
  }
  for (const b of sectors.values()) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(b.pos,3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(b.uv,2))
    geo.setAttribute('detail', new T.Float32BufferAttribute(b.detail,2))
    geo.computeVertexNormals()
    group.add(new T.Mesh(geo,material))
  }
  return group
}
