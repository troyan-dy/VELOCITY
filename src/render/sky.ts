import * as T from 'three'
import type { Paint } from './maps.ts'

export const atmosphere = `
  uniform sampler2D noiseMap;
  uniform vec3 sunDir;
  uniform float clock;
      float noise(vec2 p) {return texture2D(noiseMap, p).r - .5;}
      float ridge(float a, float id) {
        float s = a + 1.78 * id;
        float n = noise(vec2(s * .53, id * .095)) * .128;
        n += noise(vec2(s * 2.43, id * .263)) * .033;
        n += noise(vec2(s * 9.5, id * .165)) * .011;
        return n;
      }

  vec3 atmosphere(vec3 v) {
    float a = atan(v.x, -v.z), h = v.y / max(.3, length(v.xz));
    float r = length(v - sunDir);
    // Warm near the sun, violet in the opposite half of the sky.
    float hot = exp(-2.87*r*r);
    vec3 color = mix(vec3(1.,.559,.486), vec3(.501,.362,.525), smoothstep(.03,.91,h));
    color = mix(color, vec3(1.,.446,.39), hot * .86);
    color += vec3(.125, .071, .032) * hot * exp(-4.3*r);
    // Broad bands of broken clouds catch the sun at their lower edges.
    vec2 st = vec2(a*.68-clock*.00069,h*2.71-a*.43);
    float warp = noise(st*.397 + .084);
    st.y += warp*.106 + sin(st.x*14.+.6)*.034;
    vec4 cover = texture2D(noiseMap,st*.83+vec2(.418,.377));
    float n = cover.r + noise(st*1.48 + .268)*.34 + noise(st*3.74)*.132;
    float high = texture2D(noiseMap,st*vec2(.425,.92)+.114).r;
    float clouds = smoothstep(.41,.74,n + .23*(high-.5));
    float under = smoothstep(.38,.57,n)-smoothstep(.59,.83,n);
    float edge = smoothstep(.51,.68,n) - smoothstep(.66,.875,n);
    float halo = exp(-15.*max(0.,r-.138));
    color += vec3(.067,.029,.012)*(high-.45);
    color = mix(color,vec3(.476,.241,.374)+hot*vec3(.309,.118,.008),clouds*.38);
    color += vec3(.091,.049,.008)*under*hot;
    color += vec3(.061,.028,.012)*edge*max(0.,warp+.35);
    color += vec3(.175,.116,.033) * halo;
    float disk = 1.-smoothstep(.1265,.1282,r);
    vec3 sunlight = mix(vec3(1.,.585,.403),vec3(1.,.905,.701),smoothstep(.032,.321,h));
    sunlight += .02*cover.r + .013*cover.g + .13*exp(-abs(r-.127)*570.);
    sunlight -= vec3(.029,.123,.082)*clouds*smoothstep(.35,.76,high+.12);
    color = mix(color,sunlight,disk);

    float left = smoothstep(.273,.872,-a), right = smoothstep(.43,1.05,a);
    float farH = .067+.208*left+.091*right+ridge(a,1.);
    farH += .049*exp(-112.*(a-.262)*(a-.262));
    float midH = .046+.082*left+.123*right+ridge(a,2.)*.86;
    float nearH = .024+.051*left+.057*right+ridge(a,3.)*.63;
    float warmth = smoothstep(.28,.99,hot);
    vec3 rock = mix(vec3(.525,.335,.425),vec3(.935,.473,.431),warmth);
    color = mix(color,rock+.032,.86*(1.-smoothstep(farH-.001,farH+.001,h)));
    color = mix(color,rock-vec3(.05,.024,.004),.84*(1.-smoothstep(midH-.001,midH+.001,h)));
    color = mix(color,mix(vec3(.437,.323,.395),vec3(.797,.423,.423),warmth),
                .91*(1.-smoothstep(nearH-.001,nearH+.001,h)));
    vec3 mist = mix(vec3(.83,.477,.505),vec3(1.,.593,.487),hot);
    return mix(color,mist,.75*exp(-max(h,0.)*41.));
  }
`

export function makeSky(paint: Paint) {
  const sky = new T.Mesh(new T.SphereGeometry(1950, 60, 32), new T.ShaderMaterial({
    uniforms: paint,
    side: T.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: `
      varying vec3 ray;
      ${atmosphere}
      void main() {
        vec3 color = atmosphere(normalize(ray));
        color += .006 * (fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00583))))-.5);
        gl_FragColor = vec4(color,1.);
      }
    `,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -90
  return sky
}
