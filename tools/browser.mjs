import { chromium } from 'playwright'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { aim } from '../tests/pilot.mjs'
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
const quick = process.argv.includes('--quick')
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
  check('start and acceleration',s.phase==='flying' && Math.abs(s.x)<.001 &&
    Math.abs(s.s-182.2)<.3 && Math.round(s.speed*3.6)===301,s)
  await page.setViewportSize({width:1920,height:1080})
  await page.waitForTimeout(140)
  await shot('wide')
  await page.setViewportSize({width:1600,height:800})
  await page.waitForTimeout(120)
  await page.keyboard.down('ArrowRight')
  await advance(4)
  await shot('lean')
  s = await state()
  check('right bank',s.yaw>.19 && s.bank>.2 && s.course<s.yaw)
  await key('Escape')
  const paused = await state()
  await advance(10)
  check('pause',paused.phase==='paused' && paused.time===(await state()).time)
  await shot('pause')
  await key('Escape')
  await advance(9)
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
  s = await state()
  check('left bank',s.yaw<-.19 && s.bank<-.2)
  await page.keyboard.up('a')
  await advance(8)
  const coast = await state()
  await advance(3)
  s = await state()
  check('release holds new heading',Math.abs(coast.yaw-s.yaw)<.001 && s.x<coast.x-5)
  await key('r')
  await advance(10)
  await page.keyboard.down('a')
  await advance(1)
  await page.keyboard.up('a')
  await advance(20)
  await shot('precision')
  await advance(7)
  s = await state()
  check('precise gate awards energy',s.centered===1 && s.energy>.95,s)
  await shot('center')
  await page.keyboard.down('d')
  await advance(5)
  await shot('turn')
  await advance(2)
  await page.keyboard.up('d')
  await advance(13)
  await shot('crossing')
  await key('r')
  await advance(65)
  s = await state()
  check('no auto-steer on a bend',Math.abs(s.x)<.001 && s.side< -100 && Math.abs(s.yaw)<.001,s)
  check('miss adds one penalty',s.misses===1 && Math.abs(s.total-s.time-2)<.001,s)
  await shot('miss')
  await advance(1)
  check('no repeated penalty',(await state()).misses===1)
  for(let i=0;i<50 && !(await state()).hits;i++) await advance(1)
  s = await state()
  check('contact slows down',s.hits===1 && s.speed<80,s)
  await shot('impact')
  await advance(12)
  s = await state()
  check('collision recovers once',s.hits===1 && Math.abs(s.side)<20,s)
  await key('r')
  await advance(10)
  await page.keyboard.down('ArrowLeft')
  await advance(3)
  for(let i=0;i<6;i++) await key('Period')
  await page.keyboard.up('ArrowLeft')
  await advance(29)
  await shot('scrape')
  s = await state()
  check('graze deflects without respawn',s.notice==='graze' && s.hits===1 && s.x< -40 &&
    s.speed>55 && s.speed<80 && s.course>0,s)
  await advance(8)
  check('no repeated scrape',(await state()).hits===1)
  await key('r')
  await advance(11)
  const beforeBoost = await state()
  await page.keyboard.down('Shift')
  await advance(14)
  s = await state()
  check('boost speed and cost',s.speed>113 && s.speed<115 && s.energy<beforeBoost.energy &&
    Math.abs(beforeBoost.energy-s.energy-1.4*.219)<.002,{...s,initialEnergy:beforeBoost.energy})
  await page.keyboard.down('s')
  await advance(11)
  const braked = await state()
  await advance(17)
  const slowed = await state()
  check('air brake overrides boost',braked.speed>60 && braked.speed<70 && slowed.speed>46 && slowed.speed<50 &&
    Math.abs(braked.energy-s.energy)<.001 && Math.abs(slowed.energy-s.energy)<.001,
    {brakedSpeed:braked.speed,slowedSpeed:slowed.speed,energy:slowed.energy,initialEnergy:s.energy})
  await page.keyboard.up('s')
  await page.keyboard.up('Shift')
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
  await page.keyboard.down('ArrowDown')
  await page.keyboard.down('ArrowRight')
  await advance(24)
  await shot('backward')
  s = await state()
  check('free 180 degree turn',s.yaw>Math.PI && s.z>0 && s.hits===0 && s.next===0,s)
  await advance(20)
  await page.keyboard.up('ArrowRight')
  await page.keyboard.up('ArrowDown')
  s = await state()
  check('full circle without a forced correction',s.yaw>Math.PI*2 && s.hits===0 && s.next===0,s)
  async function runRace(record=false) {
    let held = ''
    const shots = [[710,'motion'],[1150,'boost'],[2250,'strait'],[2600,'slalom'],
      [3180,'bend'],[4780,'return'],[6340,'final-gate']]
    for (let i=0; i<1140; ++i) {
      const current = await state()
      if (current.phase!=='flying') break
      if (record && shots.length && current.s>=shots[0][0]) await shot(shots.shift()[1])
      const {axis} = aim(current)
      const desired = axis<0 ? 'ArrowLeft': axis>0 ? 'ArrowRight':''
      if (held!==desired) {
        if (held) await page.keyboard.up(held)
        if (desired) await page.keyboard.down(desired)
        held = desired
      }
      await advance(1)
    }
    if (held) await page.keyboard.up(held)
    return state()
  }
  await key('r')
  await advance(65)
  const offRoute = await state()
  await key('Space')
  await advance(12)
  s = await state()
  check('manual return keeps elapsed time and gates',s.next===offRoute.next &&
    s.time>offRoute.time && s.hits===0 && Math.abs(s.side)<12,s)
  s = await runRace()
  await shot('finish')
  check('finish lists total',s.phase==='finished' && s.next===gates.length &&
    s.misses>0 && Math.abs(s.total-s.time-s.misses*2)<.001 &&
    (await page.locator('#total').innerText())===formatTime(s.total),s)
  const firstRecord = formatTime(s.total)
  await advance(28)
  check('braking beyond the line leaves result fixed',(await state()).total===s.total)
  await shot('results')
  await page.reload()
  await page.locator('#panel').waitFor()
  await page.locator('#primary').click()
  if(!quick) {
    await page.keyboard.down('ArrowDown')
    await advance(36)
    await page.keyboard.up('ArrowDown')
    await advance(46)
    await key('Space')
    await advance(11)
    await runRace()
    check('best survives reload',(await page.locator('#record').innerText()).includes(firstRecord),
      await page.locator('#record').innerText())
  }
  await key('r')
  await page.keyboard.down('Shift')
  s = await runRace(true)
  await page.keyboard.up('Shift')
  check('complete race with keyboard steering and boost',s.phase==='finished' &&
    s.next===gates.length && s.misses===0 && s.hits===0,s)
  await key('r')
  await advance(31)
  s = await state()
  check('restart resets without multiplying sounds or canvases',s.sound.engines===2 && !s.sound.voices &&
    s.sound.state==='running' && s.next===0 && Math.abs(s.time-3.1)<.001 &&
    await page.locator('canvas').count()===1,s)
  await shot('repeat')
  await page.close()
  if (!quick) await liveRace()
  async function liveRace() {
    const live = await ctx.newPage()
    watch(live)
    await live.setViewportSize({width:1920,height:1080})
    await live.goto(url+'?metrics')
    await live.locator('#panel').waitFor({timeout:8500})
    await live.keyboard.press('Enter')
    // Screenshots and statistics are collected out of the input loop. Image
    // capture can delay the next key release for hundreds of milliseconds.
    const liveState = () => live.evaluate(()=>window.flightData)
    const samples = []
    let held = '', burning = false, previousTime = 0
    const until = Date.now()+100_000
    while (Date.now()<until) {
      const current = await liveState()
      if(current.phase!=='flying') break
      const {axis} = aim(current,.04,.32)
      const desired = axis<0 ? 'a' : axis>0 ? 'd' : ''
      if (held!==desired) {
        if (held) await live.keyboard.up(held)
        if (desired) await live.keyboard.down(desired)
        held = desired
      }
      const useBoost = (current.s>1010 && current.s<1850) || current.s>5620
      if (burning!==useBoost) {
        if (useBoost) await live.keyboard.down('Shift')
        else await live.keyboard.up('Shift')
        burning = useBoost
      }
      samples.push(current.time-previousTime)
      previousTime = current.time
      await live.waitForTimeout(155)
    }
    const metrics = await live.evaluate(()=>window.velocity)
    report.records.inputIntervals = {
      averageMs:1000*samples.reduce((a,b)=>a+b,0)/samples.length, maxMs:1000*Math.max(...samples),
    }
    await live.screenshot({path:dir+'/live-finish.png'})
    check('real-time production build',metrics.phase==='finished' && metrics.next===gates.length &&
      metrics.frames>60,metrics)
    await live.close()
  }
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
