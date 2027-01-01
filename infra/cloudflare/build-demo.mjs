import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('../../apps/web/', import.meta.url))
const output = fileURLToPath(new URL('./demo/dist/', import.meta.url))

const build = spawnSync('npm', [
  'run', 'build', '--', '--mode', 'demo', '--outDir', output, '--emptyOutDir',
], {
  cwd: web,
  env: { ...process.env, VITE_USE_DEV_FIXTURES: 'true' },
  stdio: 'inherit',
})
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status ?? 1)

const entry = new URL('./demo/dist/index.html', import.meta.url)
const html = readFileSync(entry, 'utf8')
const mount = '<div id="root"></div>'
if (!html.includes(mount) || !html.includes('<title>') || !html.includes('</head>')) {
  throw new Error('FinRuntime demo entry is missing the expected page elements')
}

const notice = `<aside aria-label="Demo environment" style="background:#111315;color:#fff;padding:.5rem 1rem;text-align:center;font:500 .875rem/1.4 system-ui">
  <strong>FinRuntime demo</strong> · Synthetic data · Changes reset on refresh · Claude activity is simulated
</aside>`

writeFileSync(entry, html
  .replace('<title>', '<title>Demo | ')
  .replace('</head>', '<meta name="robots" content="noindex, nofollow" /></head>')
  .replace(mount, `${notice}\n    ${mount}`))
