import {mkdir,readdir,stat,writeFile,access} from 'node:fs/promises'

// The catalogue is local. Only link to files that actually exist, including
// on a fresh checkout with a single snapshot.
const names = new Map([
  ['b8bbf6f','Первая попытка. Вода отображается однотонной из-за ошибки шейдера'],
  ['692516b','Океан и отражения'],
  ['c1432d5','Рябь и водяная пыль'],
  ['34593d4','Первая законченная версия с автоповоротом'],
  ['f76f9f4','Свободный курс, скольжение и тормоз'],
  ['2750037','Объёмные сопла и струи'],
  ['dc74309','Плавная обшивка и подвижные крылья'],
  ['03c9ccb','Управление на форсаже'],
  ['28a0c50','Небо без шва при развороте'],
  ['848f9f5','Тени от скал и свет арок на корпусе'],
  ['589142e','Прибой и туман у воды'],
  ['bb5f03d','Блики и размытие в движении'],
  ['94c399e','Отскок при касании скалы'],
  ['a9f8aeb','Стереозвук двигателей'],
  ['ceeddae','Живой старт и новая панель результатов'],
  ['956bb7a','Восстановление после потери WebGL'],
  ['eafea5d','Плавная камера и торможение за финишем'],
  ['80364ea','Каменные перемычки'],
  ['a7f1014','Рендер в 2560 × 1440'],
  ['8ae92cf','Роторы, управляемые створки и горячий след'],
])

async function present(file) {
  try { await access(file); return true } catch { return false }
}

await mkdir('builds',{recursive:true})
const directory = await readdir('builds')
const items=[]
for (const name of directory) {
  const match = /^VELOCITY-([0-9a-f]{7,40})\.html$/.exec(name)
  if(!match) continue
  const hash=match[1]
  const {mtimeMs}=await stat('builds/'+name)
  items.push({name,hash,mtimeMs,title:names.get(hash) ?? 'Локальная сборка'})
}
items.sort((a,b)=>b.mtimeMs-a.mtimeMs)
const shots = await present('screenshots/free/precision.png')
const reel = items.map(i=>i.name.replace('.html','.mp4')).find(name=>directory.includes(name))
const link=(file,label,cls='')=>'<a target="_blank" rel="noopener" class="'+cls+'" href="'+file+'">'+label+'</a>'
const rows=items.slice(1).map((item,i)=>{
  const count=String(items.length-i-1).padStart(2,'0')
  return link(item.name,'<b>'+count+'</b><span>'+item.title+'</span><code>'+item.hash+'</code><i>↗</i>',
    'row'+(item.hash==='b8bbf6f'?' first':''))
}).join('\n')
const html = `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VELOCITY · Локальные сборки</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#081619;color:#fff4e5;font:16px/1.5 "Segoe UI",sans-serif}main{max-width:1180px;padding:38px 5%;margin:auto}
header,h2{display:flex;align-items:center;justify-content:space-between}header{font-weight:600;letter-spacing:.1em;text-transform:uppercase;font-size:13px;color:#bcd0cb}
h1{font-size:clamp(20px,4vw,36px);font-style:italic;letter-spacing:-.05em;line-height:1;color:#fff6e8}
h1:before{content:"";display:inline-block;width:.27em;height:.72em;background:#fa6946;box-shadow:.36em 0 #f99f65,.72em 0 #ffe2b6;transform:skewX(-26deg);margin-right:1em}
section{min-height:360px;display:flex;align-items:center;padding:5%;margin:1rem 0 2.4rem;position:relative;background:linear-gradient(90deg,#031014ef,#031014a3 32%,#0310140d 62%),%IMAGE% #203a3e center/cover}
h2{font-size:1.55rem;font-weight:600}h3{font-size:clamp(26px,4.2vw,48px);font-weight:800;line-height:1.05;font-style:italic;margin:12px 0 20px;letter-spacing:-.04em}
a{color:inherit;text-decoration:none}a:focus-visible{outline:2px solid #fff;outline-offset:3px}
code{font:14px Consolas,monospace;color:#9eb8b6}section code{color:#ffd2af}
.go{display:inline-block;background:#ffe8ce;color:#0b2426;font-weight:700;font-style:italic;padding:13px 28px;clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}
.play{display:block;width:max-content;margin:17px 0 0 4px;color:#b9ecf4;font-weight:600;text-shadow:0 1px 5px #0e2228}
.go:is(:hover,:focus-visible){background:#ff985c}.play:hover{text-decoration:underline}
.row{display:grid;grid-template-columns:45px 1fr auto 26px;align-items:center;gap:12px;min-height:58px;padding:8px 12px;border-top:1px solid #244047}
.row:hover{background:#102c32;color:#9fefef}.row b{font-size:.84em;color:#ed9d77}.row i{font-style:normal;text-align:right}
.first{color:#c6a9a0}p{color:#b4ccc9;font-size:14px}small{font-size:14px;color:#9eb8b6}
@media(max-width:670px){main{padding-top:15px}.row{grid-template-columns:22px 1fr auto;font-size:14px}.row i{display:none}header{font-size:10px}code{font-size:12px}section{min-height:280px}}
</style>
<main><header><h1>VELOCITY</h1> Локальные сборки</header>
<section><div>%LAUNCH%%REEL%</div></section>
%VERSIONS%
</main></html>`
const latest=items[0]
const launch=latest ? '<code>'+latest.hash+'</code><h3>Последняя<br>сборка</h3>'+link(latest.name,'Играть  ↗','go') : '<h3>Нет сборок</h3>'
const hasPair = ['34593d4','f76f9f4'].every(id=>items.some(item=>item.hash===id))
const compare = hasPair ? ' Чтобы сравнить управление, откройте версии с автоповоротом и свободным курсом.' : ''
const versions=rows ? '<h2>История <small>'+String(items.length-1)+'</small></h2><p>Каждая версия открывается в новой вкладке.'+compare+'</p>'+rows : ''
await writeFile('builds/index.html',html.replace('%IMAGE%',shots?'url("../screenshots/free/precision.png")':'none')
  .replace('%LAUNCH%',launch).replace('%REEL%',reel?link(reel,'▶  Смотреть заезд','play'):'')
  .replace('%VERSIONS%',versions))
console.log('builds/index.html',items.length)
