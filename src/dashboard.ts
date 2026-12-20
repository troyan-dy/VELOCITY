import { clamp, finish, gates } from './course.ts'
import { formatTime, penalty } from './flight.ts'
import type { Flight } from './flight.ts'

export const $ = <E extends Element = HTMLElement>(q: string) => document.querySelector<E>(q)!
const panel = $('#panel'), hud = $('#hud'), cue = $('#cue')
const speed = $<SVGElement>('#speed'), flash = $('#flash')
const bar = $('#charge div'), arrow = $('#arrow')
const digits = ['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg']
const paths = [
  'M2 2 4 0H20L22 2 18 5H6Z',
  'M23 3 25 5V18L22 21 20 18V6Z',
  'M23 23 25 26V39L23 41 20 38V26Z',
  'M2 42 6 39H18L22 42 20 44H4Z',
  'M1 23 5 26V38L2 41 0 39V26Z',
  'M2 3 5 6V18L2 21 0 18V5Z',
  'M3 22 6 19.5H18L21 22 18 24.5H6Z',
]
const segments = Array.from({length:3},(_,i) => paths.map((d,k) => {
  const part = document.createElementNS('http://www.w3.org/2000/svg','path')
  part.setAttribute('d',d)
  part.setAttribute('transform','translate('+(i*34+9)+' 0) skewX(-11)')
  speed.append(part)
  return {part, key: 'abcdefg'[k]}
}))
let last = ''
const bestKey = 'velocity.tide.best.v1'
export function read(key: string) {
  try {return localStorage.getItem(key)}
  catch {return null}
}
export function save(key: string, value: string) {
  try {localStorage.setItem(key,value);return true}
  catch {return false}
}
const initial = Number(read(bestKey))
let best = initial > 0 && isFinite(initial) ? initial : Infinity

export function soundIcon(muted: boolean) {
  $('#sound span').textContent = muted ? 'Звук выключен' : 'Звук включён'
  $('#sound').setAttribute('aria-pressed',String(!muted))
}

export function screens(f: Flight) {
  panel.hidden = f.phase === 'flying'
  hud.hidden = !panel.hidden
  panel.dataset.phase = f.phase
  flash.style.opacity = '0'
  $('#result').hidden = f.phase !== 'finished'
  $('#controls').hidden = f.phase === 'finished'
  if (f.phase === 'ready') {
    $('#primary').textContent = 'Старт'
    $('#heading').textContent = 'VELOCITY'
  } else if (f.phase === 'paused') {
    $('#primary').textContent = 'Продолжить'
    $('#heading').textContent = 'Пауза'
  } else if (f.phase === 'finished') {
    $('#primary').textContent = 'Заново'
    $('#heading').textContent = 'Финиш'
    $('#total').textContent = formatTime(f.total)
    $('#split').textContent = formatTime(f.time) + ' в пути   ·   Штраф +' + f.misses*penalty +
      ' с   ·   Ворота ' + (f.next-f.misses) + ' из ' + gates.length
    const record = f.total < best
    best = Math.min(f.total,best)
    const saved = !record || save(bestKey,String(best))
    $('#record').textContent = (record ? 'Новый личный рекорд   ' : 'Личный рекорд   ') +
      formatTime(best) + (saved ? '' : '   ·   Только в этом окне')
  }
}

export function dashboard(f: Flight) {
  if (f.phase !== 'flying') return
  const speedText = String(Math.round(f.speed*3.6)).padStart(3,' ')
  if (speedText !== last) {
    speed.setAttribute('aria-label',speedText.trim()+' км/ч')
    segments.forEach((items,i) => {
      const lit = speedText[i] === ' ' ? '' : digits[Number(speedText[i])]
      items.forEach(({part,key}) => part.style.display = lit.includes(key) ? '' : 'none')
    })
    last = speedText
  }
  bar.style.transform = 'scaleX('+f.energy+')'
  $('#charge').setAttribute('aria-valuenow',String(Math.round(f.energy*100)))
  hud.dataset.boost = String(f.boost>.45)
  const age = f.time-f.noticeAt
  const message = {center:'Точно',miss:'Пропуск  +2 с',impact:'Удар',gate:'',finish:''}
  const positive = f.notice === 'center'
  const warning = f.notice === 'miss' || f.notice === 'impact'
  const final = finish-f.s < 169
  cue.textContent = final ? 'Финиш' : f.notice && age < 1 ? message[f.notice] : ''
  cue.style.opacity = final ? '1' : String(clamp(((positive ? .57 : .98)-age)*4.3))
  const accent = warning ? '#ff724b' : positive ? '#68eafa' : '#ffae4e'
  cue.style.color = positive && !final ? '#b7fbff' : '#fff6db'
  flash.style.background = 'radial-gradient(ellipse, transparent 34%, '+accent+' 113%)'
  flash.style.opacity = String(clamp(1-age/.31) * (warning ? .63 : .43))

  const gate = gates[f.next]
  const error = gate.side - f.side
  arrow.hidden = Math.abs(error) < gate.radius+.9 || gate.s - f.s > 102
  if (!arrow.hidden) {
    arrow.textContent = error > 0 ? '›' : '‹'
    arrow.style.left = error > 0 ? '86%' : '14%'
  }
}
