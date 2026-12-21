import * as T from 'three'
import type { Paint } from './maps.ts'

// Fits the orthographic sun view to every stone vertex of the current chart.
// Stone buffers hold world coordinates, so object transforms are ignored.
export function sunCamera(stones: T.Object3D, sunDir: T.Vector3, margin = 6) {
  const buffers: ArrayLike<number>[] = []
  stones.traverse(child => {
    if (child instanceof T.Mesh) buffers.push(child.geometry.getAttribute('position').array)
  })
  const p = new T.Vector3(), world = new T.Box3(), view = new T.Box3()
  const each = (visit: (q: T.Vector3) => void) => {
    for (const a of buffers) for (let i = 0; i < a.length; i += 3) visit(p.set(a[i], a[i+1], a[i+2]))
  }
  each(q => world.expandByPoint(q))
  if (world.isEmpty()) world.setFromCenterAndSize(new T.Vector3(), new T.Vector3(2, 2, 2))
  const center = world.getCenter(new T.Vector3())
  const camera = new T.OrthographicCamera()
  camera.position.copy(center).addScaledVector(sunDir, world.getSize(new T.Vector3()).length()*.5+100)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  each(q => view.expandByPoint(q.applyMatrix4(camera.matrixWorldInverse)))
  if (view.isEmpty()) view.setFromCenterAndSize(new T.Vector3(0, 0, -100), new T.Vector3(2, 2, 2))
  camera.left = view.min.x-margin
  camera.right = view.max.x+margin
  camera.bottom = view.min.y-margin
  camera.top = view.max.y+margin
  camera.near = Math.max(.1, -view.max.z-margin)
  camera.far = -view.min.z+margin
  camera.updateProjectionMatrix()
  return camera
}

// Sun direction and ruins are static. A single depth pass covers the whole
// race, so the penumbra stays put when the chase camera swings around.
export function castShadows(renderer: T.WebGLRenderer, stones: T.Group, paint: Paint) {
  const camera = sunCamera(stones,paint.sunDir.value)
  // Spend the texels along the longer side of the projected chart.
  const size = Math.min(4096,renderer.capabilities.maxTextureSize)
  const wide = camera.right-camera.left, tall = camera.top-camera.bottom
  const width = wide>=tall ? size : Math.max(256,Math.round(size*wide/tall))
  const height = wide>=tall ? Math.max(256,Math.round(size*tall/wide)) : size
  const depth = new T.DepthTexture(width,height,T.UnsignedIntType)
  depth.compareFunction = T.LessEqualCompare
  depth.magFilter = depth.minFilter = T.LinearFilter
  const buffer = new T.WebGLRenderTarget(width,height,{
    depthTexture:depth, format:T.RedFormat, minFilter:T.NearestFilter, magFilter:T.NearestFilter,
  })

  paint.sunMatrix.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  const cast = new T.Scene()
  const solid = new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false})
  cast.overrideMaterial = solid
  const parent = stones.parent
  cast.add(stones)
  renderer.setRenderTarget(buffer)
  renderer.render(cast,camera)
  renderer.setRenderTarget(null)
  cast.remove(stones)
  parent?.add(stones)
  solid.dispose()
  paint.sunDepth.value = depth
  // The caller owns the target and disposes it with the depth texture.
  return buffer
}

export const inSunlight = `
  uniform highp sampler2DShadow sunDepth;
  uniform mat4 sunMatrix;

  float exposureAt(vec3 p) {
    vec3 uvz = (sunMatrix*vec4(p,1.)).xyz*.5+.5;
    if(any(lessThan(uvz.xy,vec2(.002))) || any(greaterThan(uvz.xy,vec2(.998)))) return 1.;
    vec2 dx = vec2(1.377)/vec2(textureSize(sunDepth,0));
    uvz.z-=.00054;
    vec3 x = vec3(dx.x,.0,.0), y = vec3(.0,dx.y,.0);
    float center = texture(sunDepth,uvz);
    float axial = texture(sunDepth,uvz-x)+texture(sunDepth,uvz+x)
                + texture(sunDepth,uvz-y)+texture(sunDepth,uvz+y);
    float corners = texture(sunDepth,uvz-x-y)+texture(sunDepth,uvz+x-y)
                  + texture(sunDepth,uvz-x+y)+texture(sunDepth,uvz+x+y);
    return (center*4.+axial*2.+corners)*.0625;
  }
`

// The closest ring acts as an amber area light over the deck as the ship
// crosses its plane. Orientation is the unit vector across its opening.
export const archLight = `
  uniform vec4 archPose;
  uniform float archRadius;
  vec3 gateIrradiance(vec3 p, vec3 n, vec3 reflected) {
    vec2 delta = p.xz-archPose.xy;
    float depth = dot(delta,vec2(archPose.w,-archPose.z));
    float side = dot(delta,archPose.zw);
    float wave = exp(-.126*abs(depth));
    vec2 towards = normalize(vec2(side, max(p.y,1.3)));
    vec2 xz = archPose.xy+archRadius*towards.x*archPose.zw;
    vec3 source = vec3(xz.x,towards.y*archRadius,xz.y);
    vec3 l = source-p;
    float local = 1./(1.+.054*dot(l,l));
    float reflectedRing = pow(max(0.,dot(normalize(l),reflected)),19.);
    float radial = 1.-smoothstep(archRadius*.69,archRadius*1.72,abs(side));
    return vec3(1.,.478,.126)*(wave*radial*(.042+.163*max(0.,n.y))+
           local*(.19+.23*max(0.,dot(normalize(l),n))+1.13*reflectedRing));
  }
`
