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
const browser=await chromium.launch({
  channel:process.env.BROWSER||'chrome',headless:true,
  args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[],
})
try {
  const page=await browser.newPage({viewport:{width:1600,height:800}})
  const faults=[]
  page.on('pageerror',e=>faults.push(e.message))
  page.on('console',m=>{if(m.type()==='error')faults.push(m.text())})
  await page.goto(pathToFileURL(test).href+'?step')
  await page.locator('#panel').waitFor()
  const key=key=>page.keyboard.press(key)
  await key('Enter')
  for(const k of ['l','l','l','k']) await key(k)
  const before=await page.evaluate(()=>window.velocity)
  await page.screenshot({path:dest+'/before.png'})
  for(let i=0;i<2;++i){
    await key('p')
    await page.locator('#loading').waitFor({state:'visible',timeout:2000})
    await page.locator('#loading').waitFor({state:'hidden',timeout:10000})
    const after=await page.evaluate(()=>window.velocity)
    assert.equal(after.phase,'paused')
    assert.equal(after.time,before.time)
    await key('Escape')
    await page.screenshot({path:dest+'/after-'+i+'.png'})
    assert.equal(await page.locator('canvas').count(),1)
  }
  await key('l')
  const resumed=await page.evaluate(()=>window.velocity)
  assert.equal(resumed.next,1)
  assert.equal(resumed.sound.engines,2)
  assert.equal(resumed.phase,'flying')
  assert.deepEqual(faults,[])
  console.log('Recovered twice in '+browser.version()+' at '+resumed.time.toFixed(2)+' s')
} finally { await browser.close() }
