// Test-only pilot. It only sees ordinary race telemetry, steers by tapping
// the two keys and cannot write to the simulation or to a browser page.
import { angle, bearing, gates } from '../src/course.ts'

function sight(state, index, threshold) {
  const g = gates[index]
  if (!g) return {error: 0, distance: 0, axis: 0}
  const dx = g.x-state.x, dz = g.z-state.z
  const distance = Math.hypot(dx,dz)
  const direction = bearing(dx,dz)
  const remaining = Math.min(.195, distance/Math.max(1,state.speed)*.63)
  const slip = angle(state.yaw-state.course)
  const forecast = state.yaw + state.rate*.064
  const miss = Math.sin(direction - state.course)*state.speed*remaining
  const error = angle(direction-forecast) + Math.atan2(miss,Math.max(12,distance))
  const deadZone = threshold + Math.min(.098,Math.abs(slip)*.109)
  const axis = Math.abs(error)>deadZone && distance>13 ? Math.sign(error) : 0
  return {error, distance, axis}
}

export function aim(state, threshold = .024, lookAhead = .32) {
  const current = sight(state,state.next,threshold)
  // The next two gates are visible in succession. Begin banking towards
  // the second one just before passing through the first.
  if (state.next+1 < gates.length && current.distance < state.speed*lookAhead &&
      Math.abs(current.error) < .29)
    return sight(state,state.next+1,threshold)
  return current
}
