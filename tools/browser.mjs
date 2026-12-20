import { chromium } from 'playwright'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gates } from '../src/course.ts'
import { formatTime } from '../src/flight.ts'

const dir = resolve('checks',process.argv[2] || 'browser')
await mkdir(dir,{recursive:true})
const report = { tests:{}, faults:[], warnings:[], records:{} }
function check(name, condition, data = undefined) {
  report.tests[name] = Boolean(condition)
  if (data !== undefined) report.records[name] = data
  console.log(condition ? 'OK' : 'FAIL',name,JSON.stringify(data??''))
}
const server = createServer(async (req,res) => {
  const name = new URL(req.url,'http://127.0.0.1').pathname
  const path = name === '/' ? 'index.html' : name.startsWith('/assets/') ? name.slice(1) : ''
  try {
    const data = await readFile(resolve('dist',path))
    res.writeHead(200,{'Content-Type':{'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}[extname(path)]})
    res.end(data)
  } catch { res.writeHead(404);res.end() }
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url = 'http://127.0.0.1:'+server.address().port+'/'
const local = pathToFileURL(resolve('VELOCITY.html')).href
let browser
try {
  const chrome = process.env.BROWSER || 'chrome'
  browser = await chromium.launch({
    channel:chrome, headless:true, args:process.platform === 'win32' ?
      ['--enable-gpu','--use-angle=d3d11'] : ['--enable-gpu'],
  })
  report.browser = chrome+' '+browser.version()
  const ctx = await browser.newContext({viewport:{width:1600,height:800},deviceScaleFactor:1})
  const page = await ctx.newPage()
  function watch(p) {
    p.on('console', m => {
      if(m.type()==='error') report.faults.push(m.text())
      if(m.type()==='warning') report.warnings.push(m.text())
    })
    p.on('pageerror', e => report.faults.push(String(e.stack||e)))
    p.on('response', r => {if(r.status()>=400) report.faults.push(r.status()+' '+r.url())})
    p.on('requestfailed', r => report.faults.push(r.failure().errorText+' '+r.url()))
  }
  watch(page)
  const state = () => page.evaluate(()=>window.velocity)
  const shot = async name => {
    await page.screenshot({path:dir+'/'+name+'.png',timeout:15000})
    report.records[name] = await state()
  }
  const key = value => page.keyboard.press(value)
  async function advance(tenths) {
    for(const [size,k] of [[50,'j'],[10,'l'],[1,'k']]) {
      while(tenths>=size) { await key(k);tenths-=size }
    }
  }
  const ready = async path => {
    await page.goto(path)
    await page.locator('#panel').waitFor({timeout:8500})
  }
  await ready(local+'?step')
  check('local HTML and silent launch',(await state()).sound.state==='idle')
  await shot('menu')
  await key('Enter')
  await advance(31)
  await shot('approach')
  let s = await state()
  check('start and acceleration',s.phase==='flying' && Math.round(s.speed*3.6)===318,s)
  await page.setViewportSize({width:1920,height:1080})
  await page.waitForTimeout(140)
  await shot('wide')
  await page.setViewportSize({width:1600,height:800})
  await page.waitForTimeout(120)
  await page.keyboard.down('ArrowRight')
  await advance(4)
  await shot('lean')
  s = await state()
  check('right bank',s.side>3 && s.bank>.20)
  await key('Escape')
  const paused = await state()
  await advance(10)
  check('pause',paused.phase==='paused' && paused.time===(await state()).time)
  await shot('pause')
  await key('Escape')
  await advance(6)
  await page.keyboard.up('ArrowRight')
  s = await state()
  check('cleared held input',s.phase==='flying' && Math.abs(s.lateral)<1)
  await key('m')
  check('mute',(await state()).sound.muted)
  await key('m')
  await key('r')
  await advance(10)
  await page.keyboard.down('a')
  await advance(4)
  check('left bank',(await state()).side< -3 && (await state()).bank<-.20)
  await page.keyboard.up('a')
  await advance(24)
  s = await state()
  check('precise gate awards energy',s.centered===1 && s.energy>.95,s)
  await shot('center')
  await page.keyboard.down('d')
  await advance(5)
  await shot('turn')
  await page.keyboard.up('d')
  await advance(14)
  await shot('crossing')
  await key('r')
  await page.keyboard.down('d')
  await advance(40)
  s = await state()
  check('miss adds one penalty',s.misses===1 && Math.abs(s.total-s.time-2)<.001,s)
  await advance(1)
  check('no repeated penalty',(await state()).misses===1)
  // Release the key while impact recovery is still in control. A longer hold
  // would also turn the ship again once the recovery window has expired.
  for(let i=0;i<300 && !(await state()).hits;i++) await advance(1)
  await page.keyboard.up('d')
  s = await state()
  check('contact slows down',s.hits===1 && s.speed<80,s)
  await shot('impact')
  await advance(12)
  s = await state()
  check('collision recovers once',s.hits===1 && Math.abs(s.side)<3,s)
  await key('r')
  await advance(122)
  const beforeBoost = await state()
  await page.keyboard.down('Shift')
  await advance(14)
  s = await state()
  await shot('boost')
  check('boost speed and cost',s.speed>132 && s.energy<beforeBoost.energy &&
    Math.abs(beforeBoost.energy-s.energy-1.4*.219)<.002,{...s,initialEnergy:beforeBoost.energy})
  await page.keyboard.up('Shift')
  await advance(11)
  const cdp = await ctx.newCDPSession(page)
  await page.keyboard.down('ArrowLeft')
  // Headless Chrome emulates focus even while another tab is in front.
  await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:false})
  const other = await ctx.newPage()
  await other.bringToFront()
  await page.bringToFront()
  await other.close()
  await page.keyboard.up('ArrowLeft')
  check('background pause',(await state()).phase==='paused')
  await key('r')
  await advance(801)
  s = await state()
  await shot('finish')
  check('finish lists total',s.phase==='finished' && s.next===gates.length &&
    s.misses>0 && Math.abs(s.total-s.time-s.misses*2)<.001 &&
    (await page.locator('#total').innerText())===formatTime(s.total),s)
  const firstRecord = formatTime(s.total)
  await page.reload()
  await page.locator('#panel').waitFor()
  await page.locator('#primary').click()
  await page.keyboard.down('d')
  await advance(73)
  await page.keyboard.up('d')
  await advance(850)
  check('best survives reload',(await page.locator('#record').innerText()).includes(firstRecord),
    await page.locator('#record').innerText())
  await key('r')
  await page.keyboard.down('Shift')
  for(let i=0;i<350;i++) {
    s = await state()
    if(s.phase==='finished') break
    const g = gates[s.next]
    const error = g.side-s.side-s.lateral/8.5
    const input = error<0 ? 'ArrowLeft':'ArrowRight'
    const move = Math.abs(error)>2.35
    if(move) await page.keyboard.down(input)
    const duration = move ? Math.max(1,Math.min(4,Math.round(Math.abs(error)/3.7))) :
      g.s-s.s>148 ? 10 : 1
    await advance(duration)
    if(move) await page.keyboard.up(input)
    if(s.s>6300 && s.s<6340) await shot('finish-line')
  }
  await page.keyboard.up('Shift')
  s = await state()
  check('complete race with keyboard steering and boost',s.phase==='finished' &&
    s.next===gates.length && s.misses===0 && s.hits===0,s)
  await key('r')
  await advance(31)
  s = await state()
  check('restart resets without multiplying sounds or canvases',s.sound.engines===3 &&
    s.sound.state==='running' && s.next===0 && Math.abs(s.time-3.1)<.001 &&
    await page.locator('canvas').count()===1,s)
  await shot('repeat')
  await page.close()
  const live = await ctx.newPage()
  watch(live)
  await live.setViewportSize({width:1920,height:1080})
  await live.goto(url+'?metrics')
  await live.locator('#panel').waitFor({timeout:8500})
  await live.keyboard.press('Enter')
  await live.waitForTimeout(3900)
  await live.keyboard.down('ArrowRight')
  await live.waitForTimeout(410)
  await live.keyboard.up('ArrowRight')
  await live.waitForTimeout(1860)
  await live.keyboard.down('Shift')
  await live.waitForTimeout(2690)
  await live.keyboard.up('Shift')
  await live.screenshot({path:dir+'/motion.png'})
  // Follow the rest of the route in real time. Read telemetry at human-scale
  // intervals and use ordinary held keys, including to exit the S bends.
  const liveState = () => live.evaluate(()=>window.velocity)
  const photos = [[2250,'strait'],[3180,'bend'],[4780,'return'],[6340,'final-gate']]
  let held = '', burning = false
  const until = Date.now()+100_000
  while (Date.now()<until) {
    const current = await liveState()
    if(current.phase!=='flying') break
    if(photos.length && current.s>=photos[0][0]) {
      const [,name] = photos.shift()
      await live.screenshot({path:dir+'/'+name+'.png'})
      report.records[name]=current
    }
    const d = gates[current.next].side-current.side-current.lateral*.117
    const desired = Math.abs(d)<3.15 ? '' : d<0 ? 'a' : 'd'
    if (held!==desired) {
      if (held) await live.keyboard.up(held)
      if (desired) await live.keyboard.down(desired)
      held = desired
    }
    const useBoost = current.s<1960 || current.s>5620
    if (burning!==useBoost) {
      if (useBoost) await live.keyboard.down('Shift')
      else await live.keyboard.up('Shift')
      burning = useBoost
    }
    await live.waitForTimeout(155)
  }
  const metrics = await liveState()
  await live.screenshot({path:dir+'/live-finish.png'})
  check('real-time production build',metrics.phase==='finished' && metrics.next===gates.length &&
    metrics.frames>60,metrics)
  await live.close()
} catch(error) {
  report.faults.push(String(error.stack||error))
} finally {
  await browser?.close()
  server.close()
  check('no browser errors',report.faults.length===0,report.faults)
  await writeFile(dir+'/report.json',JSON.stringify(report,null,2))
  if(report.warnings.length) console.log([...new Set(report.warnings)].slice(0,6))
  if(Object.values(report.tests).includes(false)) process.exitCode = 1
}
