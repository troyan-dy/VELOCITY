import { angle, bearing, clamp, plane } from './course.ts'
import { formatTime, penalty } from './flight.ts'
import type { Flight } from './flight.ts'
import type { RecordResult } from './preferences.ts'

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
export function read(key: string) {
  try {return localStorage.getItem(key)}
  catch {return null}
}
export function save(key: string, value: string) {
  try {localStorage.setItem(key,value);return true}
  catch {return false}
}

// Records shown for the selected glider and course.
export interface Standing {
  // Best time of this pair, Infinity when there is none.
  best: number
  // True when that best lives only in this window's memory.
  session: boolean
  // The run just finished, recorded once at the flag.
  result: RecordResult | null
}

export function soundIcon(muted: boolean) {
  $('#sound span').textContent = muted ? 'Звук выключен' : 'Звук включён'
  $('#sound').setAttribute('aria-pressed',String(!muted))
}

export function screens(f: Flight, view: Standing) {
  const total = f.track.gates.length
  const ready = f.phase === 'ready', paused = f.phase === 'paused', finished = f.phase === 'finished'
  panel.hidden = f.phase === 'flying'
  hud.hidden = !panel.hidden
  panel.dataset.phase = f.phase
  hud.dataset.track = f.track.id
  $('#eyebrow').textContent = ready ? 'Гонка на время' : f.track.name + '   /   ' + f.glider.name
  const best = Number.isFinite(view.best) ?
    (view.session ? 'Лучшее в этом окне   ' : 'Личный рекорд   ') + formatTime(view.best) : ''
  $('#times').hidden = !ready && !paused
  $('#times').textContent = paused ?
    formatTime(f.total)+'   ·   Ворота '+(f.next-f.misses)+' из '+total+(best ? '\n'+best : '') :
    best || 'Рекорда пока нет'
  flash.style.opacity = '0'
  $('#menu').hidden = !ready
  $('#help').hidden = !ready
  $('#hangar').hidden = !paused && !finished
  $('#result').hidden = !finished
  $('#controls').hidden = finished
  $('#escapeHint').hidden = finished
  $('#escapeHint span').textContent = paused ? 'В гонку' : 'Пауза'
  $('#restartHint').hidden = finished
  if (ready) {
    $('#primary').textContent = 'Старт'
    $('#heading').textContent = 'VELOCITY'
  } else if (paused) {
    $('#primary').textContent = 'Продолжить'
    $('#heading').textContent = 'Пауза'
  } else if (finished) {
    $('#primary').textContent = 'Заново'
    $('#heading').textContent = 'Финиш'
    $('#total').textContent = formatTime(f.total)
    $('#split').textContent = formatTime(f.time) + ' в пути   ·   ' +
      (f.misses ? 'Штраф +' + f.misses*penalty + ' с' : 'Без штрафов')
    $('#performance').textContent = 'Ворота '+(f.next-f.misses)+' из '+total+
      '   ·   По центру '+f.centered+'   ·   Удары '+f.hits
    const result = view.result
    const time = result ? result.best : view.best
    // An unsaved improvement is not presented as a lasting record.
    const session = result ? !result.saved : view.session
    $('#record').textContent = !Number.isFinite(time) ? '' :
      (session ? 'Лучшее в этом окне   ' : result?.improved ? 'Новый личный рекорд   ' : 'Личный рекорд   ') +
      formatTime(time)
  }
}

export function dashboard(f: Flight) {
  if (f.phase !== 'flying') return
  const { gates } = f.track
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
  const message = {center:'Точно',miss:'Пропуск  +2 с',impact:'Удар',graze:'Касание',return:'Возврат',gate:'',finish:''}
  const positive = f.notice === 'center'
  const warning = f.notice === 'miss' || f.notice === 'impact' || f.notice === 'graze'
  const gate = gates[f.next]
  const dx = gate.x-f.x, dz = gate.z-f.z
  const distance = Math.hypot(dx,dz)
  const final = f.next === gates.length-1 && distance < 180
  cue.textContent = final ? 'Финиш' : f.notice && age < 1 ? message[f.notice] : ''
  cue.style.opacity = final ? '1' : String(clamp(((positive ? .57 : .98)-age)*4.3))
  const accent = warning ? '#ff724b' : positive ? '#68eafa' : '#ffae4e'
  cue.style.color = positive && !final ? '#b7fbff' : '#fff6db'
  const returning = f.notice === 'impact' || f.notice === 'return'
  flash.style.background = returning ? (warning ? '#ffb17c' : '#b5ebf8') :
    'radial-gradient(ellipse, transparent 34%, '+accent+' 113%)'
  flash.style.opacity = String(returning ? clamp(1.05-Math.abs(age-.19)*5.35) :
    clamp(1-age/.31) * (warning ? .63 : .43))

  const relative = angle(bearing(dx,dz)-f.camYaw-f.camLead)
  const far = Math.abs(f.side)>94 || distance>306 || Math.abs(relative)>1.9
  $('#recover').hidden = !far || returning && age<.5
  const guide = Math.abs(relative)-Math.atan2(gate.radius,distance)
  const aperture = plane(gate,f.x,f.z)
  const endHeading = angle(f.course-gate.yaw)
  const projected = aperture.right-aperture.forward*Math.tan(endHeading)
  const onCourse = Math.abs(endHeading)<Math.PI*.48 && Math.abs(projected)<gate.radius-.6
  arrow.hidden = guide < .36 || onCourse || distance<gate.radius || returning && age<.39
  if (!arrow.hidden) {
    $('#arrow span').textContent = relative > 0 ? '›' : '‹'
    $('#arrow small').textContent = Math.round(distance)+' м'
    arrow.style.left = relative > 0 ? '93%' : '7%'
    arrow.style.opacity = String(clamp((guide-.36)*5))
  }
}
