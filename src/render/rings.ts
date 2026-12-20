import * as T from 'three'
import { finish, gates } from '../course.ts'
import type { Paint } from './maps.ts'

export function makeRings(paint: Paint) {
  const group = new T.Group()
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
      uniforms: { ...paint, checker: {value: checker} },
      side: T.DoubleSide,
      forceSinglePass: true,
      transparent: true, depthWrite: false,
      blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
      vertexShader: `
        varying vec2 st;
        varying float dist;
        void main(){
          st = uv;
          vec4 p = modelViewMatrix * vec4(position,1.);
          dist = -p.z;
          gl_Position = projectionMatrix * p;
        }
      `,
      fragmentShader: `
        uniform bool checker;
        uniform float clock;
        varying vec2 st;
        varying float dist;
        void main(){
          float t = (st.y-.5)*.66;
          float d = abs(t);
          float aa = max(fwidth(t),.0004);
          float w = .014 + .28*aa;
          float core = 1. - smoothstep(w-aa*.64,w+aa*.65,d);
          float flare = exp(-d * 14.) * (1.-smoothstep(.19,.328,d));
          float edge = exp(-d * 52.);
          float foot = smoothstep(.405,.50,abs(st.x-.5));
          float power = .93 + .23*foot + .037*sin(clock*4. + st.x*12.);
          float visibility = 1.-smoothstep(148.,630.,dist)*.89;
          float fade = 1.-smoothstep(391.,522.,dist);
          vec3 beam = vec3(1.,1.,.724);
          vec3 color = vec3(1.,.438,.031);
          if(checker){
            float blocks = step(.5, fract(st.x * 36.));
            beam = mix(vec3(.051,.604,.785), vec3(.96,1.,1.), blocks);
            color = vec3(.054,.913,1.);
          }
          vec3 glow = (color * flare * .34 + mix(color, vec3(1.,.618,.176),.55) * edge * .86)
                    * power * visibility;
          float alpha = core * (.43+.57*visibility);
          gl_FragColor = vec4((glow*(1.-core*.76)+beam*alpha)*fade, alpha*fade);
        }
      `,
    })
  }
  const main = material(false), last = material(true)
  for (const g of gates) {
    const isFinish = g.s === finish
    for (const offset of isFinish ? [-4, 0, 4] : [0]) {
      const ring = new T.Mesh(geo, isFinish && !offset ? last : main)
      ring.position.set(g.x + Math.sin(g.yaw) * offset, 0, g.z - Math.cos(g.yaw) * offset)
      ring.rotation.y = -g.yaw
      ring.scale.setScalar(g.radius - Math.abs(offset) * .32)
      ring.renderOrder = 2
      group.add(ring)
    }
  }
  return group
}
