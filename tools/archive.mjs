import { mkdir, copyFile, constants } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
if (git('status', '--porcelain', '--', 'src', 'index.html', 'package*.json', 'vite.config.ts', 'tools')) {
  throw new Error('Commit the game sources before labeling a snapshot')
}
await mkdir('builds', { recursive: true })
const target = 'builds/VELOCITY-' + git('rev-parse', '--short', 'HEAD') + '.html'
await copyFile('VELOCITY.html', target, constants.COPYFILE_EXCL)
console.log(target)
await import('./catalog.mjs')
