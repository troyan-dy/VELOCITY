// Test-only pilot. It only sees ordinary race telemetry, steers by tapping
// the two keys and cannot write to the simulation or to a browser page.
import { angle, bearing, courses } from '../src/course.ts'
import { gliders } from '../src/gliders.ts'

function sight(state, gates, glider, index, threshold) {
  const g = gates[index]
  if (!g) return {error: 0, distance: 0, axis: 0}
  const dx = g.x-state.x, dz = g.z-state.z
  const distance = Math.hypot(dx,dz)
  const direction = bearing(dx,dz)
  const remaining = Math.min(.195, distance/Math.max(1,state.speed)*.63)
  const slip = angle(state.yaw-state.course)
  // A slower hull keeps rotating longer after the key is released.
  const forecast = state.yaw + state.rate*.064/(glider?.agility ?? 1)
  const miss = Math.sin(direction - state.course)*state.speed*remaining
  const error = angle(direction-forecast) + Math.atan2(miss,Math.max(12,distance))
  const deadZone = threshold + Math.min(.098,Math.abs(slip)*.109)
  const axis = Math.abs(error)>deadZone && distance>13 ? Math.sign(error) : 0
  return {error, distance, axis}
}

// The course comes from the fourth argument, a live Flight (state.track) or
// HUD telemetry (state.trackId), else the original strait. The glider comes
// from state.glider or state.gliderId; without either, Vector's handling.
export function aim(state, threshold = .024, lookAhead = .32,
  track = state.track ?? courses.find(c => c.id === state.trackId) ?? courses[0]) {
  const {gates} = track
  const glider = state.glider ?? gliders.find(g => g.id === state.gliderId)
  const current = sight(state,gates,glider,state.next,threshold)
  // The next two gates are visible in succession. Begin banking towards
  // the second one just before passing through the first.
  // Above cruise, a load-limited turn has to start earlier.
  const lead = lookAhead + .13*Math.max(0, Math.min(1,(state.speed-90)/40))
  if (state.next+1 < gates.length && current.distance < state.speed*lead/(glider?.turn ?? 1) &&
      Math.abs(current.error) < .29)
    return sight(state,gates,glider,state.next+1,threshold)
  return current
}
