import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'
import { aim } from '../tests/pilot.mjs'
import { Flight } from '../src/flight.ts'

const dir = resolve('checks',process.argv[2]||'replay')
const seconds = Number(process.argv[3]||80)
const audioOnly = process.argv.includes('--audio')
const fps = process.argv.includes('--30') ? 30 : 60
const width = Number(process.env.CAPTURE_WIDTH||1600)
const height = Number(process.env.CAPTURE_HEIGHT||800)
await mkdir(dir,{recursive:true})

function inputs() {
  const f = new Flight()
  f.start()
  const log = [],events = []
  f.onCue = event=>events.push({event,t:f.time,gate:f.next,speed:f.speed*3.6})
  while (log.length<seconds*10 && f.phase==='flying') {
    const axis = f.next===0 ? (log.length===10 ? -1 : 0) : aim(f,.032,.34).axis
    const boost = (f.s>892&&f.s<1897) || (f.s>2730&&f.s<3140) || (f.s>4160&&f.s<5100) || f.s>5620
    const brake = (f.s>1910&&f.s<1962) || (f.s>3400&&f.s<3440)
    const control = {axis,boost,brake}
    log.push(control)
    for (let i=0;i<12;i++) f.tick(control)
  }
  if(f.phase==='finished')
    for(let i=0;i<32;i++) log.push({axis:0,boost:false,brake:false})
  return {log,events,total:f.total,next:f.next,hits:f.hits,misses:f.misses}
}

const result = inputs()
await writeFile(dir+'/input.json',JSON.stringify(result))
const browser = await chromium.launch({
  channel:process.env.BROWSER || 'chrome',headless:true,
  args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[],
})
const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
const faults=[]
page.on('pageerror',err=>faults.push(String(err)))
page.on('console',m=>{if (m.type()==='error') faults.push(m.text())})
let pipe

async function sound() {
  const bundle = await build({
    configFile:false, logLevel:'silent', define:{controls:JSON.stringify(result.log)},
    build:{write:false,target:'es2022',lib:{entry:'tools/mixdown.ts',name:'TrackAudio',formats:['iife']}},
  })
  const code = (Array.isArray(bundle)?bundle[0]:bundle).output[0].code
  await writeFile(dir+'/synth.html','<!doctype html><meta charset="utf-8"><script>'+code+'</script>')
  await page.goto(pathToFileURL(dir+'/synth.html').href)
  await page.waitForFunction(()=>window.take,{},{timeout:25000})
  const chunks = await page.evaluate(()=>window.take)
  await writeFile(dir+'/mix.pcm',Buffer.concat(chunks.map(part=>Buffer.from(part,'base64'))))
  console.log('Offline mix',result.log.length/10,'s')
}
async function video() {
  const file=pathToFileURL(resolve(process.env.CAPTURE_BUILD||'VELOCITY.html')).href
  await page.goto(file+'?step')
  await page.waitForSelector('#primary')
  await page.keyboard.press('Enter')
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
  for(const [index,u] of result.log.entries()) {
    for (const [k,v] of [['ArrowLeft',u.axis<0],['ArrowRight',u.axis>0],['Shift',u.boost],['s',u.brake]]) {
      if(v&&!held.has(k)) {await page.keyboard.down(k);held.add(k)}
      if(!v&&held.delete(k)) await page.keyboard.up(k)
    }
    for(let j=0;j<fps/10;++j) {
      await page.keyboard.press(fps===60?'v':'b')
      if (!screenshot || index<=result.total*10+27)
        screenshot=await page.screenshot({type:'jpeg',quality:97})
      if(!pipe.stdin.write(screenshot)) await once(pipe.stdin,'drain')
    }
    if(faults.length) throw Error(faults[0])
    if(index%50===49) console.log('Captured',(index+1)/10,'s')
  }
  pipe.stdin.end()
  const [code] = await exit
  if(code) throw Error('Video encode failed '+code)
  const last = await page.evaluate(()=>window.velocity)
  if (last.next!==result.next || last.hits!==result.hits || Math.abs(last.total-result.total)>.0001)
    throw Error('Captured input diverged from simulation')
  await writeFile(dir+'/capture.json',JSON.stringify({last,fps,width,height,faults},null,2))
  console.log('Captured',last.next,'gates',last.total,'s')
}

try {
  await sound()
  if(!audioOnly) await video()
} finally {
  if(pipe?.exitCode===null) pipe.kill()
  if(faults.length) console.error(faults)
  await browser.close()
}
