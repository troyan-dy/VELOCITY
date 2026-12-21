import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'
import { aim } from '../tests/pilot.mjs'
import { Flight, courses, gliders } from '../src/flight.ts'

// node tools/capture.mjs <subdir> <max time seconds> [--audio] [--30]
const [subdir, limit] = process.argv.slice(2).filter(arg=>!arg.startsWith('--'))
const audioOnly = process.argv.includes('--audio')
const fps = process.argv.includes('--30') ? 30 : 60
const width = Number(process.env.CAPTURE_WIDTH||1600)
const height = Number(process.env.CAPTURE_HEIGHT||800)

// Optional CAPTURE_TRACK and CAPTURE_GLIDER ids; the first entries are the default.
function pick(list,name) {
  const id = process.env[name]?.trim().toLowerCase() || list[0].id
  const item = list.find(x=>x.id===id)
  if (!item) throw Error(`${name}=${id} is unknown, use one of: ${list.map(x=>x.id).join(', ')}`)
  return item
}
const track = pick(courses,'CAPTURE_TRACK')
const glider = pick(gliders,'CAPTURE_GLIDER')
// The original cut keeps its scripted line and first-gate cinematics.
const scripted = track===courses[0] && glider===gliders[0]
const seconds = Number(limit||(scripted ? 80 : 120))
if (!Number.isFinite(seconds) || seconds<=0) throw Error('Max time must be a positive number of seconds')
if (![width,height].every(x=>Number.isSafeInteger(x)&&x>0&&x%2===0))
  throw Error('Video dimensions must be positive even integers')
const dir = resolve('checks',subdir||'replay')
await mkdir(dir,{recursive:true})
console.log('Recording',glider.id,'on',track.id)

function inputs() {
  const f = new Flight(glider,track)
  f.start()
  const log = [],events = [],progress = []
  const mark = ()=>progress.push([f.next,f.hits,f.misses])
  f.onCue = event=>events.push({event,t:f.time,gate:f.next,speed:f.speed*3.6})
  while (log.length<seconds*10 && f.phase==='flying') {
    let control
    if (scripted) {
      const axis = f.next===0 ? (log.length===10 ? -1 : 0) : aim(f,.032,.34).axis
      const boost = (f.s>892&&f.s<1897) || (f.s>2730&&f.s<3140) || (f.s>4160&&f.s<5100) || f.s>5620
      const brake = (f.s>1910&&f.s<1962) || (f.s>3400&&f.s<3440)
      control = {axis,boost,brake}
    } else {
      // Same boosted telemetry pilot that completes every pairing in the unit tests.
      control = {axis:aim(f).axis,boost:true,brake:false}
    }
    log.push(control)
    for (let i=0;i<12;i++) f.tick(control)
    mark()
  }
  if (f.phase==='finished')
    for (let i=0;i<32;i++) {
      log.push({axis:0,boost:false,brake:false})
      mark()
    }
  if (f.hits+f.misses) throw Error(`Pilot run on ${glider.id}/${track.id} was not clean`)
  if (!limit && f.phase!=='finished') throw Error(`Pilot did not finish ${track.id} in ${seconds} s`)
  return {
    trackId:track.id,gliderId:glider.id,gateCount:track.gates.length,phase:f.phase,
    total:f.total,next:f.next,hits:f.hits,misses:f.misses,log,events,progress,
  }
}

const result = inputs()
await writeFile(dir+'/input.json',JSON.stringify(result))

// Audio, video and simulation must agree on selection and race progression.
function verify(what,state) {
  for (const key of ['trackId','gliderId','gateCount','phase','next','hits','misses'])
    if (state?.[key]!==result[key]) throw Error(`${what} ${key} ${state?.[key]} diverged from simulation ${result[key]}`)
  if (!(Math.abs(state.total-result.total)<=.0001))
    throw Error(`${what} time ${state.total} diverged from simulation ${result.total}`)
}

const browser = await chromium.launch({
  channel:process.env.BROWSER || 'chrome',headless:true,
  args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[],
})
const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:1,offline:true})
const faults=[]
page.on('pageerror',err=>faults.push(String(err)))
page.on('console',m=>{if (m.type()==='error' || m.type()==='warning') faults.push(m.text())})
let pipe

async function sound() {
  const bundle = await build({
    configFile:false, logLevel:'silent',
    define:{
      controls:JSON.stringify(result.log),
      captureTrack:JSON.stringify(track.id),
      captureGlider:JSON.stringify(glider.id),
    },
    build:{write:false,target:'es2022',lib:{entry:'tools/mixdown.ts',name:'TrackAudio',formats:['iife']}},
  })
  const code = (Array.isArray(bundle)?bundle[0]:bundle).output[0].code
  await writeFile(dir+'/synth.html','<!doctype html><meta charset="utf-8"><script>'+code+'</script>')
  await page.goto(pathToFileURL(dir+'/synth.html').href)
  await page.waitForFunction(()=>window.take,{},{timeout:Math.max(25000,seconds*1000)})
  if (faults.length) throw Error(faults[0])
  verify('Offline mix',await page.evaluate(()=>window.mixed))
  const chunks = await page.evaluate(()=>window.take)
  await writeFile(dir+'/mix.pcm',Buffer.concat(chunks.map(part=>Buffer.from(part,'base64'))))
  console.log('Offline mix',result.log.length/10,'s')
}

// Step through the real start-screen selectors, as a player would.
async function choose() {
  const state = ()=>page.evaluate(()=>window.flightData)
  for (const [key,list,field,id] of [
    ['ArrowDown',courses,'trackId',track.id],['ArrowRight',gliders,'gliderId',glider.id]])
    for (let i=0;i<list.length && (await state())[field]!==id;i++) await page.keyboard.press(key)
  const s = await state()
  if (s.phase!=='ready' || s.trackId!==track.id || s.gliderId!==glider.id || s.gateCount!==track.gates.length)
    throw Error(`Start screen shows ${s.gliderId}/${s.trackId}, expected ${glider.id}/${track.id}`)
  await page.keyboard.press('Enter')
  const go = await state()
  if (go.phase!=='flying' || go.time!==0 || go.trackId!==track.id || go.gliderId!==glider.id)
    throw Error('Race did not start with the selected glider and course')
}

async function video() {
  const file=pathToFileURL(resolve(process.env.CAPTURE_BUILD||'VELOCITY.html')).href
  await page.goto(file+'?step')
  await page.waitForSelector('#primary')
  await page.evaluate(()=>document.fonts.ready)
  await choose()
  if (faults.length) throw Error(faults[0])
  pipe=spawn('ffmpeg',[
    '-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(fps),
    '-vcodec','mjpeg','-i','pipe:0','-f','s16le','-ar','48000','-ac','2','-i',dir+'/mix.pcm',
    '-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v','libx264','-preset','medium','-crf','18','-g',String(fps*2),
    '-colorspace','bt709','-color_primaries','bt709',
    '-color_trc','bt709','-c:a','aac','-b:a','192k','-movflags','+faststart',dir+'/VELOCITY.mp4',
  ],{windowsHide:true,stdio:['pipe','ignore','inherit']})
  const exit = once(pipe,'exit')
  const held = new Set()
  let screenshot
  for (const [index,u] of result.log.entries()) {
    for (const [k,v] of [['ArrowLeft',u.axis<0],['ArrowRight',u.axis>0],['Shift',u.boost],['s',u.brake]]) {
      if (v&&!held.has(k)) {await page.keyboard.down(k);held.add(k)}
      if (!v&&held.delete(k)) await page.keyboard.up(k)
    }
    for (let j=0;j<fps/10;++j) {
      await page.keyboard.press(fps===60?'v':'b')
      if (!screenshot || index<=result.total*10+27)
        screenshot=await page.screenshot({type:'jpeg',quality:97})
      if (!pipe.stdin.write(screenshot)) await once(pipe.stdin,'drain')
    }
    if (faults.length) throw Error(faults[0])
    // Stop at the first second where gates, hits or misses drift.
    if (index%10===9) {
      const s = await page.evaluate(()=>window.flightData)
      const [next,hits,misses] = result.progress[index]
      if (s.next!==next || s.hits!==hits || s.misses!==misses)
        throw Error(`Playback diverged at ${(index+1)/10} s: gate ${s.next}/${next}, hits ${s.hits}/${hits}, misses ${s.misses}/${misses}`)
    }
    if (index%50===49) console.log('Captured',(index+1)/10,'s')
  }
  pipe.stdin.end()
  const [code] = await exit
  if (code) throw Error('Video encode failed '+code)
  const last = await page.evaluate(()=>window.velocity)
  verify('Captured race',last)
  await writeFile(dir+'/capture.json',JSON.stringify({last,fps,width,height,faults},null,2))
  console.log('Captured',last.next,'gates',last.total,'s')
}

try {
  await sound()
  if (!audioOnly) await video()
} finally {
  if (pipe?.exitCode===null) pipe.kill()
  if (faults.length) console.error(faults)
  await browser.close()
}
