import * as T from 'three'
import { mix, random, slabs as tide, smooth } from '../course.ts'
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
  const bevel = Math.min(1.46, 0.032 * (fw + fd))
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
    const broken = seed>56 && seed%4===0 && slab.grade===undefined
    const notch = broken ? Math.min(h*.26,fw*.945)*smooth((Math.abs(u-.27*v)/fw-.54)*2.1) : 0
    const top = h + sx * u + sz * v - notch
    const rise = slab.grade===undefined ? t*top+(y>0 ? (1-t)*(v*.194-u*.534) : 0) :
      t*h+slab.grade*u+.047*v
    if (broken && t>.76) {
      u -= Math.sign(u)*notch*.23*smooth((t-.76)/.24)
      v *= 1.-.065*smooth((t-.76)/.24)
    }
    return [x + c * u + s * v + rise * lean, y + rise, z + c * v - s * u + rise * pitch,
      along, rise, edge]
  }

  const rows = Math.ceil(h / (seed < 58 ? 2.67 : 7))
  const corners = sides.map(([u, v]) => Array.from({length: rows + 1}, (_, row) => {
    const chip = rng() < 0.19 ? Math.min(.123*fw,seed<56 ? .82 : 1.42) : .162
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

export function stoneMaterial(paint: Paint) {
  return new T.ShaderMaterial({
    uniforms: paint,
    vertexShader: `
      attribute vec2 detail;
      centroid varying vec3 world, nrm;
      centroid varying vec4 data;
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
      centroid varying vec3 world, nrm;
      centroid varying vec4 data;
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
        // Weathered joints in the original construction. Filter cracks and
        // narrow copper lips by their projected width to avoid shimmering.
        vec4 bands = texture2D(noiseMap, st*vec2(.018,.056)+.017*mass.r);
        vec2 p = st*vec2(.174,.169)+.016*(rust.rr-.5)+.011*(grit.rg-.5);
        vec2 cell = floor(p);
        float b = hash(cell);
        float family = hash(floor(p*vec2(.39,.237))+.621);
        vec2 grid = fract(p+.5)-.5;
        float e = min(abs(grid.x),abs(grid.y));
        float pixel = .49*max(length(fwidth(p)),.0001);
        float loss = smoothstep(.389,.828,.78*rust.g+.37*mass.r);
        float cut = .0054+.013*loss;
        float line = 1.-smoothstep(cut-pixel,cut+pixel,e);
        line *= min(1.,.017/pixel);
        float lip = 1.-smoothstep(.005-pixel,.012+pixel,abs(e-cut-.012));
        lip *= min(1.,.015/pixel);
        float fissure = 1.-smoothstep(.002,.016,abs(mass.r-.337+grit.r*.047));
        float weathered = .47+.53*smoothstep(.15,.55,bands.g);
        float layer = hash(vec2(floor(st.y*1.24),data.w));
        float crust = .31*mass.r+.31*rust.g+.26*grit.r+.18*grit.g+.1*layer+.14*bands.r;
        float pits = smoothstep(.574,.897,crust+.17*b);
        float patina = smoothstep(.41,.73,mass.g*.6+rust.r*.4);
        float wet = 1.-smoothstep(.26,3.8+rust.r*3.,world.y);
        float bounce = smoothstep(.34,.88,-n.x)*(.077+.326*exp(-abs(world.y-17.)*.079));
        float waterBounce = max(0.,-n.y)*max(0.,n.x)*.472;
        float shine = dot(n,sunDir)+(crust-.67)*.203+.077*(mass.g-.5)+bounce+waterBounce;
        float light = smoothstep(-.095,.568,shine);
        float edge = exp(-1.62*max(0.,data.z));
        vec3 shadow = STONE_SHADOW+vec3(.042,.039,.037)*b;
        shadow += vec3(.058,.061,.063)*(crust-.47)*1.57;
        shadow += vec3(.028,.031,.024)*(pits*patina+lip+family*.47);
        float polish = pow(max(0.,dot(reflect(-v,n),sunDir)),8.);
        float rough = clamp(1.09*crust+.32*b+.125*patina+.17*family-.48,0.,1.24);
        vec3 lit = mix(STONE_DARK,STONE_LIT,rough);
        lit += vec3(.27,.214,.137)*GLOW*pits*pits*(.33+patina+polish);
        lit += vec3(.203,.09,.054)*GLOW*lip;
        float exposure = exposureAt(world+n*1.382);
        vec3 col = mix(shadow,lit,light*(.287+.713*exposure));
        col *= (1.-.236*fissure)*(1.-.788*line*weathered)*(.793+.207*smoothstep(.176,.527,crust));
        col *= mix(.828,1.08,smoothstep(.18,.75,bands.r+.21*family));
        col += STONE_RIM*edge*(.082+.72*light)*(.21+grit.r);
        col += vec3(.111,.078,.057)*GLOW*smoothstep(.806,1.027,crust+.16*b);
        col += vec3(.34,.186,.08)*GLOW*smoothstep(.719,.958,crust+.103*mass.r)*
               smoothstep(-.124,.225,shine)*(.26+.74*grit.b);
        col *= mix(SHADE,vec3(1.),exposure);
        // Dark waterline and isolated damp, light-catching flakes.
        col *= mix(vec3(1.),vec3(.718,.814,.92),wet);
        col += vec3(.078,.132,.136)*wet*edge;
        float salt = smoothstep(.71,.91,.72*rust.r+.33*grit.g);
        col += vec3(.124,.131,.118)*salt*(.53+.47*wet);

        float warm = pow(max(dot(-v,sunDir),0.),6.);
        float haze = 1. - exp(-pow(max(dist - 82.,0.)*.00423,1.14));
        vec3 air = mix(AIR_COOL,AIR_WARM,warm);
        float mist = exp(-max(0.,world.y)*.116) * smoothstep(52.,227.,dist);
        col = mix(col, air, haze*.94);
        col = mix(col, STONE_MIST,mist*.48);
        float dissolve = smoothstep(440.,775.,dist);
        if (dissolve >= 1.) discard;
        if (dissolve > 0.) col = mix(col,atmosphere(-v),dissolve);
        gl_FragColor = vec4(col,1.);
      }
    `,
  })
}

// Batch by world sector so the rear and distant ruins can be culled cheaply.
export function stoneSectors(slabs: Slab[]) {
  const sectors = new Map<number, Batch>()
  for (const slab of slabs) {
    const id = Math.floor(slab.z / 300) * 100 + Math.floor(slab.x / 380)
    if (!sectors.has(id)) sectors.set(id, {pos: [], uv: [], detail: []})
    append(sectors.get(id)!, slab)
  }
  return [...sectors.values()].map(b => {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(b.pos,3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(b.uv,2))
    geo.setAttribute('detail', new T.Float32BufferAttribute(b.detail,2))
    geo.computeVertexNormals()
    return geo
  })
}

// The strait is the default chart, so makeStones(paint) keeps working.
export function makeStones(paint: Paint, slabs: Slab[] = tide, material = stoneMaterial(paint)) {
  const group = new T.Group()
  for (const geo of stoneSectors(slabs)) group.add(new T.Mesh(geo, material))
  return group
}
