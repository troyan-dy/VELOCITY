import * as T from 'three'
import type { Paint } from './maps.ts'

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
      uniform sampler2D noiseMap;
      uniform vec3 sunDir;
      uniform float clock;
      varying vec3 ray;

      float noise(vec2 p) {return texture2D(noiseMap, p).r - .5;}
      float ridge(float a, float id) {
        float s = a + 1.78 * id;
        float n = noise(vec2(s * .53, id * .095)) * .128;
        n += noise(vec2(s * 2.43, id * .263)) * .033;
        n += noise(vec2(s * 9.5, id * .165)) * .011;
        return n;
      }
      void main() {
        vec3 v = normalize(ray);
        float a = atan(v.x, -v.z), h = v.y / max(.3, length(v.xz));
        float r = length(v - sunDir);
        // Long, streaky stratocumulus with thinner high cloud behind it.
        vec2 st = vec2(a * .37 - clock * .00058, h * 1.58 - a * .31);
        vec4 cover = texture2D(noiseMap, st * .84 + vec2(.37,.26));
        float n = noise(st * .52 + .4) + cover.r * .29 + cover.g * .11;
        n += .28 * noise(st * 2.75 + cover.r * .045) + .062 * noise(st * 8.);
        float cloud = smoothstep(.16, .64, n);
        float streak = smoothstep(.14, .57, n) - smoothstep(.39, .87, n);
        float hot = exp(-2.7*r*r);
        vec3 color = mix(vec3(1.,.559,.486), vec3(.52,.38,.515), smoothstep(.03,1.05,h));
        color = mix(color, vec3(1.,.443,.385), hot * .86);
        color += vec3(.115, .085, .032) * hot * exp(-4.3*r);
        color += vec3(.079,.042,.005) * streak;
        color = mix(color, vec3(.57,.306,.409) + hot * vec3(.24,.107,.002), cloud * .46);
        color += vec3(.165,.102,.018) * exp(-15. * max(0.,r-.129));
        float disk = 1. - smoothstep(.1218, .1238, r);
        vec3 sunlight = mix(vec3(1.,.607,.394), vec3(1.,.915,.705), smoothstep(.032,.321,h));
        sunlight += (.026*cover.r + .013*cover.g) + .14 * exp(-abs(r-.122)*490.);
        sunlight -= vec3(.025,.107,.045) * cloud;
        color = mix(color, sunlight, disk);
        color += vec3(.064,.037,.009) * smoothstep(.44,.8,n) * hot;

        // Remote mountain chains are at optical infinity, behind the local 3D ruins.
        float left = smoothstep(.35, .91, -a), right = smoothstep(.38, 1.2, a);
        float farH = .071 + .191*left + .078*right + ridge(a,1.);
        farH += .052 * exp(-95.*(a-.252)*(a-.252));
        float midH = .043 + .063*left + .095*right + ridge(a,2.)*.86;
        float nearH = .021 + .098*left + .058*right + ridge(a,3.)*.63;
        float warmth = smoothstep(.57, .98, hot);
        vec3 rock = mix(vec3(.525,.335,.425),vec3(.943,.478,.428),warmth);
        color = mix(color, rock + .044, .88 * (1.-smoothstep(farH-.001,farH+.001,h)));
        color = mix(color, rock - vec3(.05,.024,.004), .84 * (1.-smoothstep(midH-.001,midH+.001,h)));
        color = mix(color, mix(vec3(.437,.323,.395),vec3(.797,.423,.423),warmth),
                    .91 * (1.-smoothstep(nearH-.001,nearH+.001,h)));
        vec3 mist = mix(vec3(.83,.477,.505),vec3(1.,.593,.487),hot);
        color = mix(color, mist, .75 * exp(-max(h,0.) * 41.));
        color += .006 * (fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00583))))-.5);
        gl_FragColor = vec4(color,1.);
      }
    `,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -90
  return sky
}
