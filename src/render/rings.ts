import * as T from 'three'
import { finish, gates } from '../course.ts'
import type { Paint } from './maps.ts'

export function makeRings(paint: Paint) {
  const group = new T.Group()
  const targetGate = {value:0}, crossing = {value:-2}
  const geo = new T.PlaneGeometry(1, 1, 144, 1)
  const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv')
  for (let i = 0; i < pos.count; i++) {
    const a = uv.getX(i) * (Math.PI + 0.075) - 0.0375
    const radius = 1 + (uv.getY(i) - 0.5) * 0.66
    pos.setXYZ(i, radius * Math.cos(a), radius * Math.sin(a), 0)
  }
  geo.computeBoundingSphere()
  function material(checker: boolean) {
    return new T.ShaderMaterial({
      uniforms: { ...paint, checker: {value: checker}, targetGate, crossing },
      side: T.DoubleSide,
      forceSinglePass: true,
      transparent: true, depthWrite: false,
      blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute float gateIndex;
        uniform float targetGate;
        varying vec2 st;
        varying float dist, rank, height;
        void main(){
          st = uv;
          rank = gateIndex-targetGate;
          height = (modelMatrix*vec4(position,1.)).y;
          vec4 p = modelViewMatrix * vec4(position,1.);
          dist = -p.z;
          gl_Position = projectionMatrix * p;
        }
      `,
      fragmentShader: `
        uniform bool checker;
        uniform float clock, crossing;
        uniform sampler2D noiseMap;
        varying vec2 st;
        varying float dist, rank, height;
        void main(){
          float t = (st.y-.5)*.66;
          float d = abs(t);
          float aa = max(fwidth(t),.0004);
          float w = .014 + .28*aa;
          float core = 1. - smoothstep(w-aa*.64,w+aa*.65,d);
          float flare = exp(-d * 14.) * (1.-smoothstep(.19,.328,d));
          float edge = exp(-d * 52.);
          float foot = exp(-max(height,0.)*1.12);
          float field = texture2D(noiseMap,vec2(t*2.7+rank*.71,height*.138-clock*.327)).r;
          float power = .983 + (.25+.76*field)*foot + .03*sin(clock*4. + st.x*12.);
          float visibility = 1.-smoothstep(165.,595.,dist)*.82;
          float fade = 1.-smoothstep(391.,522.,dist);
          float since = max(.0,clock-crossing);
          if (rank<-.5) {
            fade *= rank> -1.5 ? 1.-smoothstep(.024,.413,since) : 0.;
            power *= 1.+1.97*exp(-since*8.);
          }
          if(rank>.5) {
            fade *= max(.53,1.-.094*rank);
            power *= .772;
          }
          vec3 beam = vec3(1.,1.,.724);
          vec3 color = vec3(1.,.361,.01);
          if(checker){
            float blocks = step(.5, fract(st.x * 36.));
            beam = mix(vec3(.051,.604,.785), vec3(.96,1.,1.), blocks);
            color = vec3(.054,.913,1.);
          }
          vec3 glow = (color * flare * .438 + mix(color, vec3(1.,.598,.132),.55) * edge * .98)
                    * power * visibility;
          glow += vec3(.54,.229,.033)*smoothstep(.561,.89,field)*foot*exp(-d*11.);
          float alpha = core * (.43+.57*visibility);
          gl_FragColor = vec4((glow*(1.-core*.76)+beam*alpha)*fade, alpha*fade);
        }
      `,
    })
  }
  const main = material(false), last = material(true)
  for (const [index,g] of gates.entries()) {
    const isFinish = g.s === finish
    const span = geo.clone()
    span.setAttribute('gateIndex',new T.BufferAttribute(new Float32Array(pos.count).fill(index),1))
    for (const offset of isFinish ? [-4, 0, 4] : [0]) {
      const ring = new T.Mesh(span, isFinish && !offset ? last : main)
      ring.position.set(g.x + Math.sin(g.yaw) * offset, 0, g.z - Math.cos(g.yaw) * offset)
      ring.rotation.y = -g.yaw
      ring.scale.setScalar(g.radius - Math.abs(offset) * .32)
      ring.renderOrder = 2
      group.add(ring)
    }
  }
  function update(next: number, time: number) {
    if(targetGate.value!==next) {
      crossing.value = next ? time : -2
      targetGate.value = next
    }
  }
  return {group,update}
}
