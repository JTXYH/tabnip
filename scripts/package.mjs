import { execFileSync } from 'node:child_process'
import {
  cpSync,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  lstatSync,
  utimesSync,
} from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundledDocs } from './docs.mjs'
import { archives, sha, checksums } from './archives.mjs'
import { buildApp, buildCard, signing, notarize } from './macos.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
assert.equal(process.platform, 'darwin', 'Build the macOS release on a Mac.')
const release = process.argv.includes('--release')
const universal = process.argv.includes('--universal') || release
for (const arg of process.argv.slice(2))
  assert.ok(['--release', '--universal'].includes(arg), 'Unknown packaging flag')
const arch = universal ? 'universal' : process.arch
const version = JSON.parse(readFileSync('package.json')).version
const out = resolve('dist')
const downloads = archives(out, version, arch)
const { folder, mac: archive, chrome } = downloads
const targets = universal
  ? ['aarch64-apple-darwin', 'x86_64-apple-darwin']
  : [process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin']
const env = { ...process.env }
const target = resolve(env.CARGO_TARGET_DIR || 'target')
env.CARGO_TARGET_DIR = target
env.CARGO_BUILD_BUILD_DIR = target
const prefix = [homedir(), process.env.CARGO_HOME, process.cwd()].filter(Boolean)
// Keep the Mach-O UUID stable when this checkout moves. Use separate linker
// arguments for the prefix because a working directory may contain commas.
env.ZERO_AR_DATE = '1'
env.CARGO_ENCODED_RUSTFLAGS = [
  ...prefix.map((p) => '--remap-path-prefix=' + p + '=/build'),
  '-Clink-arg=-Wl,-reproducible',
  '-Clink-arg=-Xlinker',
  '-Clink-arg=-oso_prefix',
  '-Clink-arg=-Xlinker',
  '-Clink-arg=' + process.cwd() + '/',
].join('\x1f')
const run = (cmd, args, extra = {}) => execFileSync(cmd, args, { env, encoding: 'utf8', ...extra })
const sign = signing(release, env, run)
const paths = []
for (const triple of targets) {
  run('cargo', ['build', '--release', '--locked', '--target', triple], { stdio: 'inherit' })
  paths.push(join(target, triple, 'release', 'tabnip'))
}
mkdirSync(out, { recursive: true })
const exe = join(out, 'tabnip')
if (universal) run('lipo', ['-create', ...paths, '-output', exe])
else copyFileSync(paths[0], exe)
sign(exe, 'com.tabnip.host')
assert.equal(run(exe, ['--version']).trim(), 'Tabnip ' + version)
const bytes = readFileSync(exe)
for (const p of [...prefix, '/Users/', '/private/var/folders/', '--remote-debugging-']) {
  if (p.length > 2) assert.ok(!bytes.includes(p), 'Unexpected path or debugging flag in executable')
}

// Preserve the actual license texts from the exact locked crates.
const data = JSON.parse(
  run('cargo', ['metadata', '--format-version', '1', '--locked'], { maxBuffer: 4194304 }),
)
const notices = [
  'Tabnip ' + version + ' · Third-party notices',
  'This distribution includes Material Web typography (Apache-2.0) and Tabler Icons (MIT).',
  'See extension/LICENSE-Material.txt and extension/icons/LICENSE-Tabler.txt.',
  'Rust dependencies from Cargo.lock follow. Some are build-only or target-specific.',
]
for (const dep of data.packages
  .filter((d) => d.source)
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
  assert.match(dep.license, /\bMIT\b/)
  notices.push(
    dep.name + ' ' + dep.version,
    readFileSync(join(dirname(dep.manifest_path), 'LICENSE-MIT'), 'utf8'),
  )
  if (dep.license.includes('Unicode-3.0'))
    notices.push(readFileSync(join(dirname(dep.manifest_path), 'LICENSE-UNICODE'), 'utf8'))
}
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })
for (const p of [...bundledDocs, 'skills/tabnip']) cpSync(p, join(folder, p), { recursive: true })
cpSync(join(out, 'extension'), join(folder, 'extension'), { recursive: true })
await buildCard(join(folder, 'card'))
copyFileSync(exe, join(folder, 'tabnip'))
writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'))
const rustCopyright = join(
  run('rustc', ['--print', 'sysroot']).trim(),
  'share/doc/rust/COPYRIGHT-library.html',
)
if (release) assert.ok(existsSync(rustCopyright), 'Install rust-docs before signing a release')
if (existsSync(rustCopyright)) copyFileSync(rustCopyright, join(folder, 'RUST-LIBRARY.html'))

const epoch = new Date(Number(process.env.SOURCE_DATE_EPOCH || 946684800) * 1000)
function files(path) {
  const meta = lstatSync(path)
  assert.ok(!meta.isSymbolicLink(), path)
  if (meta.isDirectory())
    return readdirSync(path)
      .sort()
      .flatMap((p) => files(join(path, p)))
  assert.ok(meta.isFile())
  assert.doesNotMatch(
    basename(path),
    /^\.|[\r\n]|^(AGENTS\.md|\.env)|\.(?:key|pem|crx|task|cards|p12|pfx|mobileprovision)$/i,
  )
  utimesSync(path, epoch, epoch)
  return [path]
}
function zip(path, cwd, archive) {
  rmSync(archive, { force: true })
  const entries = files(path).map((p) => p.slice(cwd.length + 1))
  run('/usr/bin/zip', ['-Xq', archive, '-@'], {
    cwd,
    env: { ...env, TZ: 'UTC' },
    input: entries.join('\n') + '\n',
  })
  run('/usr/bin/unzip', ['-tq', archive])
}
const ext = join(folder, 'extension')
zip(ext, ext, chrome)
const info = {
  product: 'Tabnip',
  version,
  arch,
  distribution: release ? 'release' : 'local',
  macOS: release ? 'Developer ID Application + notarization' : 'Ad hoc, not notarized',
  chrome: { format: 'ZIP', sha256: sha(chrome) },
}
writeFileSync(join(folder, 'BUILD.json'), JSON.stringify(info, null, 2) + '\n')
const app = buildApp({ run, sign, folder, target, targets, version })
if (release) {
  notarize({ run, app, folder, env, target })
  rmSync(archive, { force: true })
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', folder, archive])
  run('/usr/bin/unzip', ['-tq', archive])
} else zip(folder, out, archive)
writeFileSync(join(out, 'SHA256SUMS'), checksums(downloads))
run(
  process.execPath,
  [
    'scripts/verify-package.mjs',
    ...(universal ? ['--universal'] : []),
    ...(release ? ['--release'] : []),
  ],
  { stdio: 'inherit' },
)
console.log(info.distribution + ' · ' + info.macOS + ' · ' + basename(chrome))
