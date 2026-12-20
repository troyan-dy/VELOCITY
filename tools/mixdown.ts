import { Flight } from '../src/flight.ts'
import type { Input } from '../src/skimmer.ts'
import { Mixer } from '../src/sound.ts'

declare const controls: Input[]
declare global {
  interface Window { take?: string[] }
}

// Render the same Web Audio graph used in the race. Offline time follows the
// input log rather than the wall-clock time needed to encode each screenshot.
async function mixdown() {
  const hz = 48000
  const frames = controls.length*(hz/10)
  const ctx = new OfflineAudioContext(2,frames,hz)
  const sound = new Mixer(ctx)
  const flight = new Flight()
  flight.start()
  let tick = 0
  flight.onCue = cue=>sound.cue(cue,tick/120)
  for(const input of controls) {
    for(let i=0;i<12;++i) {
      if(tick%2===0) sound.update(flight,false,tick/120)
      if(flight.coasting) flight.coast()
      else flight.tick(input)
      tick++
    }
  }
  const buffer = await ctx.startRendering()
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1)
  const chunks = []
  for(let i=0; i<frames; i+=8192) {
    const n = Math.min(8192,frames-i)
    const pcm = new Int16Array(n*2)
    for(let j=0;j<n;++j) {
      pcm[j*2] = Math.max(-1,Math.min(1,left[i+j]))*32767
      pcm[j*2+1] = Math.max(-1,Math.min(1,right[i+j]))*32767
    }
    chunks.push(btoa(String.fromCharCode(...new Uint8Array(pcm.buffer))))
  }
  window.take = chunks
}
void mixdown()
