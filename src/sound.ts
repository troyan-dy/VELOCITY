import { clamp, random } from './course.ts'
import type { Cue, Flight } from './flight.ts'
import { gliders } from './gliders.ts'

interface Rotor {
  side: number
  main: OscillatorNode
  compressor: OscillatorNode
  tone: GainNode
  blade: GainNode
  pipe: BiquadFilterNode
  pressure: GainNode
}

function gain(ctx:BaseAudioContext,level=0) {
  const node=ctx.createGain()
  node.gain.value=level
  return node
}

function filter(ctx:BaseAudioContext,type:BiquadFilterType,hz:number,q:number) {
  const node=ctx.createBiquadFilter()
  node.type=type
  node.frequency.value=hz
  node.Q.value=q
  return node
}

function texture(ctx:BaseAudioContext) {
  const rng=random(74271)
  const buffer=ctx.createBuffer(2,Math.round(ctx.sampleRate*5.61),ctx.sampleRate)
  // Correlated low frequencies and independent air hiss in each ear.
  const a=buffer.getChannelData(0), b=buffer.getChannelData(1)
  let pressure=0
  for(let i=0;i<a.length;i++) {
    pressure=pressure*.96+(rng()-.5)*.064
    a[i]=(rng()-.5)*1.58+pressure
    b[i]=(rng()-.5)*1.58+pressure
  }
  return buffer
}

// The live race and offline playback share one Web Audio graph. The rotors,
// jet pressure, slipstream and sea have independent response times.
export class Mixer {
  private ctx: BaseAudioContext
  private master: GainNode
  private rotors: Rotor[] = []
  private air: GainNode
  private surf: GainNode
  private brake: GainNode
  private wind: BiquadFilterNode
  private spray: StereoPannerNode
  private exhaust: GainNode
  private buffer: AudioBuffer
  private lastUpdate = -1
  private burning = false
  private active = false
  private gate = 0
  private voices = new Set<AudioScheduledSourceNode>()

  constructor(ctx: BaseAudioContext) {
    this.ctx=ctx
    this.master=gain(ctx)
    const limiter=ctx.createDynamicsCompressor()
    limiter.threshold.value=-9
    limiter.knee.value=9
    limiter.ratio.value=5
    limiter.attack.value=.004
    limiter.release.value=.13
    this.master.connect(limiter).connect(ctx.destination)
    this.buffer=texture(ctx)
    const noise=ctx.createBufferSource()
    noise.buffer=this.buffer
    noise.loop=true
    const waveform=ctx.createPeriodicWave(
      new Float32Array(10), new Float32Array([0,.78,.225,.274,.085,.133,.037,.036,.031,.061]))
    for(const side of [-1,1]) {
      const main=ctx.createOscillator(), compressor=ctx.createOscillator()
      main.setPeriodicWave(waveform)
      main.detune.value=side*12
      const spatial=ctx.createStereoPanner()
      spatial.pan.value=side*.51
      spatial.connect(this.master)
      const tone=gain(ctx), blade=gain(ctx), pressure=gain(ctx)
      const pipe=filter(ctx,'bandpass',188,1.04)
      main.connect(tone).connect(spatial)
      compressor.connect(blade).connect(spatial)
      noise.connect(pipe).connect(pressure).connect(spatial)
      main.start()
      compressor.start()
      this.rotors.push({side,main,compressor,tone,blade,pressure,pipe})
    }
    this.wind=filter(ctx,'lowpass',820,.31)
    this.air=gain(ctx)
    this.surf=gain(ctx)
    this.exhaust=gain(ctx)
    this.brake=gain(ctx)
    this.spray=ctx.createStereoPanner()
    noise.connect(this.wind).connect(this.air).connect(this.master)
    noise.connect(filter(ctx,'bandpass',3110,.832)).connect(this.surf).connect(this.spray).connect(this.master)
    noise.connect(filter(ctx,'lowpass',151,1.66)).connect(this.exhaust).connect(this.master)
    noise.connect(filter(ctx,'bandpass',1390,1.27)).connect(this.brake).connect(this.master)
    noise.start()
  }

  reset() {
    for (const voice of this.voices) voice.stop()
    this.voices.clear()
    this.gate=0
    this.lastUpdate=-1
    this.burning=false
  }

  update(f: Flight, muted=false, t=this.ctx.currentTime) {
    const live=(f.phase==='flying' || f.phase==='finished') && !muted
    if(live!==this.active) {
      this.active=live
      this.master.gain.setTargetAtTime(live ? .624 : 0,t,.021)
    } else if(t-this.lastUpdate<.01 && f.time>0 && f.phase==='flying') return
    this.lastUpdate=t
    this.gate=f.next
    const flying=f.phase==='flying'
    const tail=f.coasting ? f.sample(1) : null
    const state=tail??f
    // Each hull reaches full slipstream at its own top speed. Heavier rotors
    // run a little lower in pitch, lighter ones a little higher.
    const glider=f.glider
    const flow=flying||tail ? clamp(state.speed/glider.topSpeed) : 0
    const voice=(gliders[0].mass/glider.mass)**.25
    const bank=Math.abs(state.bank)
    const gust=.06*Math.sin(state.time*2.39)+.041*Math.sin(state.time*7.7+.61)+.057*Math.sin(state.time*.79)
    for(const r of this.rotors) {
      const load=tail ? (r.side<0 ? tail.left : tail.right)*flow : flying ? f.thrust(r.side) : 0
      const flutter=Math.sin(state.time*5.16+r.side*2.)*.71+Math.sin(state.time*1.713)*.83
      const fundamental=(30+64*state.rpm+load*5+flutter)*voice
      r.main.frequency.setTargetAtTime(fundamental,t,.073)
      r.compressor.frequency.setTargetAtTime((190+state.rpm*694+load*57+12*r.side+flutter*3)*voice,t,.122)
      r.tone.gain.setTargetAtTime((flying ? .017 : .017*flow)+.053*load,t,.062)
      r.blade.gain.setTargetAtTime(load*(.012+.006*state.boost),t,.072)
      r.pipe.frequency.setTargetAtTime((116+state.rpm*173+load*137+r.side*21)*voice,t,.035)
      r.pressure.gain.setTargetAtTime(load*(.199+gust*.49),t,.058)
    }
    this.air.gain.setTargetAtTime(flow*(.168+gust*.34+bank*.132),t,.083)
    this.wind.frequency.setTargetAtTime(322+flow*977+bank*578,t,.085)
    this.surf.gain.setTargetAtTime(flow*(.059+.067*bank+.062*gust),t,.082)
    this.spray.pan.setTargetAtTime(state.bank*.87,t,.071)
    this.brake.gain.setTargetAtTime(flow*state.brake*.273,t,.052)
    this.exhaust.gain.setTargetAtTime(flying ? f.power*(.335+.223*f.boost) : flow*.236,t,.073)

    if(f.boost>.23 && !this.burning && live && flying) {
      this.burning=true
      this.sweep(t,195,1310,.742,.422,.73)
      this.sweep(t+.045,318,79,1.21,.524,.69)
    }
    if(f.boost<.12 || !flying) this.burning=false
  }

  private sweep(t:number, start:number, end:number, q:number, level:number, duration:number) {
    const ctx=this.ctx
    const source=ctx.createBufferSource(), envelope=gain(ctx)
    source.buffer=this.buffer
    const band=filter(ctx,'bandpass',start,q)
    band.frequency.setValueAtTime(start,t)
    band.frequency.exponentialRampToValueAtTime(end,t+duration)
    envelope.gain.setValueAtTime(0,t)
    envelope.gain.linearRampToValueAtTime(level,t+Math.min(.038,duration*.18))
    envelope.gain.exponentialRampToValueAtTime(.0001,t+duration)
    source.connect(band).connect(envelope).connect(this.master)
    source.start(t,.572)
    source.stop(t+duration+.01)
    this.voices.add(source)
    source.onended=()=>{
      this.voices.delete(source)
      source.disconnect()
      band.disconnect()
      envelope.disconnect()
    }
  }

  private ping(t:number, hz:number, level:number, duration:number, glide=.97, pan=0) {
    const ctx=this.ctx
    const osc=ctx.createOscillator(), envelope=gain(ctx), panner=ctx.createStereoPanner()
    panner.pan.value=pan
    osc.frequency.setValueAtTime(hz,t)
    osc.frequency.exponentialRampToValueAtTime(hz*glide,t+duration*.69)
    envelope.gain.setValueAtTime(0,t)
    envelope.gain.linearRampToValueAtTime(level,t+.012)
    envelope.gain.exponentialRampToValueAtTime(.0001,t+duration)
    osc.connect(envelope).connect(panner).connect(this.master)
    osc.start(t)
    osc.stop(t+duration+.01)
    this.voices.add(osc)
    osc.onended=()=>{
      this.voices.delete(osc)
      osc.disconnect()
      envelope.disconnect()
      panner.disconnect()
    }
  }

  cue(event: Cue, t=this.ctx.currentTime) {
    if(event==='impact' || event==='graze') {
      const hard=event==='impact'
      this.sweep(t,hard?3300:4630,hard?330:865,.84,hard ? .74 : .38,hard ? .497 : .245)
      this.ping(t,hard?144:219,hard ? .39 : .119,.319,.262)
      this.sweep(t+.049,819,115,2.1,hard ? .69 : .38,.56)
      return
    }
    if(event==='finish') {
      for(const [i,hz] of [293.66,440,587.33,739.99,880,1174.66].entries())
        this.ping(t+.113*i,hz,.133,1.34,.998,i%2 ? .28 : -.28)
      this.sweep(t,1870,214,.66,.54,1.316)
      return
    }
    if(event==='miss'||event==='return') {
      this.ping(t,288,.096,.316,.644)
      this.ping(t+.063,197,.105,.405,.644)
      return
    }
    const note=[587.33,659.26,739.99,880,739.99,659.26,493.88,440][this.gate%8]
    this.sweep(t,1418,119,.793,.249,.64)
    this.ping(t,note,event==='center' ? .114 : .074,.482,.964,-.129)
    if(event==='center') {
      this.ping(t+.053,note*1.5,.058,.462,.981,.338)
      this.ping(t+.101,note*2.011,.034,.57,.994,-.408)
    }
  }

  get engineCount(){ return this.rotors.length }
  get cueCount(){ return this.voices.size }
}

export class Sound {
  private ctx?: AudioContext
  private mixer?: Mixer
  muted = false

  unlock() {
    if(this.muted || !window.AudioContext) return
    if(!this.ctx) {
      this.ctx = new AudioContext()
      this.mixer = new Mixer(this.ctx)
    }
    if (this.ctx.state==='suspended') void this.ctx.resume().catch(()=>{})
  }

  update(f: Flight) {
    this.mixer?.update(f,this.muted)
  }

  reset() {
    this.mixer?.reset()
  }

  cue(event: Cue) {
    if(!this.muted) this.mixer?.cue(event)
  }

  get status() {
    return {state:this.ctx?.state || 'idle',engines:this.mixer?.engineCount ?? 0,
      voices:this.mixer?.cueCount ?? 0,muted:this.muted}
  }
}
