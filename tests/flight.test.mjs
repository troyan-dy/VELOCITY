import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight, cruise, formatTime, penalty, step, topSpeed } from '../src/flight.ts'
import { approachSpeed } from '../src/skimmer.ts'
import { at, contact, finish, gates, plane } from '../src/course.ts'
import { aim } from './pilot.mjs'

const flight = () => {
  const f = new Flight()
  f.start()
  return f
}
function fly(f, seconds, axis=0, boost=false, brake=false) {
  for(let i=0; i<Math.round(seconds/step); ++i) f.tick({axis,boost,brake})
  return f
}
const close = (x,y,tol=1e-5) => assert.ok(Math.abs(x-y)<tol, x+' vs '+y)

test('route is clear but a hands-off ship flies straight through the first bend', () => {
  for (let s=0; s<=finish; ++s) {
    const p = at(s)
    assert.equal(contact(p.x,p.z,p.yaw),0)
  }
  const f = fly(flight(),6.5)
  close(f.x,0)
  close(f.yaw,0)
  close(f.course,0)
  assert.ok(f.side < -100)
  assert.equal(f.next,2)
  assert.equal(f.misses,1)
  assert.equal(f.total,f.time+penalty)
  assert.equal(formatTime(59.9998),'01:00,000')
})

test('port and starboard are symmetric. A tap changes heading after release', () => {
  for (const sign of [-1,1]) {
    const f = fly(flight(),1)
    fly(f,.4,sign)
    assert.ok(sign*f.rate>.9 && sign*f.bank>.23)
    assert.ok(sign*f.yaw > sign*f.course)
    fly(f,.82)
    const previous = f.pose
    fly(f,.25)
    close(f.yaw,previous.yaw,.0001)
    assert.ok((f.x-previous.x)*sign>5)
    assert.ok(Math.abs(f.slip)<.002)
  }
})

test('braking overrides boost and arrests at approach speed. Releasing it restores cruise speed', () => {
  const f = fly(flight(),2.3,0,true)
  assert.ok(f.speed>cruise+20 && f.speed<topSpeed)
  const charge = f.energy, fast = f.speed
  fly(f,1.3,0,true,true)
  assert.ok(f.speed<fast-45 && f.speed>approachSpeed)
  fly(f,5,0,true,true)
  close(f.speed,approachSpeed,.3)
  close(f.energy,charge)
  fly(f,7)
  close(f.speed,cruise,.3)
})

for (const boost of [false,true]) test('human-scale key pulses complete all gates '+(boost?'at full power':'at cruise'), () => {
  const f = flight()
  while (f.phase==='flying' && f.time<100) fly(f,.1,aim(f).axis,boost)
  assert.equal(f.phase,'finished')
  assert.equal(f.next,gates.length)
  assert.equal(f.misses+f.hits,0)
  assert.ok(f.centered>=33)
  assert.ok(f.energy>0)
  close(plane(gates.at(-1),f.x,f.z).forward,0)
  assert.ok(f.time < (boost?55:80))
})

test('crossing happens in 3D world coordinates once even at full speed', () => {
  for(const [index,offset,event] of [[0,0,'center'],[10,-10,'gate'],[24,24,'miss']]) {
    const g = gates[index], p = at(g.s,g.side+offset)
    const f = flight(), events = []
    f.next = index
    f.x = p.x-.17*Math.sin(g.yaw)
    f.z = p.z+.17*Math.cos(g.yaw)
    f.yaw = f.course = g.yaw
    f.speed = topSpeed
    f.s = 0 // chart station deliberately stale
    f.onCue = e => events.push(e)
    fly(f,.05,0,true)
    assert.deepEqual(events,[event])
    assert.equal(f.next,index+1)
  }
})

test('a rock strike is counted once, then recovery returns control safely', () => {
  const f = flight()
  while (!f.hits && f.time<10) fly(f,.05)
  assert.equal(f.hits,1)
  assert.ok(f.speed<45)
  fly(f,1.2)
  assert.equal(f.hits,1)
  assert.equal(contact(f.x,f.z,f.yaw),0)
  assert.ok(Math.abs(f.side)<20)
})

test('manual recovery preserves race time and never grants a checkpoint', () => {
  const f = fly(flight(),6.51)
  f.returnToRace()
  const t = f.time, next = f.next
  fly(f,.4)
  assert.equal(f.next,next)
  assert.equal(f.hits,0)
  assert.ok(f.time>t && f.speed<45 && Math.abs(f.side)<4)
})

test('pause is inert and restart reproduces the approach with no prior history', () => {
  const f = fly(flight(),3.1)
  const pose = f.pose
  f.phase = 'paused'
  fly(f,.1,1,true)
  assert.deepEqual(f.pose,pose)
  f.start()
  fly(f,3.1)
  assert.deepEqual(f.pose,pose)
})

test('sampling between physics ticks moves the image without altering the flight', () => {
  const f = fly(flight(),2.46)
  fly(f,.28,1,true)
  const prior = f.history.at(-2), current = f.pose
  const p = f.sample(.33)
  close(p.x,prior.x+(current.x-prior.x)*.33)
  close(p.camYaw,prior.camYaw+(current.camYaw-prior.camYaw)*.33)
  close(p.right,prior.right+(current.right-prior.right)*.33)
  assert.deepEqual(f.pose,current)
  assert.ok(p.left>p.right)
})

test('braked full lock can turn around away from the course with no scripted return', () => {
  const f = fly(flight(),2.43,1,false,true)
  assert.ok(f.z>0 && f.yaw>Math.PI && f.next===0)
  assert.equal(f.hits+f.misses,0)
  fly(f,1.56,1,false,true)
  assert.ok(f.yaw>5.85 && f.x>-12)
  assert.equal(f.next,0)
})

test('crossing the extension of a gate far out at sea does not advance the race', () => {
  const f = flight()
  f.x = -310
  f.z = -214
  f.speed = cruise
  fly(f,.5)
  assert.equal(f.next,0)
  f.returnToRace()
  fly(f,.24)
  assert.ok(f.s < gates[0].s-80)
  assert.equal(f.next,0)
})

test('a glancing strike sheds speed but retains position and deflects once', () => {
  const f=fly(flight(),1)
  fly(f,.35,-1)
  const before=fly(f,2.85).pose
  assert.ok(before.x< -45 && before.yaw<0 && !f.hits)
  fly(f,step)
  assert.equal(f.hits,1)
  assert.equal(f.notice,'graze')
  assert.ok(f.strike.impulse<.35)
  assert.ok(Math.hypot(f.x-before.x,f.z-before.z)<2)
  assert.ok(f.course>0 && f.course<.24 && f.speed>55 && f.speed<80)
  fly(f,.8)
  assert.equal(f.hits,1)
  assert.ok(f.side< -22 && f.x< -36)
  assert.equal(contact(f.x,f.z,f.yaw),0)
})

test('camera lead stays smooth when the pilot reverses lock at speed', () => {
  const f=fly(flight(),2)
  let last=0, previous=0
  for(let i=0;i<60;++i) {
    fly(f,1/60,i<32?1:-1)
    const delta=720*(f.camLead-last)
    assert.ok(Math.abs(delta)<6)
    assert.ok(Math.abs(delta-previous)<2.1)
    last=f.camLead
    previous=delta
  }
  assert.ok(f.rate< -1.1)
})

test('coast past the finish leaves the clock and the scored pose fixed', () => {
  const f=flight()
  while(f.phase==='flying'&&f.time<100) fly(f,.1,aim(f).axis,true)
  const scored=f.pose,total=f.total
  let speed=f.speed
  while(f.coasting) {
    f.coast()
    const frame=f.sample(1)
    assert.ok(frame.speed<=speed)
    speed=frame.speed
    assert.equal(contact(frame.x,frame.z,frame.yaw,frame.bank,frame.y),0)
  }
  assert.ok(speed<2)
  assert.ok(f.sample(1).travel>scored.travel+40)
  assert.deepEqual(f.pose,scored)
  assert.equal(f.total,total)
  f.start()
  assert.equal(f.afterFlag,0)
})
