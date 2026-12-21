import * as T from 'three'
import { clamp, mix } from '../course.ts'

export type Vec = [number,number,number]
export type Surface = (u: number,v: number) => Vec
// Base colour in the display palette, then roughness and material family.
export type Coat = [number,number,number,number,number]
export const ivory: Coat = [.949,.864,.801,.32,0]
export const vermilion: Coat = [.859,.138,.071,.32,0]
export const red: Coat = [.716,.064,.073,.345,0]
export const ruby: Coat = [.528,.031,.044,.33,0]
export const underwing: Coat = [.341,.031,.036,.436,0]
export const graphite: Coat = [.098,.115,.14,.48,1]
export const carbon: Coat = [.046,.057,.08,.56,1]
export const recess: Coat = [.016,.022,.035,.775,1]
export const alloy: Coat = [.319,.308,.32,.32,2]
export const tungsten: Coat = [.173,.174,.196,.39,2]
export const glass: Coat = [.018,.062,.093,.092,3]
export const brakeLight: Coat = [.7,.089,.025,.27,4]
export const mesh: Coat = [.18,.17,.18,.591,5]
// Стриж livery: pearl, electric teal and midnight.
export const pearl: Coat = [.902,.925,.937,.27,0]
export const teal: Coat = [.004,.58,.62,.3,0]
export const lagoon: Coat = [.004,.25,.3,.33,0]
export const electric: Coat = [.02,.78,.8,.28,0]
export const midnight: Coat = [.02,.034,.085,.34,0]
export const abyss: Coat = [.012,.06,.09,.44,0]
// Титан livery: near-black gunmetal and amber.
export const gunmetal: Coat = [.07,.075,.086,.24,0]
export const amber: Coat = [.93,.55,.03,.3,0]
export const bronze: Coat = [.4,.19,.02,.34,0]
export const umber: Coat = [.15,.065,.014,.44,0]
export const saffron: Coat = [.99,.7,.07,.28,0]
// Self-lit inset lamps, material family 6.
export const tealLamp: Coat = [.16,.95,1,.2,6]
export const amberLamp: Coat = [1,.6,.1,.2,6]

export function between(a: Vec,b: Vec,t: number): Vec {
  return [mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)]
}
export function quad(a: Vec,b: Vec,c: Vec,d: Vec): Surface {
  return (u,v) => between(between(a,b,u),between(d,c,u),v)
}

export function section(surface: Surface,u0: number,u1: number,v0=0,v1=1): Surface {
  return (u,v) => surface(mix(u0,u1,u),mix(v0,v1,v))
}

// Interpolate connected cross-sections with a C¹ cubic. End stations stay
// exact, so adjacent fairings can share a seam without overlapping faces.
export function spline(rows: Vec[], t: number): Vec {
  const x = clamp(t)*(rows.length-1)
  const i = Math.min(rows.length-2,Math.floor(x)), u = x-i
  const p = rows[Math.max(0,i-1)], a = rows[i], b = rows[i+1], q = rows[Math.min(rows.length-1,i+2)]
  function component(k: number) {
    const m = (b[k]-p[k])*(i===0?1:.5)
    const n = (q[k]-a[k])*(i===rows.length-2?1:.5)
    return a[k]+u*(m+u*(3*(b[k]-a[k])-2*m-n+u*(2*(a[k]-b[k])+m+n)))
  }
  return [component(0),component(1),component(2)]
}

function knots(n: number, bevel: number) {
  const list = [0]
  if (bevel) list.push(bevel*.39,bevel)
  for(let i=1;i<n;i++) if (i/n>bevel && i/n<1-bevel) list.push(i/n)
  if (bevel) list.push(1-bevel,1-bevel*.39)
  list.push(1)
  return list
}

export class Skin {
  private positions: number[] = []
  private colours: number[] = []
  private details: number[] = []
  private triangles: number[] = []

  sheet(surface: Surface, coat: Coat, nx=1, ny=1, rise=0, shade=1) {
    const start = this.positions.length/3
    function span(a: Vec,b: Vec) {
      return Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
    }
    const bx = rise ? Math.min(.195,Math.abs(rise)*1.78/(span(surface(0,.5),surface(1,.5))+.001)) : 0
    const by = rise ? Math.min(.195,Math.abs(rise)*1.78/(span(surface(.5,0),surface(.5,1))+.001)) : 0
    const uList = knots(nx,bx), vList = knots(ny,by)
    const width = uList.length
    for (const [j,v] of vList.entries()) {
      for (const [i,u] of uList.entries()) {
        const p = surface(u,v)
        const edge = rise ? clamp(Math.min(u/bx,(1-u)/bx,v/by,(1-v)/by)) : 1
        const fillet = 1-(1-edge)**2
        this.positions.push(p[0],p[1]+fillet*rise,p[2])
        this.colours.push(coat[0],coat[1],coat[2],coat[3])
        this.details.push(coat[4],fillet,shade)
        if (!i || !j) continue
        const k = start + j*width+i
        this.triangles.push(k-width-1,k-width,k,k-width-1,k,k-1)
      }
    }
  }

  panel(surface: Surface,coat: Coat,nx=7,ny=8,rise=.009) {
    this.sheet(surface,coat,nx,ny,rise)
  }

  ring(x: number,y: number,a: [number,number],b: [number,number],coat: Coat) {
    this.sheet((u,v)=>{
      const r = mix(a[1],b[1],v)
      return [x+r*Math.cos(u*2*Math.PI),y+r*Math.sin(u*2*Math.PI),mix(a[0],b[0],v)]
    },coat,48,1)
  }

  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('enamel',new T.Float32BufferAttribute(this.colours,4))
    g.setAttribute('finishInfo',new T.Float32BufferAttribute(this.details,3))
    g.setIndex(this.triangles)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}
