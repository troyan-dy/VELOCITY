import './style.css'
import './minimap.css'
import './menu.css'
import { Flight, step } from './flight.ts'
import type { Course, Glider } from './flight.ts'
import { $, dashboard, read, save, screens, soundIcon } from './dashboard.ts'
import { Menu, menuMove } from './menu.ts'
import { Minimap } from './minimap.ts'
import { createPreferences } from './preferences.ts'
import type { RecordResult } from './preferences.ts'
import { Sound } from './sound.ts'
import { World } from './render/world.ts'

function boot() {
  const params = new URLSearchParams(location.search)
  const stepped = params.has('step')
  const canvas = $<HTMLCanvasElement>('#ocean')
  const world = new World(canvas)
  const sound = new Sound()
  const preferences = createPreferences()
  let choice = preferences.selection()
  let f = new Flight(choice.glider, choice.track)
  let minimap = new Minimap($('#minimap'), choice.track)
  let result: RecordResult | null = null
  // Pairs whose best time could not be stored; it then lasts for this window.
  const unsaved = new Set<string>()
  const keys = new Set<string>()
  const frames: number[] = []
  let accumulator = 0, last = performance.now(), lastFrame = last
  let menuTime = 0
  let lost = false
  let shown = ''
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const pair = () => choice.glider.id + '.' + choice.track.id
  sound.muted = read('velocity.mute') === 'yes'
  soundIcon(sound.muted)
  world.select(choice.track, choice.glider.id)
  listen()
  const menu = new Menu(document, select)
  menu.show(choice.glider, choice.track)

  function listen() {
    f.onCue = event => sound.cue(event)
  }

  function standing() {
    return {
      best: preferences.best(choice.glider, choice.track),
      session: unsaved.has(pair()),
      result,
    }
  }

  function draw(fraction = 1) {
    if(!lost) world.draw(f,fraction,menuTime/1000)
    if (f.phase === 'flying') minimap.update(f)
    dashboard(f)
    sound.update(f)
  }

  function refresh() {
    keys.clear()
    if (f.phase !== shown) {
      shown = f.phase
      $('#panel').scrollTop = 0
      // A control on the previous screen must not catch the next key press.
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body) active.blur()
    }
    screens(f, standing())
    draw()
    last = lastFrame = performance.now()
    accumulator = 0
  }

  // The scene changes only on the start screen, never during a race.
  function select(glider: Glider, track: Course) {
    if (f.phase !== 'ready' || lost) return
    preferences.choose(glider, track)
    const previous = f.track.id
    choice = preferences.selection()
    if (choice.track.id !== previous) minimap = new Minimap($('#minimap'), choice.track)
    world.select(choice.track, choice.glider.id)
    f = new Flight(choice.glider, choice.track)
    listen()
    result = null
    menu.show(choice.glider, choice.track)
    refresh()
  }

  // Leaves a paused or finished race for the selection screen, no reload.
  function hangar() {
    if (lost || (f.phase !== 'paused' && f.phase !== 'finished')) return
    sound.reset()
    f = new Flight(choice.glider, choice.track)
    listen()
    result = null
    frames.length = 0
    refresh()
  }

  function restart() {
    sound.unlock()
    sound.reset()
    // Retries a selection write that may have failed before.
    preferences.choose(choice.glider, choice.track)
    result = null
    f.start()
    frames.length = 0
    refresh()
  }
  function pause() {
    if (f.phase !== 'flying') return
    f.phase = 'paused'
    refresh()
  }
  function resume() {
    if(f.phase !== 'paused') return
    sound.unlock()
    f.phase = 'flying'
    refresh()
  }
  function primary() {
    if (lost) return
    if (f.phase === 'paused') resume()
    else if (f.phase !== 'flying') restart()
  }

  function toggle() {
    sound.muted = !sound.muted
    save('velocity.mute',sound.muted?'yes':'no')
    if(f.phase !== 'ready') sound.unlock()
    soundIcon(sound.muted)
    sound.update(f)
  }

  function simulate(ticks: number) {
    const left = keys.has('KeyA') || keys.has('ArrowLeft')
    const right = keys.has('KeyD') || keys.has('ArrowRight')
    const input = {
      axis: Number(right)-Number(left),
      boost: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      brake: keys.has('KeyS') || keys.has('ArrowDown'),
    }
    const wasPlaying = f.phase==='flying'
    for (let i=0; i<ticks; ++i) {
      if(f.coasting) f.coast()
      else if(f.phase==='flying') f.tick(input)
      else break
    }
    if (wasPlaying && f.phase==='finished') {
      result = preferences.record(choice.glider, choice.track, f.total)
      if (result.saved) unsaved.delete(pair())
      else unsaved.add(pair())
      keys.clear()
      shown = f.phase
      screens(f, standing())
    }
    if (stepped) draw()
  }

  // Integrate up to each key transition using the old state. A short
  // correction no longer disappears between slow presentation frames.
  function advanceTo(now: number) {
    if (stepped || (f.phase!=='flying' && !f.coasting) || now<=last) return
    accumulator += Math.min(.25,(now-last)/1000)
    last = now
    const ticks = Math.floor(accumulator / step)
    accumulator -= step*ticks
    if(ticks>0) simulate(ticks)
  }

  function animate(now: number) {
    const elapsed = Math.max(0,(now-lastFrame)/1000)
    lastFrame = now
    if (f.phase === 'flying' || f.coasting) {
      if (f.phase==='flying' && f.time > 1 && elapsed > 0) {
        world.sampleFrame(elapsed)
        if(params.has('metrics')) frames.push(elapsed*1000)
      }
      advanceTo(now)
      draw(accumulator/step)
    } else if (f.phase==='ready' && !document.hidden && !reducedMotion.matches && now-last>1000/30) {
      menuTime += Math.min(75,now-last)
      last=now
      draw()
    }
    requestAnimationFrame(animate)
  }

  if (stepped || params.has('metrics')) {
    // Read-only observation of the running game. Stepping below uses the same
    // input sampler, fixed tick, camera, shaders, audio and HUD as real time.
    const telemetry = () => ({
      phase:f.phase,time:f.time,s:f.s,side:f.side,lateral:f.lateral,bank:f.bank,
      x:f.x,y:f.height,z:f.z,yaw:f.yaw,course:f.course,rate:f.rate,pitch:f.pitch,brake:f.brake,
      next:f.next,speed:f.speed,energy:f.energy,centered:f.centered,misses:f.misses,
      hits:f.hits,total:f.total,notice:f.notice,
      trackId:f.track.id,gliderId:f.glider.id,gateCount:f.track.gates.length,finish:f.track.finish,
    })
    Object.defineProperty(window,'flightData',{get:telemetry})
    Object.defineProperty(window,'velocity',{get() {
      const ms = [...frames].sort((a,b)=>a-b)
      return {
        ...telemetry(),sound:sound.status,...world.stats,
        frames:ms.length,fps:ms.length*1000/ms.reduce((a,b)=>a+b,0),
        p95:ms[Math.floor(ms.length*.95)],maxMs:ms.at(-1),
      }
    }})
  }

  const manual: Record<string,number> = {Period:1,KeyV:2,KeyB:4,KeyK:12,KeyL:120,KeyJ:600}
  const actions = ['KeyA','KeyD','KeyS','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight']
  window.addEventListener('keydown', e => {
    if (lost || e.ctrlKey || e.metaKey || e.altKey) return
    const move = f.phase === 'ready' ? menuMove(e.code) : undefined
    if (move) {
      e.preventDefault()
      // One step per press: a held key must not rebuild the scene repeatedly.
      if (!e.repeat) {
        if (e.target instanceof HTMLButtonElement) e.target.blur()
        menu.move(move.kind, move.step)
      }
      return
    }
    if (actions.includes(e.code)) {
      if (!e.repeat) advanceTo(performance.now())
      if(f.phase === 'flying' && !e.repeat) keys.add(e.code)
      e.preventDefault()
      return
    }
    if (e.code === 'Backspace') e.preventDefault()
    if (e.repeat) return
    if (stepped && (f.phase==='flying' || f.coasting) && manual[e.code]) simulate(manual[e.code])
    if (e.code === 'Escape') f.phase === 'flying' ? pause() : resume()
    if (e.code === 'KeyR') restart()
    if (e.code === 'KeyM') toggle()
    if (e.code === 'KeyH' || e.code === 'Backspace') hangar()
    if (e.code === 'Space' && f.phase === 'flying') {
      e.preventDefault()
      f.returnToRace()
      keys.clear()
      return
    }
    // A focused button handles Enter and Space natively.
    if (e.target instanceof HTMLButtonElement) return
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
      e.preventDefault()
      primary()
    }
  })
  window.addEventListener('keyup', e => {
    if (keys.has(e.code)) advanceTo(performance.now())
    keys.delete(e.code)
  })
  window.addEventListener('blur',pause)
  document.addEventListener('visibilitychange',() => {if (document.hidden) pause()})
  window.addEventListener('resize',()=>{world.resize();draw()})
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault()
    lost=true
    pause()
    $('#loading').textContent='Восстанавливаем графику…'
    $('#loading').style.fontSize='1.2rem'
    $('#loading').hidden=false
  })
  canvas.addEventListener('webglcontextrestored',()=>{
    world.rebuildSky()
    world.resize()
    lost=false
    draw()
    $('#loading').hidden=true
  })
  $('#primary').addEventListener('click',primary)
  $('#sound').addEventListener('click',toggle)
  $('#hangar').addEventListener('click',hangar)
  $('#help').addEventListener('click',() => {
    const open = $('#panel').dataset.help !== 'true'
    $('#panel').dataset.help = String(open)
    $('#help').setAttribute('aria-expanded',String(open))
    $('#help').textContent = open ? 'Свернуть' : 'Как играть'
  })
  // A pointer click leaves no focus behind, so Enter still starts the race.
  // Keyboard activation (detail 0) keeps focus for Tab users.
  $('#panel').addEventListener('click',e => {
    if (e.detail > 0) (e.target as Element).closest('button')?.blur()
  })
  refresh()
  $('#loading').hidden = true
  if(!stepped) requestAnimationFrame(animate)
}

try {boot()}
catch (error) {
  $('#loading').textContent = 'Не удалось запустить VELOCITY. Проверьте поддержку WebGL 2.'
  $('#loading').style.fontSize = '1.2rem'
  console.error(error)
}
