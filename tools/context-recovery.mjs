import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

// This test-only copy injects a hardware failure, never a game state.
// The extension and the helper key are absent from the distributed page.
const dest=resolve('checks','context-'+(process.env.BROWSER||'chrome'))
await mkdir(dest,{recursive:true})
const test=resolve(dest,'context.html')
const html=await readFile('VELOCITY.html','utf8')
await writeFile(test,html+`
<script>
window.addEventListener('keydown',event=>{
  if (event.code!=='KeyP') return
  const gl=document.querySelector('canvas').getContext('webgl2')
  const ext=gl.getExtension('WEBGL_lose_context')
  if(!ext) throw Error('WEBGL_lose_context is unavailable')
  ext.loseContext()
  setTimeout(()=>ext.restoreContext(),460)
})
</script>
`)
const channel=process.env.BROWSER||'chrome'
const browser=await chromium.launch({
  channel,headless:true,
  args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:['--enable-gpu'],
})
const report={channel,version:browser.version(),network:[],faults:[],warnings:[],syntheticLosses:0,runs:{}}
// Only the intentional WEBGL_lose_context warning is expected; any other
// WebGL or browser warning (such as INVALID_OPERATION on stale deletes) fails.
const isSyntheticLoss=text=>/CONTEXT_LOST_WEBGL/i.test(text) && /loseContext/i.test(text)

async function openSession() {
  const ctx=await browser.newContext({viewport:{width:1600,height:800},deviceScaleFactor:1,offline:true})
  const page=await ctx.newPage()
  page.on('pageerror',e=>report.faults.push(String(e.stack||e)))
  page.on('console',m=>{
    if (m.type()==='error') report.faults.push(m.text())
    else if (m.type()==='warning') {
      if (isSyntheticLoss(m.text())) report.syntheticLosses++
      else report.warnings.push(m.text())
    }
  })
  page.on('request',req=>{if(/^https?:/.test(req.url()))report.network.push(req.url())})
  page.on('requestfailed',req=>report.faults.push(req.failure().errorText+' '+req.url()))
  await page.goto(pathToFileURL(test).href+'?step')
  await page.locator('#panel').waitFor({timeout:8500})
  return {ctx,page}
}

async function recoverTwice(page,before,shotPrefix) {
  for(let i=0;i<2;++i){
    await page.keyboard.press('p')
    await page.locator('#loading').waitFor({state:'visible',timeout:2000})
    await page.locator('#loading').waitFor({state:'hidden',timeout:10000})
    const after=await page.evaluate(()=>window.velocity)
    assert.equal(after.phase,'paused')
    assert.equal(after.time,before.time)
    assert.equal(after.trackId,before.trackId)
    assert.equal(after.gliderId,before.gliderId)
    await page.keyboard.press('Escape')
    await page.screenshot({path:dest+'/'+shotPrefix+'-'+i+'.png'})
    assert.equal(await page.locator('canvas').count(),1)
  }
}

try {
  // Default course and glider (vector + tide).
  {
    const {ctx,page}=await openSession()
    const key=k=>page.keyboard.press(k)
    const state=()=>page.evaluate(()=>window.velocity)
    const initial=await state()
    assert.equal(initial.gliderId,'vector')
    assert.equal(initial.trackId,'tide')
    await key('Enter')
    for(const k of ['l','l','l','k']) await key(k)
    const before=await state()
    await page.screenshot({path:dest+'/before.png'})
    await recoverTwice(page,before,'after')
    await key('l')
    const resumed=await state()
    assert.equal(resumed.next,1)
    assert.equal(resumed.sound.engines,2)
    assert.equal(resumed.sound.state,'running')
    assert.equal(resumed.phase,'flying')
    assert.equal(resumed.trackId,'tide')
    assert.equal(resumed.gliderId,'vector')
    assert.equal(await page.locator('canvas').count(),1)
    report.runs.default={gliderId:resumed.gliderId,trackId:resumed.trackId,time:resumed.time,next:resumed.next}
    await ctx.close()
  }

  // Non-default glider and course through two losses, then menu switch, resize and continue.
  {
    const {ctx,page}=await openSession()
    const key=k=>page.keyboard.press(k)
    const state=()=>page.evaluate(()=>window.velocity)
    await key('ArrowRight')
    await key('ArrowDown')
    await key('ArrowDown')
    const picked=await state()
    assert.equal(picked.gliderId,'swift')
    assert.equal(picked.trackId,'canyon')
    assert.ok(picked.gateCount>0 && picked.finish>0)
    await key('Enter')
    for(const k of ['l','k']) await key(k)
    const before=await state()
    assert.equal(before.phase,'flying')
    assert.equal(before.gliderId,'swift')
    assert.equal(before.trackId,'canyon')
    assert.ok(before.s>10)
    await page.screenshot({path:dest+'/nondefault-before.png'})
    await recoverTwice(page,before,'nondefault-after')
    await key('l')
    const resumed=await state()
    assert.equal(resumed.phase,'flying')
    assert.ok(Math.abs(resumed.time-before.time-1)<.001)
    assert.ok(resumed.s>before.s)
    assert.equal(resumed.gliderId,'swift')
    assert.equal(resumed.trackId,'canyon')
    assert.equal(resumed.sound.engines,2)
    assert.equal(resumed.sound.state,'running')
    assert.equal(await page.locator('canvas').count(),1)

    // Return to menu, switch course and glider, resize and fly on the restored context.
    await key('Escape')
    assert.equal((await state()).phase,'paused')
    await key('h')
    assert.equal((await state()).phase,'ready')
    assert.equal(await page.locator('#menu').isVisible(),true)
    await page.locator('#track-next').click()
    await page.locator('#glider-next').click()
    const switched=await state()
    assert.equal(switched.gliderId,'titan')
    assert.equal(switched.trackId,'polar')
    assert.ok(switched.gateCount>0 && switched.finish>0)
    await page.setViewportSize({width:1280,height:720})
    await page.waitForTimeout(120)
    await key('ArrowDown')
    await key('ArrowUp')
    assert.equal((await state()).trackId,'polar')
    assert.equal((await state()).gliderId,'titan')
    await page.locator('#primary').click()
    for(const k of ['l','k']) await key(k)
    await page.setViewportSize({width:1920,height:1080})
    await page.waitForTimeout(120)
    await key('k')
    const continued=await state()
    assert.equal(continued.phase,'flying')
    assert.ok(Math.abs(continued.time-1.2)<.001)
    assert.ok(continued.s>15)
    assert.equal(continued.gliderId,'titan')
    assert.equal(continued.trackId,'polar')
    assert.equal(continued.sound.engines,2)
    assert.equal(continued.sound.state,'running')
    assert.equal(await page.locator('canvas').count(),1)
    await page.screenshot({path:dest+'/switched.png'})
    report.runs.nondefault={
      recovered:{gliderId:resumed.gliderId,trackId:resumed.trackId,time:resumed.time},
      switched:{gliderId:continued.gliderId,trackId:continued.trackId,time:continued.time},
    }
    await ctx.close()
  }

  assert.deepEqual(report.network,[])
  assert.deepEqual(report.faults,[])
  assert.deepEqual(report.warnings,[])
  console.log('Recovered default and non-default courses cleanly in '+browser.version())
} finally {
  await writeFile(dest+'/report.json',JSON.stringify(report,null,2))
  await browser.close()
}
