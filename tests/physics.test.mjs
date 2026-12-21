import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight, cruise, gliders, step, topSpeed } from '../src/flight.ts'
import { approachSpeed } from '../src/skimmer.ts'
import { gates } from '../src/course.ts'
import { aim } from './pilot.mjs'

const [vector, swift, titan] = gliders
const close = (x,y,tol=1e-5) => assert.ok(Math.abs(x-y)<tol, x+' vs '+y)
function fly(f, seconds, axis=0, boost=false, brake=false) {
  for (let i=0; i<Math.round(seconds/step); ++i) f.tick({axis,boost,brake})
  return f
}
const launch = glider => {
  const f = new Flight(glider)
  f.start()
  return f
}
// Open water south of the start line, far from every rock and gate.
const open = (glider, speed=0) => {
  const f = launch(glider)
  f.z = 4000
  f.speed = speed
  return f
}

test('three gliders are specified in SI units', () => {
  assert.deepEqual(gliders.map(g => g.id),['vector','swift','titan'])
  assert.deepEqual(gliders.map(g => g.name),['Вектор','Стриж','Титан'])
  for (const g of gliders) {
    assert.match(g.trait,/[а-яё]/i)
    assert.ok(g.mass>100 && g.mass<2000)
    assert.ok(g.cruise>60 && g.cruise<g.topSpeed && g.topSpeed<160)
  }
  assert.equal(vector.cruise,cruise)
  assert.equal(vector.topSpeed,topSpeed)
  assert.ok(swift.mass<vector.mass && vector.mass<titan.mass)
  assert.ok(swift.topSpeed<vector.topSpeed && vector.topSpeed<titan.topSpeed)
})

test('the selected glider is kept on restart and reproduces its run', () => {
  assert.equal(new Flight().glider,vector)
  const poses = gliders.map(g => {
    const f = fly(launch(g),3.1)
    const pose = f.pose
    f.start()
    assert.equal(f.glider,g)
    assert.equal(f.time,0)
    assert.deepEqual(fly(f,3.1).pose,pose)
    return pose
  })
  // Light Swift is quickest off the line, heavy Titan the slowest.
  assert.ok(poses[1].z<poses[0].z && poses[0].z<poses[2].z)
})

test('speed builds gradually to each glider\'s own cruise and top speed', () => {
  const early = gliders.map(g => fly(open(g),1).speed)
  assert.ok(early[1]>early[0] && early[0]>early[2])
  for (const g of gliders) {
    close(fly(open(g),12).speed,g.cruise,.05)
    const f = open(g)
    f.energy = 1e9 // unlimited charge for a dyno run
    fly(f,1,0,true)
    assert.ok(f.speed<g.topSpeed-20)
    fly(f,8,0,true)
    close(f.speed,g.topSpeed,.5)
  }
})

test('releasing the booster coasts down instead of snapping to cruise', () => {
  for (const g of gliders) {
    const f = open(g)
    f.energy = 1e9
    fly(f,9,0,true)
    fly(f,.25)
    assert.ok(f.speed>g.cruise+25)
    fly(f,8)
    close(f.speed,g.cruise,1)
  }
})

const sweep = (g, speed, boost, seconds) => {
  const f = open(g,speed)
  f.energy = 1e9
  let slip = 0
  for (let i=0; i<Math.round(seconds/step); ++i) {
    fly(f,step,1,boost)
    slip = Math.max(slip,Math.abs(f.slip))
  }
  return {course:f.course, slip, speed:f.speed}
}

test('turning costs speed through lateral load and induced drag', () => {
  for (const g of gliders) {
    const straight = fly(open(g,g.cruise),1.5).speed
    close(straight,g.cruise,.01)
    assert.ok(sweep(g,g.cruise,false,1.5).speed<straight-1.5)
  }
})

test('heavy Titan turns wider and drifts more at full power than light Swift', () => {
  const drift = gliders.map(g => sweep(g,g.topSpeed,true,1))
  assert.ok(drift[1].course>drift[0].course && drift[0].course>drift[2].course)
  assert.ok(drift[2].slip>drift[1].slip)
})

test('momentum carries the course through control release and the drift washes out', () => {
  for (const g of gliders) {
    const f = fly(open(g,g.cruise),.6,1)
    const slip = f.slip, course = f.course
    fly(f,step*6)
    assert.ok(f.slip>slip*.3 && f.course>course)
    fly(f,1.5)
    assert.ok(Math.abs(f.slip)<.01)
  }
})

test('brakes arrest every glider at the approach speed, lighter ones in less water', () => {
  const stop = gliders.map(g => {
    const f = open(g,g.cruise), start = f.travel
    while (f.speed>approachSpeed+3 && f.time<20) fly(f,step,0,false,true)
    const distance = f.travel-start
    fly(f,7,0,false,true)
    close(f.speed,approachSpeed,.5)
    return distance
  })
  assert.ok(stop[1]<stop[0] && stop[0]<stop[2])
})

test('sustained boost opens the turning circle instead of doubling the lateral load', () => {
  for (const g of gliders) {
    const radius = boost => {
      const f = open(g, boost ? g.topSpeed : g.cruise)
      f.boost = Number(boost)
      let last = 0, peak = 0
      for (let i=0; i<2.8/step; ++i) {
        const heading = f.course
        fly(f,step,1,boost)
        last = (f.course-heading)/step
        peak = Math.max(peak,last*f.speed)
      }
      assert.ok(peak <= 1.03*g.sideForce/g.mass, g.id+' excessive load '+peak)
      assert.ok(f.bank>.37 && f.slip>0 && f.slip<.25)
      return f.speed/last
    }
    const cruiseRadius = radius(false)
    assert.ok(radius(true) > 1.8*cruiseRadius)
  }
})

test('increasing mass alone reduces initial acceleration under the same thrust', () => {
  const heavy = open({...vector,mass:2*vector.mass})
  const base = open(vector)
  fly(heavy,step)
  fly(base,step)
  close(heavy.speed*2,base.speed)
})

// Vector is covered by the original time trials in flight.test.mjs.
for (const glider of gliders.slice(1)) for (const boost of [false,true])
  test(glider.id+' completes the keyboard time trial '+(boost?'at full power':'at cruise'), () => {
    const f = launch(glider)
    while (f.phase==='flying' && f.time<100) fly(f,.1,aim(f).axis,boost)
    assert.equal(f.phase,'finished')
    assert.equal(f.next,gates.length)
    assert.equal(f.hits,0)
    assert.equal(f.misses,0)
    assert.ok(f.time<(boost?62:85))
  })
