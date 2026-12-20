import { clamp, random } from './course.ts'
import type { Cue, Flight } from './flight.ts'

// One persistent synthesis graph. A restart changes envelopes, never adds loops.
export class Sound {
  private ctx?: AudioContext
  private master!: GainNode
  private motor!: GainNode
  private engines: OscillatorNode[] = []
  private air!: GainNode
  private surf!: GainNode
  private wind!: BiquadFilterNode
  private active = false
  muted = false

  unlock() {
    if (this.muted || !window.AudioContext) return
    if (!this.ctx) {
      const ctx = this.ctx = new AudioContext()
      this.master = ctx.createGain()
      this.master.gain.value = 0
      this.master.connect(ctx.destination)
      this.motor = ctx.createGain()
      this.motor.gain.value = 0
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 690
      filter.Q.value = 1.8
      this.motor.connect(filter).connect(this.master)
      for (const type of ['triangle','sine','triangle'] as const) {
        const node = ctx.createOscillator()
        node.type = type
        node.connect(this.motor)
        node.start()
        this.engines.push(node)
      }

      const rng = random(74271)
      const buffer = ctx.createBuffer(1,ctx.sampleRate*4,ctx.sampleRate)
      const pcm = buffer.getChannelData(0)
      for (let i=0; i<pcm.length; i++) pcm[i] = 2*rng()-1
      const noise = ctx.createBufferSource()
      noise.buffer = buffer
      noise.loop = true
      this.wind = ctx.createBiquadFilter()
      this.wind.type = 'bandpass'
      this.wind.Q.value = .61
      const ocean = ctx.createBiquadFilter()
      ocean.type = 'highpass'
      ocean.frequency.value = 2900
      this.air = ctx.createGain()
      this.surf = ctx.createGain()
      this.air.gain.value = this.surf.gain.value = 0
      noise.connect(this.wind).connect(this.air).connect(this.master)
      noise.connect(ocean).connect(this.surf).connect(this.master)
      noise.start()
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
  }

  update(f: Flight) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    const live = (f.phase === 'flying' || f.phase === 'finished') && !this.muted
    if (live !== this.active) {
      this.active = live
      this.master.gain.setTargetAtTime(live ? .43 : 0,t,.025)
    }
    const power = f.phase === 'flying' ? clamp(f.speed/122) : 0
    const rpm = 42 + power * 82 + f.boost * 8 + Math.sin(f.time*8)*1.3
    for (let i=0; i<3; ++i)
      this.engines[i].frequency.setTargetAtTime(rpm*[1,1.012,2.994][i],t,.052)
    this.motor.gain.setTargetAtTime(f.phase === 'flying' ? .036+power*.036 : 0,t,.065)
    this.air.gain.setTargetAtTime(power*(.22+f.boost*.14),t,.08)
    this.wind.frequency.setTargetAtTime(175 + power*770,t,.09)
    this.surf.gain.setTargetAtTime(power*(.046+.08*Math.abs(f.bank)+.012*Math.sin(f.time*8)),t,.087)
  }

  cue(event: Cue) {
    if (!this.ctx || this.muted) return
    const ctx = this.ctx, t = ctx.currentTime
    const tones: Record<Cue,number[]> = {
      center: [784,1175,1568], gate:[587,880], miss:[220,165], impact:[95,55], graze:[139,80], return:[392,587], finish:[587,740,880,1175,1480],
    }
    const harsh = event === 'impact' || event === 'graze' || event === 'miss'
    tones[event].forEach((hz,i) => {
      const time = t+i*(event === 'finish' ? .112 : .051)
      const note = ctx.createOscillator(), envelope = ctx.createGain()
      note.type = harsh ? 'triangle' : 'sine'
      note.frequency.setValueAtTime(hz*(harsh ? 1.58 : .88),time)
      note.frequency.exponentialRampToValueAtTime(hz,time+.061)
      envelope.gain.setValueAtTime(0,time)
      envelope.gain.linearRampToValueAtTime(harsh ? .25 : .124,time+.012)
      envelope.gain.exponentialRampToValueAtTime(.0001,time+(event === 'finish' ? 1.3 : .51))
      note.connect(envelope).connect(this.master)
      note.start(time)
      note.stop(time+1.4)
      note.onended = () => { note.disconnect(); envelope.disconnect() }
    })
  }
  get status() { return { state: this.ctx?.state || 'idle', engines:this.engines.length, muted:this.muted } }
}
