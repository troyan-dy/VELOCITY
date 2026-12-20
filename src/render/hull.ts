import * as T from 'three'
import { clamp, mix, smooth } from '../course.ts'
import type { AirframeState } from '../skimmer.ts'
import type { Paint } from './maps.ts'
import { mount } from './nozzle.ts'
import {
  Skin, alloy, between, brakeLight, carbon, glass, graphite, ivory, mesh,
  quad, recess, red, ruby, section, spline, tungsten, underwing, vermilion,
} from './skin.ts'
import type { Surface, Vec } from './skin.ts'
import { hullMaterial } from './enamel.ts'

function fuselage(body: Skin, sign: number) {
  // Stations are half-width, roof height and distance behind the centre.
  const stations: Vec[] = [
    [.068,.282,-4.605],[.139,.356,-4.013],[.172,.38,-2.588],
    [.202,.406,-1.49],[.251,.433,.36],[.287,.391,1.722],[.346,.317,2.833],
  ]
  const spine: Surface = (u,v) => {
    const [w,h,z] = spline(stations,v)
    const b = mix(.138,-.039,Math.sin(v*Math.PI*.54))
    const y = h-b
    return spline([
      [0,h+.016,z],[w*.31*sign,h+.007,z],[w*.414*sign,h-.008,z],
      [w*.476*sign,h-.037,z],[w*.731*sign,b+.474*y,z+.021*v],
      [w*sign,b,z+.062*v],
    ],u)
  }
  for(const [a,b,color] of [[0,.241,red],[.241,1,ivory]] as const) {
    body.sheet(section(spine,0,.373,a,b),color,6,16,.003)
    body.sheet(section(spine,.373,1,a,b),color,8,16,.005)
  }
  const belly: Surface = (u,v) => {
    const [x,y,z] = spine(1,v)
    return [x*(1-u),y-(.21+.171*Math.sin(v*Math.PI))*Math.sqrt(u),z-.117*u]
  }
  body.sheet(belly,carbon,8,26)
  // Recessed mesh and a thin titanium rim close the tail between the engines.
  const cap: Surface = (u,v) => between(spine(1-u,1),[0,-.077,2.771],v)
  body.sheet(cap,carbon,19,3)
  body.sheet((u,v)=>between(belly(u,1),[0,-.077,2.771],v),graphite,8,1)
  const vent: Surface = (u,v) => [
    sign*u*mix(.221,.134,v),-.018 + .135*v + u*u*.031,2.865-u*u*.005-.014*v,
  ]
  body.sheet(vent,mesh,12,4)
  body.sheet(section(vent,0,1,.86,1.04),alloy,12,1)
  body.sheet(section(vent,.89,1,0,.99),alloy,2,4)
  body.sheet(section(vent,0,1,-.12,.025),tungsten,12,1)

  // Smoked curved deck glass, enclosed by slim swept blades on either side.
  const deck: Surface = (u,v) => {
    const x = mix(.093+.147*v, .335+.561*v, u)
    const y = .123+.083*Math.sin(u*Math.PI)+.063*Math.sin(Math.PI*v)
    return [x*sign,y,-3.858+4.098*v+u*.247]
  }
  body.sheet(deck,carbon,15,12)
  body.sheet(section(deck,.052,.946,.044,.896),glass,14,12,.028)
  for(const v of [.33,.595,.816,.916]) {
    body.sheet((t,k)=>{
      const p = deck(t,v+k*.009)
      p[1]+=.032
      return p
    },graphite,12,1)
  }
  const blade: Surface = (u,v) => {
    const x = .329 + v*mix(.286,.786,u)
    const y = .304+.046*v+.096*Math.sin(v*Math.PI*.86) - .13*u*v
    return [sign*x,y,-4.192+v*(3.74+.321*u)]
  }
  body.sheet(section(blade,0,.199),graphite,3,14)
  body.panel(section(blade,.199,1),ivory,4,15,.006)
  body.sheet((u,v)=>between(blade(1,v),deck(.9,v),u),ruby,1,14)
  body.sheet((u,v)=>between(blade(0,v),deck(.67,v),u),carbon,1,14)

  // The structural skin closes the space between the spine and turbine bays.
  body.sheet((u,v)=>{
    const w = mix(.344,.809,Math.sin(v*Math.PI*.57))
    return [sign*mix(.056,w,u),-.068-.068*u-.074*Math.sin(v*Math.PI),-3.838+6.534*v]
  },graphite,8,19)
  body.sheet(quad([sign*.092,-.069,2.695],[sign*.681,-.128,2.693],
    [sign*.675,.136,2.649],[sign*.09,.149,2.69]),carbon,8,3)
}

function turbineBay(body: Skin, sign: number) {
  const x = sign*mount.x
  body.ring(x,mount.y,[-2.5,.061],[-1.42,.263],carbon)
  body.ring(x,mount.y,[-1.42,.263],[.228,.337],graphite)
  body.ring(x,mount.y,[.228,.337],[2.542,.337],carbon)
  const front: Vec[] = [
    [.226,.141,-.068],[.475,.251,-.137],[.62,.286,-.213],[.702,.31,-.316],
    [.85,.324,-.382],[1.08,.251,-.5],[1.317,.164,-.579],[1.572,.092,-.273],
  ]
  const back: Vec[] = [
    [.342,.034,2.693],[.527,.353,2.7],[.625,.394,2.696],[.688,.404,2.691],
    [.863,.39,2.629],[1.075,.353,2.515],[1.316,.278,2.394],[1.572,.16,2.216],
  ]
  const cover: Surface = (u,v) => {
    const p = between(spline(front,u),spline(back,u),v)
    p[0] *= sign
    p[1] += .053*Math.sin(v*Math.PI)*Math.sin(u*Math.PI)
    p[2] += .092*Math.sin(v*Math.PI)*u
    return p
  }
  body.panel(section(cover,0,3/7),ruby,13,16,.012)
  body.panel(section(cover,3/7,.674),red,8,16,.009)
  body.panel(section(cover,.674,1,0,.299),red,9,5,.008)
  body.panel(section(cover,.674,1,.299,1),sign<0 ? ivory:red,9,10,.008)
  // The cowling rolls under into the intake. The edge remains in shadow
  // even when a glancing sunset highlight traverses the top of the panel.
  const trailing: Surface = (u,v) => {
    const p = cover(u,1)
    p[1] -= .033*v
    p[2] += .015*Math.sin(v*Math.PI)-.011*v
    return p
  }
  body.sheet(trailing,underwing,29,4)
  const liner: Surface = (u,v) => {
    const p = trailing(u,1), dx = Math.abs(p[0])-mount.x
    const base = mix(mount.y-.239*Math.max(0,1-Math.abs(dx)/.674),.067,smooth((dx-.15)/.601))
    return [p[0],mix(p[1],base,v),p[2]-.064*v]
  }
  body.sheet(liner,graphite,27,6)
  // An inset red return and a dark recess under the outer shoulder.
  body.sheet((u,v)=>{
    const p = liner(.68+.32*u,.052+.12*v)
    p[2]+=.004
    return p
  },underwing,12,1)
  body.sheet((u,v)=>between(cover(u,0),[x,.01,-1.507],v),graphite,20,1)
  body.sheet((u,v)=>between(cover(0,v),[x,-.244,cover(0,v)[2]],u),recess,1,14)
  body.sheet((u,v)=>between(cover(1,v),[x,-.247,cover(1,v)[2]],u),graphite,1,14)
  return (v: number)=>cover(1,v)
}


function wing(body: Skin, sign: number, root: (v: number)=>Vec) {
  const shape: Surface = (u,v) => {
    const [,base,z] = root(v)
    const span = 1.826
    const front = -.273 + (.912*u+.088*u*u)*3.58
    const back = 2.216 + .711*u + .396*u*u
    const tip = -.328+.016*(1-v)
    const profile = .061*Math.sin(Math.PI*v)*(1-u)*Math.sin(Math.PI*Math.sqrt(u))
                 + .088*(1-v)*Math.sin(u*Math.PI)
    return [
      sign*(1.572+span*u+.09*(1-v)*Math.sin(u*Math.PI)),mix(base,tip,u**1.268)+profile,
      mix(front,back,v)+(z-mix(-.273,2.216,v))*(1-u),
    ]
  }
  const split = .339
  body.panel(section(shape,0,.526,0,split),ivory,15,7,.009)
  body.panel(section(shape,.526,1,0,split),ivory,15,7,.007)
  body.panel(section(shape,0,1,split,.637),sign>0 ? red:ivory,24,7,.007)
  const cut = .781
  body.panel(section(shape,cut,1,.637,1),sign>0 ? ruby:ivory,9,7,.005)
  const flapArea = section(shape,0,cut,.637,1)
  const pocket: Surface = (u,v) => {
    const p = flapArea(u,v)
    p[1] -= .046*(1-.64*u)
    return p
  }
  body.sheet(pocket,recess,24,7)
  body.sheet(section(pocket,0,1,.93,1),underwing,24,2)
  for(const u of [.071,.21,.56,.854]) {
    body.sheet((a,v)=>{
      const p = pocket(u+a*.024,v*.804)
      p[1]+=.008
      return p
    },tungsten,1,4)
  }
  const lower: Surface = (u,v) => {
    const p = shape(u,v)
    p[1] -= (.129*(1-u)+.005)*(.616+.48*Math.sin(v*Math.PI*.866))
    return p
  }
  body.sheet(lower,graphite,24,9)
  body.sheet((u,v)=>between(shape(u,0),lower(u,0),v),underwing,24,1)
  body.sheet((u,v)=>between(lower(u,1),shape(u,1),v*(u<cut?.608:1)),underwing,24,1)

  // Slender, upturned fences start ahead of the leading edge and stop at
  // the nacelle shoulders.
  const fence: Surface = (u,v) => [
    sign*(1.033+v*(.187+.427*u)),
    .191+.087*Math.sin(v*Math.PI*.92)-.137*u*v,
    -2.19+v*(1.59+.411*u),
  ]
  body.panel(fence,vermilion,4,9,.008)
  body.sheet((u,v)=>between(fence(0,v),[sign*1.03,.095,fence(0,v)[2]],u),carbon,1,8)
  body.sheet((u,v)=>between(fence(1,v),[sign*.883,.036,fence(1,v)[2]],u),underwing,1,8)

  const moving = new Skin()
  moving.panel(flapArea,sign>0?red:ivory,18,6,.007)
  const backSide: Surface = (u,v) => {
    const p = flapArea(u,v)
    p[1]-=.033*(1-.6*u)
    return p
  }
  moving.sheet(backSide,graphite,18,6)
  moving.sheet((u,v)=>between(flapArea(u,1),backSide(u,1),v),ruby,18,1)
  moving.sheet((u,v)=>between(flapArea(0,u),backSide(0,u),v),underwing,4,1)
  moving.sheet((u,v)=>between(flapArea(1,u),backSide(1,u),v),underwing,4,1)
  moving.sheet((u,v)=>{
    const p = between(flapArea(.11+.58*u,1),backSide(.11+.58*u,1),.247+v*.49)
    p[2]+=.004
    return p
  },brakeLight,15,1)

  const pivot = new T.Vector3(...flapArea(0,0))
  const axis = new T.Vector3(...flapArea(1,0)).sub(pivot).normalize()
  const geo = moving.geometry().translate(-pivot.x,-pivot.y,-pivot.z)
  return {pivot,axis,geo,sign}
}

export class Airframe extends T.Group {
  private elevons: {part:T.Mesh; axis:T.Vector3; sign:number}[] = []
  private material: T.ShaderMaterial

  constructor(paint: Paint) {
    super()
    this.material = hullMaterial(paint)
    const shell = new Skin()
    for (const sign of [-1,1]) {
      fuselage(shell,sign)
      const root = turbineBay(shell,sign)
      const {geo,pivot,axis} = wing(shell,sign,root)
      const part = new T.Mesh(geo,this.material)
      part.position.copy(pivot)
      this.add(part)
      this.elevons.push({part,axis,sign})
    }
    this.add(new T.Mesh(shell.geometry(),this.material))
  }

  update(f: AirframeState) {
    for(const {part,sign,axis} of this.elevons) {
      const turn = clamp(sign*(f.rate*.132+f.bank*.115),-.113,.213)
      const angle = f.brake*.584 + turn*(1-.71*f.brake)
      part.quaternion.setFromAxisAngle(axis,-sign*angle)
    }
    this.material.uniforms.braking.value = f.brake
  }
}
