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
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
assert.equal(process.platform, 'darwin', 'Build the macOS release on a Mac.')
const universal = process.argv.includes('--universal')
const arch = universal ? 'universal' : process.arch
const version = JSON.parse(readFileSync('package.json')).version
const out = resolve('dist')
const name = 'DriveMyTab-' + version + '-macos-' + arch
const folder = join(out, name)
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
const paths = []
for (const triple of targets) {
  run('cargo', ['build', '--release', '--locked', '--target', triple], { stdio: 'inherit' })
  paths.push(join(target, triple, 'release', 'drivemytab'))
}
mkdirSync(out, { recursive: true })
const exe = join(out, 'drivemytab')
if (universal) run('lipo', ['-create', ...paths, '-output', exe])
else copyFileSync(paths[0], exe)
run('codesign', [
  '--force',
  '--sign',
  '-',
  '--timestamp=none',
  '--identifier',
  'com.drivemytab.host',
  exe,
])
run('codesign', ['--verify', '--strict', '--all-architectures', exe])
assert.equal(run(exe, ['--version']).trim(), 'DriveMyTab ' + version)
const bytes = readFileSync(exe)
for (const p of [...prefix, '/Users/', '/private/var/folders/', '--remote-debugging-']) {
  if (p.length > 2) assert.ok(!bytes.includes(p), 'Unexpected path or debugging flag in executable')
}

// Preserve the actual license texts from the exact locked crates.
const data = JSON.parse(
  run('cargo', ['metadata', '--format-version', '1', '--locked'], { maxBuffer: 4194304 }),
)
const notices = [
  'DriveMyTab ' + version + ' · Third-party notices',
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
for (const p of ['LICENSE', 'INSTALL.md', 'PRIVACY.md', 'skills/drivemytab'])
  cpSync(p, join(folder, p), { recursive: true })
cpSync(join(out, 'extension'), join(folder, 'extension'), { recursive: true })
copyFileSync(exe, join(folder, 'drivemytab'))
writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'))
const rustCopyright = join(
  run('rustc', ['--print', 'sysroot']).trim(),
  'share/doc/rust/COPYRIGHT-library.html',
)
if (existsSync(rustCopyright)) copyFileSync(rustCopyright, join(folder, 'RUST-LIBRARY.html'))

const epoch = new Date(Number(process.env.SOURCE_DATE_EPOCH || 946684800) * 1000)
function files(path) {
  const meta = lstatSync(path)
  assert.ok(!meta.isSymbolicLink(), path)
  if (meta.isDirectory())
    return readdirSync(path)
      .sort()
      .flatMap((p) => files(join(path, p)))
  assert.doesNotMatch(basename(path), /^\./)
  utimesSync(path, epoch, epoch)
  return [path]
}
const archive = join(out, name + '.zip')
rmSync(archive, { force: true })
const entries = files(folder).map((p) => p.slice(out.length + 1))
run('zip', ['-Xq', archive, '-@'], {
  cwd: out,
  env: { ...env, TZ: 'UTC' },
  input: entries.join('\n') + '\n',
})
run('unzip', ['-tq', archive])
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
writeFileSync(join(out, 'SHA256SUMS'), digest + '  ' + basename(archive) + '\n')
console.log('Packaged ' + basename(archive) + ' · ' + entries.length + ' files · ' + digest)
