import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  rmSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from 'node:fs'
import { transform } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const out = 'dist/extension'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc')], { stdio: 'inherit' })
const css = readFileSync('extension/static/popup.css', 'utf8')
const theme = readFileSync('extension/static/theme.css', 'utf8')
const options = readFileSync('extension/static/options.css', 'utf8')
const styles = css + theme + options
cpSync('extension/static', out, {
  recursive: true,
  filter: (p) => {
    if (p.endsWith('theme.css')) return false
    if (p.endsWith('.svg') || p.includes('/scenes/')) return styles.includes(p.split('/').at(-1))
    return true
  },
})
copyFileSync('LICENSE', out + '/LICENSE')
// Only include typography used by the packaged UI. Fail on upstream format changes.
const html = readFileSync(out + '/popup.html', 'utf8')
const classes = new Set(html.match(/md-typescale-[a-z-]+/g))
const type = readFileSync('node_modules/@material/web/typography/md-typescale-styles.css', 'utf8')
const rules = [...type.matchAll(/\.(md-typescale-[a-z-]+)[^{}]*\{[^{}]+\}/g)].filter(([, name]) =>
  classes.has(name),
)
if (!classes.size || rules.length !== classes.size) throw Error('Check Material type styles')
writeFileSync(
  out + '/popup.css',
  '/*! Material Web typography subset, Apache-2.0 */\n@layer{' +
    rules.map(([rule]) => rule).join('') +
    '}\n' +
    theme +
    css,
)
writeFileSync(out + '/options.css', theme + options)
copyFileSync('node_modules/@material/web/LICENSE', out + '/LICENSE-Material.txt')

// Keep each module separate. The page entry point must serialize into an
// isolated world without closing over a bundler runtime.
await Promise.all(
  readdirSync(out, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(js|css)$/.test(name))
    .map(async (name) => {
      const file = resolve(out, name)
      const { code } = await transform(readFileSync(file, 'utf8'), {
        loader: name.endsWith('.css') ? 'css' : 'js',
        minify: true,
        charset: 'utf8',
        legalComments: 'inline',
        target: 'chrome132',
      })
      writeFileSync(file, code)
    }),
)
