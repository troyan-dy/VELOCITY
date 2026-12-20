import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {aim} from '../tests/pilot.mjs'
import {gates} from '../src/course.ts'

const channel = process.env.BROWSER || 'chrome'
const out = resolve('checks','endurance-'+channel)
await mkdir(out,{recursive:true})
const browser = await chromium.launch({
  channel,headless:true,
  args:process.platform==='win32' ? ['--enable-gpu','--use-angle=d3d11'] : [],
})
const report = {channel,version:browser.version(),network:[],errors:[],warnings:[],races:[]}
const save = ()=>writeFile(out+'/report.json',JSON.stringify(report,null,2))
try {
  const ctx=await browser.newContext({viewport:{width:1600,height:800},deviceScaleFactor:1,offline:true})
  const page=await ctx.newPage()
  const key=k=>page.keyboard.press(k)
  const state=()=>page.evaluate(()=>window.flightData)
  const stats=()=>page.evaluate(()=>window.velocity)
  page.on('pageerror',err=>report.errors.push(err.message))
  page.on('console',m=>{
    if(m.type()==='error') report.errors.push(m.text())
    if(m.type()==='warning') report.warnings.push(m.text())
  })
  page.on('request',req=>{
    if(/^https?:/.test(req.url())) report.network.push(req.url())
  })
  const file=pathToFileURL(resolve(process.argv[2]||'VELOCITY.html')).href
  await page.goto(file+'?metrics')
  await page.locator('#panel').waitFor()
  await key('m')
  await page.reload()
  await page.locator('#panel').waitFor()
  assert.equal((await stats()).sound.muted,true)
  await key('Enter')
  assert.equal((await stats()).sound.state,'idle')
  await key('m')
  await page.waitForTimeout(140)
  assert.equal((await stats()).sound.state,'running')

  // Repeatedly switch between live steering, pause and restart without
  // creating a fresh document or giving the audio system a fresh context.
  for(let i=0;i<12;i++){
    await key('r')
    const steer=i%2 ? 'd':'ArrowLeft'
    await page.keyboard.down(steer)
    await page.keyboard.down('Shift')
    await page.waitForTimeout(128)
    await key('Escape')
    const paused=await state()
    assert.equal(paused.phase,'paused')
    await page.waitForTimeout(83)
    assert.equal((await state()).time,paused.time)
    await key('Escape')
    await page.keyboard.up('Shift')
    await page.keyboard.up(steer)
    await page.waitForTimeout(148)
    const resumed=await stats()
    assert.equal(resumed.phase,'flying')
    assert.equal(resumed.sound.engines,2)
    assert.equal(await page.locator('canvas').count(),1)
  }
  report.pauseCycles=12
  const plans=[
    [1280,720,'cruise'],[1920,1080,'boost'],[2560,1440,'mixed'],
    [1024,768,'cruise'],[2560,1080,'mixed'],
  ]
  for (const [width,height,mode] of plans) {
    await page.setViewportSize({width,height})
    await page.waitForTimeout(100)
    await key('r')
    let steering='',burn=false,interval=0,last=0
    const end=Date.now()+100_000
    while(Date.now()<end) {
      const current=await state()
      if(current.phase!=='flying')break
      interval=Math.max(interval,current.time-last)
      last=current.time
      const {axis}=aim(current,.031,.34)
      const desired=axis>0?'ArrowRight':axis<0?'ArrowLeft':''
      if(desired!==steering) {
        if(steering)await page.keyboard.up(steering)
        if(desired)await page.keyboard.down(desired)
        steering=desired
      }
      const boost=mode==='boost' || (mode==='mixed' &&
        ((current.s>938&&current.s<1857)||(current.s>2744&&current.s<3203)||current.s>5390))
      if (burn!==boost) {
        if (boost) await page.keyboard.down('Shift')
        else await page.keyboard.up('Shift')
        burn=boost
      }
      await page.waitForTimeout(112)
    }
    const final=await stats()
    if(steering)await page.keyboard.up(steering)
    if(burn)await page.keyboard.up('Shift')
    assert.equal(final.phase,'finished')
    assert.equal(final.next,gates.length)
    assert.equal(final.sound.engines,2)
    assert.equal(await page.locator('canvas').count(),1)
    await page.waitForTimeout(2850)
    const parked=await stats()
    assert.equal(parked.total,final.total)
    assert.equal(parked.sound.voices,0)
    report.races.push({width,height,mode,maxInputInterval:interval,final})
    console.log(width,height,mode,'time',final.total.toFixed(3),'gates',final.next-final.misses,
      'hits',final.hits,'fps',final.fps.toFixed(1),'buffer',final.size)
    await page.screenshot({path:out+'/finish-'+width+'x'+height+'.jpg',type:'jpeg',quality:92})
    await save()
  }
  assert.deepEqual(report.network,[])
  assert.deepEqual(report.errors,[])
  assert.deepEqual(report.warnings,[])
} finally {
  await save()
  await browser.close()
}
