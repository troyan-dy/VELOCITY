import * as T from 'three'
import type { Paint } from './maps.ts'
import { archLight, inSunlight } from './sunlight.ts'
import { lit } from './enamel.ts'
import { palette } from './atmosphere.ts'

export const mount = {x:.824,y:-.049,z:3.015}

export interface EnginePaint extends Paint {
  power: {value:number}
  spool: {value:number}
  rotationPhase: {value:number}
  boost: {value:number}
  drift: {value:number}
  flank: {value:number}
}

const graphite=0, steel=1, flap=2, liner=3, brass=4, fire=5, lip=6, vane=7, rotor=8
type Ring = [number, number, number?] // axial position, radius and iris motion
type Vertex = [number, number, number, number]

export function machineNozzle() {
  const pos: number[] = [], params: number[] = []
  const point = ([z,r,d=0]: Ring, a: number): Vertex => [r*Math.cos(a),r*Math.sin(a),z,d]
  function quad(a: Vertex,b: Vertex,c: Vertex,d: Vertex,mat: number,id: number) {
    for(const v of [a,b,c,a,c,d]) {
      pos.push(v[0],v[1],v[2])
      params.push(mat,id,v[3])
    }
  }
  function shell(a: Ring,b: Ring,mat: number, start=0, end=Math.PI*2, segments=80, id=0, twist=0) {
    for(let i=0; i<segments; ++i) {
      const t = start+(end-start)*i/segments
      const u = start+(end-start)*(i+1)/segments
      quad(point(a,t),point(a,u),point(b,u+twist),point(b,t+twist),mat,id)
    }
  }

  // Annular shell sunk into the red fairing, thermal break, locking band.
  shell([-.54,.345],[-.387,.352],graphite)
  shell([-.387,.352],[-.36,.355],steel)
  shell([-.36,.355],[-.344,.354],brass)
  shell([-.344,.354],[-.326,.332],graphite)
  shell([-.326,.332],[-.291,.334],graphite)
  shell([-.291,.334],[-.284,.351],steel)
  shell([-.284,.351],[-.248,.35],steel)
  shell([-.248,.35],[-.239,.337],graphite)
  shell([-.239,.337],[-.042,.276,.014],graphite)
  shell([-.042,.276,.014],[-.014,.269,.017],graphite)
  shell([-.014,.269,.017],[-.012,.192,.054],graphite)

  // Each ceramic flap pivots at the outer band. Recesses between them
  // reveal the dark secondary shell when the aperture opens.
  for(let i=0;i<16;++i) {
    const start = i*Math.PI/8+.014, end = (i+1)*Math.PI/8-.014
    const id = (i*37%17)/17
    shell([-.251,.347],[-.192,.352],flap,start,end,5,id)
    shell([-.192,.352],[-.047,.298,.021],flap,start,end,5,id)
    shell([-.047,.298,.021],[-.015,.28,.024],steel,start,end,5,id)
    shell([-.015,.28,.024],[.001,.251,.034],flap,start,end,5,id)
    shell([.001,.251,.034],[.004,.225,.046],lip,start,end,5,id)
    shell([.004,.225,.046],[-.001,.189,.054],graphite,start,end,5,id)
    shell([-.001,.189,.054],[-.033,.179,.048],liner,start,end,5,id)
    shell([-.033,.179,.048],[-.113,.161,.018],liner,start,end,5,id)
    for (const a of [start,end]) {
      quad(point([-.207,.35],a),point([-.046,.299,.021],a),
           point([-.041,.268,.012],a),point([-.207,.31],a),graphite,id)
    }
    const mid = (start+end)*.5
    shell([-.219,.354],[-.183,.354],steel,mid-.023,mid+.023,1,id)
    shell([-.183,.354],[-.087,.317,.014],lip,mid-.018,mid+.018,1,id)
  }

  // The rotating blades sit behind the stationary vanes. Only the inner
  // assembly spins, leaving the sleeve and the petals fixed to the mount.
  shell([-.111,.168,.018],[-.127,.155,.014],brass)
  shell([-.127,.155,.014],[-.176,.153],liner)
  shell([-.176,.17],[-.18,.0001],fire)
  for(let i=0;i<12;++i) {
    const a=i*Math.PI/6
    shell([-.151,.051],[-.169,.151],rotor,a,a+.263,4,i/12,-.388)
  }
  for(let i=0;i<15;++i) {
    const a = i*Math.PI*2/15
    shell([-.125,.054],[-.142,.159],vane,a,a+.087,2,i/15,.224)
  }
  shell([-.166,.058],[-.095,.049],liner)
  shell([-.095,.049],[-.064,.035],steel)
  shell([-.064,.035],[-.061,.0001],fire)

  const g = new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('hardware',new T.Float32BufferAttribute(params,3))
  g.computeVertexNormals()
  return g
}

export function nozzleMaterial(u: EnginePaint) {
  return new T.ShaderMaterial({
    uniforms:{...u}, side:T.DoubleSide,
    vertexShader: `
      attribute vec3 hardware;
      uniform float power, rotationPhase, flank, drift;
      varying vec3 local, nrm, world;
      varying vec2 surface;
      void main() {
        vec3 p = position;
        float aperture = smoothstep(.12,1.04,power);
        p.xy += normalize(p.xy)*hardware.z*aperture;
        vec3 axis = normal;
        if(hardware.x>7.5) {
          float a = rotationPhase*flank;
          mat2 turbine = mat2(cos(a),sin(a),-sin(a),cos(a));
          p.xy = turbine*p.xy;
          axis.xy = turbine*axis.xy;
        }
        local = p;
        p.x += (.015*flank+.116*drift)*max(0.,p.z+.235);
        nrm = mat3(modelMatrix)*axis;
        surface = hardware.xy;
        world = (modelMatrix*vec4(p,1.)).xyz;
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }
    `,
    fragmentShader: `
      ${inSunlight}
      ${archLight}
      ${palette}
      uniform float clock, power, spool, flank;
      uniform vec3 sunDir;
      uniform sampler2D noiseMap;
      varying vec3 local, nrm, world;
      varying vec2 surface;
      void main() {
        vec3 n = normalize(nrm);
        vec3 v = normalize(cameraPosition-world);
        if(dot(n,v)<0.) n=-n;
        vec3 r = reflect(-v,n);
        float sky = smoothstep(-.4,.85,r.y);
        float gloss = max(0.,dot(r,sunDir));
        float rim = pow(1.-clamp(dot(n,v),0.,1.),3.);
        float d = length(local.xy);
        float a = atan(local.y,local.x);
        float id = surface.y;
        float wear = texture2D(noiseMap, vec2(d*3.1+local.z*.087, a*.13)).g-.5;
        float brush = texture2D(noiseMap,local.xy*vec2(.6,1.4)).r-.5;
        float flutter = .97 + .023*sin(clock*34.+flank*3.)+.011*sin(23.*clock-a*5.);
        float heat = power*flutter;
        vec3 cyan = vec3(.005,.532,.961);
        vec3 reflection = mix(${lit([.018,.056,.073],'WATER_CREST')},${lit([.417,.247,.188],'SKY_LOW')},sky);
        reflection += ${lit([.9,.633,.331],'SUN_RIM')} * (pow(gloss,25.)*.85+pow(gloss,116.)*1.35);
        reflection += ${lit([.098,.057,.032],'HAZE_HOT')}*smoothstep(.42,.99,n.y);
        reflection *= .91+wear*.33+brush*.11;
        reflection *= .39+.61*exposureAt(world);
        reflection += gateIrradiance(world,n,r);

        int zone = int(surface.x+.5);
        vec3 color = vec3(.036,.054,.071)+reflection*.18;
        if(zone==1) color=vec3(.125,.14,.161)+reflection*.78;
        if(zone==2) color=mix(vec3(.045,.056,.075),vec3(.078,.093,.119),id)+reflection*(.23+.23*id);
        if(zone==3) color=vec3(.019,.032,.069)+cyan*(.165+.59*heat)*(.63+id*.43);
        if(zone==4) color=vec3(.215,.118,.053)+reflection*vec3(.89,.617,.348);
        if(zone==5 || zone==8) {
          float turbulence = texture2D(noiseMap,local.xy*1.8-vec2(clock*.266,flank*.275)).g;
          float streak = .49+.51*cos(a*13.+flank*clock*7.7+3.*turbulence);
          float source = .19+turbulence*.34+.13*streak+heat*(.53+spool*.23);
          color = vec3(.009,.623,.913)*source + vec3(.36,.6,.82)*pow(source,3.)*heat;
          if(zone==8) {
            // Integrate the fast blades into the light at cruise, avoiding
            // false reverse rotation at low display frame rates.
            vec3 moving = vec3(.064,.094,.12)+.347*reflection+cyan*heat*.44;
            color = mix(moving,color,smoothstep(.327,.576,spool));
          }
        }
        if(zone==6) color = vec3(.09,.117,.148)+reflection*(.67+id*.69)+vec3(.097,.205,.251)*heat;
        if(zone==7) color = vec3(.042,.083,.122)+reflection*.41+cyan*(.044+heat*.73);

        float wall = exp(-12.*abs(d-.176-.037*heat));
        color += cyan*wall*(.096+heat*.63)*smoothstep(-.344,.02,local.z);
        color += vec3(.029,.386,.455)*heat*exp(-d*d*24.);
        color += rim*reflection*.374;
        color += vec3(.026,.034,.044)*wear;
        gl_FragColor = vec4(color,1.);
      }
    `,
  })
}
