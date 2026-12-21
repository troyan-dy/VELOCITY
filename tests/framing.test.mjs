import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { smooth } from '../src/course.ts'
import { Flight } from '../src/flight.ts'
import { Airframe } from '../src/render/hull.ts'
import { mount } from '../src/render/nozzle.ts'
import { airframes } from '../src/render/variants.ts'
import { aim, framing } from '../src/render/world.ts'

const camera = aspect => new T.PerspectiveCamera(58, aspect, .095, 2100)

// The chase camera as tuned for 16:9, before narrow windows were framed.
function legacy(cam, f, start, end, drift) {
  const a = f.camYaw+start*(.166+.048*drift)+end*.215
  const aspect = Math.min(2.25, Math.max(1.29, cam.aspect))
  const lens = .5543 * Math.pow(2/aspect,.82)
  cam.fov = T.MathUtils.radToDeg(2*Math.atan(lens)) + f.boost*6.4 - f.brake*1.6
  cam.updateProjectionMatrix()
  const follow = 11.6 + f.boost*.24 - start*.822 - 1.21*end
  cam.position.set(f.x - Math.sin(a)*follow, f.camHeight-.305*start-.44*end, f.z + Math.cos(a)*follow)
  cam.rotation.set(-.042, -a-f.camLead+start*.315+end*.265, -f.camRoll, 'YXZ')
  return a
}

// Hull vertices plus a short exhaust plume behind the stern, in hull space.
function silhouette(id) {
  const ship = new Airframe({}, id)
  ship.updateMatrixWorld(true)
  const list = []
  for (const mesh of ship.children) {
    const position = mesh.geometry.attributes.position
    for (let i = 0; i < position.count; i++)
      list.push(new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld))
  }
  for (const side of [-1, 1]) {
    // The aft-most mesh vertices are the wingtips. Check the real twin
    // exhaust mounts and the first 1.2 metres of the jets separately.
    for (const dz of [0, 1.2]) list.push(new T.Vector3(side*mount.x, mount.y, mount.z+dz))
  }
  return list
}
const shapes = Object.fromEntries(airframes.map(id => [id, silhouette(id)]))

// Normalised device bounds of a hull placed at the pose, as World.draw does.
function screen(cam, f, points) {
  const pose = new T.Matrix4().compose(new T.Vector3(f.x, f.y, f.z),
    new T.Quaternion().setFromEuler(new T.Euler(f.pitch, -f.yaw, -f.bank, 'YXZ')), new T.Vector3(1, 1, 1))
  cam.updateMatrixWorld()
  const box = {left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, centre: 0}
  const v = new T.Vector3()
  for (const p of points) {
    v.copy(p).applyMatrix4(pose).project(cam)
    box.left = Math.min(box.left, v.x)
    box.right = Math.max(box.right, v.x)
    box.bottom = Math.min(box.bottom, v.y)
    box.top = Math.max(box.top, v.y)
  }
  box.centre = v.set(f.x, f.y, f.z).project(cam).y
  return box
}

const ready = new Flight().pose
function preview(w, h, id, drift, frame = aim) {
  const cam = camera(w/h)
  frame(cam, ready, 1, 0, drift)
  return screen(cam, ready, shapes[id])
}

const narrow = [[720, 900], [600, 900], [360, 900], [390, 844], [420, 840], [1080, 1920], [900, 900], [1000, 900], [1100, 900]]
const wide = [[1024, 768], [1280, 720], [1920, 1080], [1440, 720], [2560, 1080], [3840, 1080]]

test('4:3 and wider desktop views keep the original lens and camera path exactly', () => {
  const flight = new Flight()
  const states = [[flight.pose, 1, 0, 0], [flight.pose, 1, 0, 1]]
  flight.start()
  for (let i = 0; i < 150; i++) flight.tick({axis: i > 90 ? 1 : 0, boost: i > 60})
  states.push([flight.pose, 0, 0, 0], [flight.pose, .4, 0, -.5], [flight.pose, 0, .7, 0], [flight.pose, .2, .3, .8])
  for (const [w, h] of [[1161, 900], ...wide]) {
    assert.deepEqual(framing(w/h).pan, 1)
    assert.deepEqual(framing(w/h).drop, 0)
    for (const [f, start, end, drift] of states) {
      const now = camera(w/h), before = camera(w/h)
      assert.equal(aim(now, f, start, end, drift), legacy(before, f, start, end, drift))
      assert.equal(now.fov, before.fov)
      assert.deepEqual(now.position.toArray(), before.position.toArray())
      assert.deepEqual(now.rotation.toArray(), before.rotation.toArray())
      assert.deepEqual(now.projectionMatrix.elements, before.projectionMatrix.elements)
    }
  }
})

test('the 16:9 lens cropped the right wing of the preview on a snapped 720×900 window', () => {
  assert.ok(preview(720, 900, 'vector', 0, legacy).right > 1)
})

test('every glider keeps both wings and its exhaust in the preview at any desktop aspect', () => {
  for (const [w, h] of [...narrow, ...wide])
    for (const id of airframes)
      for (const drift of [-1, 0, 1]) {
        const box = preview(w, h, id, drift)
        const at = `${id} at ${w}×${h}, drift ${drift}`
        // The unmodified 4:3 shot reaches .925 in NDC at full idle pan.
        // Leave at least 2.5 percent of the viewport free at both edges.
        assert.ok(box.left > -.95 && box.right < .95, `${at}: ${box.left.toFixed(3)}..${box.right.toFixed(3)}`)
        assert.ok(box.bottom > -.92 && box.top < .92, `${at}: ${box.bottom.toFixed(3)}..${box.top.toFixed(3)}`)
        if (w/h <= .8) assert.ok(Math.abs(box.left + box.right) < .35, `${at} is centred`)
      }
})

test('square and portrait previews put the craft in the lower part, below the menu', () => {
  for (const [w, h] of narrow.filter(([w, h]) => w <= h)) {
    const box = preview(w, h, 'vector', 0)
    assert.ok(box.centre < -.3 && box.centre > -.75, `${w}×${h} centre at ${box.centre.toFixed(3)}`)
  }
})

test('narrow lenses join 4:3 continuously and never become extreme', () => {
  const edge = framing(1.29), below = framing(1.29 - 1e-7)
  assert.ok(Math.abs(below.lens - edge.lens) < 1e-6)
  assert.ok(1 - below.pan < 1e-9 && below.drop < 1e-9)
  let across = Infinity
  for (let aspect = 1.29; aspect >= .1; aspect -= .01) {
    const {lens, pan, drop} = framing(aspect)
    const fov = 2*Math.atan(lens)*180/Math.PI
    assert.ok(fov > 70 && fov <= 110, `vertical fov ${fov} at ${aspect}`)
    assert.ok(pan >= 0 && pan <= 1 && drop >= 0 && drop < .5)
    assert.ok(lens*aspect <= across + 1e-12, 'a narrower window never sees wider')
    across = lens*aspect
  }
})

test('a narrow window keeps one continuous shot from the menu into the race', () => {
  const cam = camera(720/900)
  const flight = new Flight()
  const shot = () => {
    const f = flight.sample(1)
    aim(cam, f, 1-smooth(f.time/1.26), 0, 0)
    // Inspect camera movement relative to the glider. The glider itself
    // already travels more than .5 metres per tick during the launch.
    return [cam.fov, cam.position.x - f.x, cam.position.y, cam.position.z - f.z, cam.rotation.x, cam.rotation.y]
  }
  const limit = [.01, .055, .025, .04, .01, .01]
  let last = shot()
  assert.ok(cam.rotation.x > 0, 'the preview looks up to drop the craft below the menu')
  flight.start()
  for (let i = 0; i < 240; i++) {
    flight.tick({axis: 0, boost: false})
    const next = shot()
    next.forEach((v, k) => assert.ok(Math.abs(v - last[k]) < limit[k], `jump in ${k} at tick ${i}`))
    last = next
  }
  assert.equal(cam.rotation.x, -.042, 'the race view returns to the standard pitch')
})
