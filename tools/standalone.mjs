import { readFile, writeFile, rename } from 'node:fs/promises'

// A self-contained copy can also run from file:// with no local web server.
const read = path => readFile(path, 'utf8')
let html = await read('dist/index.html')
for (const [tag, source] of html.matchAll(/<script [^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)) {
  const js = (await read('dist/' + source)).replaceAll('</script', '<\\/script')
  html = html.replace(tag, () => '<script type="module">' + js + '</script>')
}
for (const [tag, source] of html.matchAll(/<link [^>]*href="\.\/([^"]+\.css)"[^>]*>/g)) {
  const css = await read('dist/' + source)
  html = html.replace(tag, () => '<style>' + css + '</style>')
}
if (/\b(?:src|href)="\.\/assets\//.test(html) || !html.includes('<script type="module">'))
  throw new Error('Standalone page still depends on external files')
const licenses = await Promise.all(['three', '@fontsource/exo-2'].map(pkg => read('node_modules/' + pkg + '/LICENSE')))
const notices = licenses.join('\n\n')
await writeFile('dist/LICENSES.txt', notices)
await writeFile('VELOCITY.html.tmp', html + '\n<!--\n' + notices + '\n-->\n')
await rename('VELOCITY.html.tmp', 'VELOCITY.html')
console.log('Готово · VELOCITY.html')
