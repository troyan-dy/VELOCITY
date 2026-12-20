import * as T from 'three'
import { mix } from '../course.ts'
import type { Paint } from './maps.ts'

type V = [number, number, number]
type Finish = [number, number, number, number]
const porcelain: Finish = [.917, .804, .758, .42]
const red: Finish = [.674, .071, .07, .42]
const vermilion: Finish = [.922, .156, .063, .38]
const carbon: Finish = [.068, .075, .096, .69]
const shadow: Finish = [.026, .021, .034, .9]
const titanium: Finish = [.222, .231, .244, .26]
const alloy: Finish = [.443, .376, .318, .24]
const glass: Finish = [.018, .078, .097, .12]
const rib: Finish = [.115, .127, .133, .4]
const liner: Finish = [.346, .031, .027, .61]

const lerp = (a: V, b: V, u: number): V => [mix(a[0], b[0], u), mix(a[1], b[1], u), mix(a[2], b[2], u)]

// Hard-surface construction. Slightly inset, bevelled plate edges leave real
// panel gaps above a continuous darker structural skin.
class Hull {
  positions: number[] = []
  paint: number[] = []

  tri(a: V, b: V, c: V, finish: Finish) {
    this.positions.push(...a, ...b, ...c)
    for (let k = 0; k < 3; k++) this.paint.push(...finish)
  }
  quad(a: V,b: V,c: V,d: V,f: Finish) {
    this.tri(a,b,c,f)
    this.tri(c,d,a,f)
  }
  plate(vertices: V[], color: Finish, rise = .015, gap = .008) {
    const center: V = [0,0,0]
    for (const p of vertices) for (let i = 0; i < 3; ++i) center[i] += p[i] / vertices.length
    const base = vertices.map(p => lerp(p, center, gap))
    const top = base.map(p => {
      const t = lerp(p,center,.023)
      t[1] += rise
      return t
    })
    for (let i = 0; i < top.length; ++i) {
      const j = (i + 1) % top.length
      this.quad(base[i],base[j],top[j],top[i],color)
      if (i > 0 && j) this.tri(top[0],top[i],top[j],color)
    }
  }

  // Axial contour of the nacelle, nozzle bell and recessed metal liner.
  lathe(x: number, y: number, profile: [number, number, Finish][], segments = 48) {
    for(let i = 1; i < profile.length; ++i) {
      const [za,ra] = profile[i-1], [zb,rb,mat] = profile[i]
      const point = (z: number, r: number, a: number): V =>
        [x + r * Math.cos(a), y + r * Math.sin(a), z]
      for(let j = 0; j < segments; ++j) {
        const a = j / segments * 2 * Math.PI, b = (j+1) / segments * 2 * Math.PI
        this.quad(point(za,ra,a),point(za,ra,b),point(zb,rb,b),point(zb,rb,a),mat)
      }
    }
  }
  done() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('enamel', new T.Float32BufferAttribute(this.paint,4))
    g.computeVertexNormals()
    return g
  }
}

function spine(mesh: Hull, sign: number) {
  // z, half width, summit, skirt
  const stations = [
    [-4.62,.075,.274,.14], [-4.09,.131,.362,.12], [-2.84,.177,.383,.017],
    [-2.06,.199,.394,-.04], [-.13,.263,.421,-.111],
    [1.73,.311,.392,-.084], [2.78,.342,.314,-.016],
  ]
  function contour([z,w,h,b]: number[]): V[] {
    return [[0,h+.012,z],[w*.32*sign,h,z],[w*.45*sign,h-.029,z],[w*sign,b,z],
      [w*.54*sign,b-.096,z],[0,b-.148,z]]
  }
  for (let i = 1; i < stations.length; ++i) {
    const a = contour(stations[i-1]), b = contour(stations[i])
    for (let j = 0; j < a.length-1; ++j) {
      const face = [a[j],a[j+1],b[j+1],b[j]]
      mesh.quad(face[0],face[1],face[2],face[3],j < 3 ? alloy : carbon)
      if (j < 3) mesh.plate(face, i < 3 ? (j === 0 ? vermilion : red) : porcelain,.006,.003)
    }
  }
  const end = contour(stations[stations.length-1])
  for (let j = 0; j < end.length-1; j++) mesh.tri(end[j],end[j+1],[0,.12,2.781],carbon)
  mesh.quad([0,-.027,2.79],[sign*.195,-.006,2.79],[sign*.149,.076,2.79],[0,.086,2.79],titanium)
  mesh.quad([0,.076,2.79],[sign*.154,.062,2.79],[sign*.145,.085,2.794],[0,.093,2.794],alloy)

  // Recessed tinted deck, longitudinal cooling vanes, small white delta fins.
  const a: V = [sign*.106,.213,-3.96], b: V = [sign*.37,.194,-3.7]
  const c: V = [sign*1.032,.18,-.36], d: V = [sign*.25,.181,.94]
  mesh.quad(a,b,c,d,carbon)
  mesh.plate([a,b,c,d],glass,.052,.09)
  for (let i = 0; i < 8; ++i) {
    const t = .25 + i*.073
    mesh.plate([lerp(a,d,t),lerp(b,c,t),lerp(b,c,t+.023),lerp(a,d,t+.023)],rib,.063,.17)
  }
  const tip: V = [sign*.344,.325,-4.192], tail: V = [sign*1.02,.296,-.46]
  mesh.tri(tip,[sign*.51,.17,-.28],tail,carbon)
  mesh.plate([tip,[sign*.619,.385,-.88],tail],porcelain,.01,.004)
  mesh.tri(tip,[sign*1.117,.143,-.23],tail,liner)
  mesh.plate([[sign*.62,.385,-.88],[sign*.83,.297,-.04],tail],red,.008,.003)
}

function turbine(mesh: Hull, sign: number) {
  mesh.lathe(sign*.824,-.049,[
    [-2.54,.079,shadow],[-1.28,.281,rib],[.61,.356,carbon],
    [2.14,.353,carbon],[2.43,.352,shadow],[2.73,.348,rib],
    [2.79,.337,titanium],[2.83,.34,carbon],[2.965,.324,carbon],
    [3.012,.309,titanium],[3.031,.277,alloy],[3.031,.261,shadow],
    [3.009,.251,rib],[3.006,.238,titanium],[2.95,.208,shadow],
    [2.95,.001,carbon],
  ])
  const sections = [
    [-1.57,.20,.307,.65,.87,.146,1.172,.02],
    [-.49,.231,.39,.69,1.01,.31,1.345,.094],
    [1.19,.291,.399,.689,1.15,.307,1.541,.135],
    [2.29,.336,.383,.68,1.19,.313,1.661,.148],
    [2.71,.365,.369,.654,1.08,.306,1.588,.147],
  ]
  function points([z,inner,top,middle,outer,ridge,edge,bottom]: number[]): V[] {
    return [[sign*inner,.002,z],[sign*middle,top,z],[sign*outer,ridge,z-.095],
      [sign*edge,bottom,z-.36],[sign*edge*.94,bottom-.147,z-.36],[sign*.881,-.351,z-.055],[sign*.47,-.176,z]]
  }
  for (let k = 1; k < sections.length; ++k) {
    const a = points(sections[k-1]), b = points(sections[k])
    for(let j = 0; j < a.length - 1; ++j) {
      mesh.quad(a[j],a[j+1],b[j+1],b[j],j < 3 ? liner : carbon)
      if (j < 3) {
        const col = j === 0 ? red : j === 1 ? (sign > 0 && k === 2 ? vermilion : red)
          : sign < 0 && k > 1 ? porcelain : red
        mesh.plate([a[j],a[j+1],b[j+1],b[j]],col,.018,.012)
      }
    }
  }
  const back = points(sections[sections.length-1])
  for (let j = 0; j < back.length - 1; j++)
    mesh.tri(back[j],back[j+1],[sign*.824,-.041,2.755],shadow)
}

function wing(mesh: Hull, sign: number) {
  // Spans swept back along the engine housings into a knife-edge tip.
  const stations = [
    [.98, -2.01,.153, 2.32,.128,.26,.162],
    [1.39,-1.08,.137,2.265,.184,.259,.142],
    [1.645,-.21,.09,2.169,.151,.208,.114],
    [2.37,1.031,-.052,2.596,.033,.106,.081],
    [2.957,2.029,-.158,2.931,-.119,-.045,.047],
    [3.375,3.30,-.349,3.309,-.353,-.347,.003],
  ]
  const cross = ([x,z0,y0,z1,y1,h,t]: number[]): V[] => [
    [sign*x,y0,z0],[sign*x,h-.17*t,mix(z0,z1,.232)],
    [sign*x,h,mix(z0,z1,.32)],[sign*x,y1,z1],
    [sign*x,y1-t,z1-.34*t],[sign*x,h-1.42*t,mix(z0,z1,.36)],
  ]
  for (let i = 1; i < stations.length; ++i) {
    const a = cross(stations[i-1]), b = cross(stations[i])
    for(let j = 0; j < a.length; ++j) {
      const k = (j+1)%a.length
      mesh.quad(a[j],b[j],b[k],a[k],j === 3 ? liner : carbon)
      if (j >= 3) continue
      const color = j === 0 && i < 3 ? red :
              j === 1 && i === 2 ? vermilion : j === 2 && sign > 0 && i < 5 ? red : porcelain
      mesh.plate([a[j],b[j],b[k],a[k]],color,i === 5 ? .003 : .012,.006)
    }
  }
  mesh.plate([[sign*.963,.155,-2.059],[sign*1.31,.284,-.261],[sign*1.626,.158,-.075]],red,.014)
  mesh.tri([sign*.964,.155,-2.059],[sign*1.049,.174,-.426],[sign*1.31,.284,-.261],shadow)
}

export function makeHull(paint: Paint) {
  const mesh = new Hull()
  for (const s of [-1,1]) {
    spine(mesh,s)
    turbine(mesh,s)
    wing(mesh,s)
  }
  return new T.Mesh(mesh.done(), new T.ShaderMaterial({
    uniforms: paint, side: T.DoubleSide,
    vertexShader: `
      attribute vec4 enamel;
      varying vec3 world, nrm, local;
      varying vec4 coat;
      void main(){
        coat = enamel;
        nrm = mat3(modelMatrix)*normal;
        local = position;
        world = (modelMatrix*vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }
    `,
    fragmentShader: `
      uniform vec3 sunDir;
      uniform sampler2D noiseMap;
      varying vec3 world, nrm, local;
      varying vec4 coat;
      void main() {
        vec3 n = normalize(nrm);
        vec3 view = normalize(cameraPosition - world);
        if(dot(n,view)<0.) n=-n;
        vec3 r = reflect(-view,n);
        float sky = smoothstep(-.19,.48,n.y);
        float direct = max(0.,dot(n,sunDir));
        float spec = max(0.,dot(r,sunDir));
        float fresnel = pow(1.-abs(dot(n,view)),3.);
        vec3 light = mix(vec3(.293,.327,.418), vec3(.944,.826,.824),sky);
        light += vec3(.64,.354,.192)*direct;
        float metal = 1.-coat.w;
        vec3 env = mix(vec3(.013,.083,.101),vec3(.454,.171,.129), smoothstep(-.2,.3,r.y));
        vec3 col = coat.rgb * light;
        col += env * (.093 + .42*fresnel)*metal;
        col += vec3(1.,.616,.342) * pow(spec,9.) * (.153+.59*fresnel)*metal;
        col += vec3(1.,.831,.583) * pow(spec,51.+metal*183.) * (1.38+fresnel)*metal;
        col += vec3(.96,.72,.56) * pow(spec,248.) * metal*.86;
        float gap = smoothstep(.008,.137,abs(abs(local.x)-.336));
        col *= mix(.64+.36*gap,1.,smoothstep(.15,.43,local.y));
        float nozzle = distance(vec2(abs(local.x),local.y),vec2(.824,-.049));
        col += vec3(.003,.287,.419)*exp(-nozzle*4.)*smoothstep(2.4,3.04,local.z);
        col += .021*(texture2D(noiseMap,local.xz*.87).g-.5);
        gl_FragColor = vec4(col,1.);
      }
    `,
  }))
}
