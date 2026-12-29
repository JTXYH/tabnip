import assert from 'node:assert/strict'
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { inlineMascot } from './card-art.mjs'
import { bundledDocs } from './docs.mjs'

// Copy only the MCP runtime. Development fixtures and any files added to
// scripts/tabnip-card locally must stay out of both distributions.
export const cardFiles = Object.freeze(['bridge.js', 'direct.html', 'mcp.mjs', 'progress.mjs'])
export const cardLocations = ['card', 'Tabnip.app/Contents/Resources/card']

export function copyCard(source, destination) {
  assert.ok(lstatSync(source).isDirectory(), 'Invalid card directory')
  mkdirSync(destination)
  for (const name of cardFiles) {
    const file = join(source, name)
    assert.ok(lstatSync(file).isFile(), 'Invalid card file ' + name)
    copyFileSync(file, join(destination, name))
  }
}

export async function buildCard(destination) {
  copyCard('scripts/tabnip-card', destination)
  const template = join(destination, 'direct.html')
  writeFileSync(template, await inlineMascot(readFileSync(template, 'utf8')))
}

export function checkCardEntries(entries, root) {
  for (const location of cardLocations) {
    const prefix = root + '/' + location + '/'
    const actual = entries.filter(
      (p) => p !== prefix && p.toLowerCase().startsWith(prefix.toLowerCase()),
    )
    assert.deepEqual(
      actual.sort(),
      cardFiles.map((name) => prefix + name).sort(),
      'Unexpected card files in ' + location,
    )
  }
}

export function signing(release, env, run) {
  const identity = env.TABNIP_SIGNING_IDENTITY
  const profile = env.TABNIP_NOTARY_PROFILE
  if (release) {
    assert.match(
      identity || '',
      /^Developer ID Application: .+ \([A-Z0-9]{10}\)$/,
      'Developer ID Application identity required',
    )
    assert.ok(profile, 'Missing TABNIP_NOTARY_PROFILE')
  }
  return (path, id) => {
    run('/usr/bin/codesign', [
      '--force',
      '--identifier',
      id,
      '--options',
      'runtime',
      release ? '--timestamp' : '--timestamp=none',
      '--sign',
      release ? identity : '-',
      path,
    ])
    run('/usr/bin/codesign', ['--verify', '--strict', '--all-architectures', path])
  }
}

export function buildApp({ run, sign, folder, target, targets, version }) {
  const app = join(folder, 'Tabnip.app')
  const contents = join(app, 'Contents')
  const mac = join(contents, 'MacOS')
  const resources = join(contents, 'Resources')
  const helpers = join(contents, 'Helpers')
  const binary = join(mac, 'Tabnip')
  for (const dir of [mac, resources, helpers]) mkdirSync(dir, { recursive: true })
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const config = {
    CFBundleDisplayName: 'Tabnip',
    CFBundleName: 'Tabnip',
    CFBundleExecutable: 'Tabnip',
    CFBundleIconFile: 'Tabnip.icns',
    CFBundleIdentifier: 'com.tabnip.app',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    CFBundleDevelopmentRegion: 'en',
    CFBundleLocalizations: ['en', 'zh-Hans', 'zh-Hant'],
    CFBundleInfoDictionaryVersion: '6.0',
    LSMinimumSystemVersion: '13.0',
    // Start without a transient Dock tile. The app restores its saved policy at launch.
    LSUIElement: true,
    NSHighResolutionCapable: true,
    NSPrincipalClass: 'NSApplication',
    LSApplicationCategoryType: 'public.app-category.productivity',
  }
  const plist = join(contents, 'Info.plist')
  // Binary plists retain booleans and array types.
  writeFileSync(plist, JSON.stringify(config))
  run('/usr/bin/plutil', ['-convert', 'binary1', plist])
  run('/usr/bin/plutil', ['-lint', plist])
  copyFileSync(join(folder, 'tabnip'), join(helpers, 'tabnip'))
  copyCard(join(folder, 'card'), join(resources, 'card'))
  for (const file of [
    ...bundledDocs,
    'THIRD-PARTY-NOTICES.txt',
    'RUST-LIBRARY.html',
    'extension',
    'skills',
  ]) {
    if (existsSync(join(folder, file)))
      cpSync(join(folder, file), join(resources, file), { recursive: true })
  }
  const staging = mkdtempSync(join(target, 'macos-'))
  try {
    const icons = join(staging, 'Tabnip.iconset')
    run(process.execPath, ['scripts/icons.mjs', '--menu', resources])
    run(process.execPath, ['scripts/icons.mjs', '--app', icons])
    run('/usr/bin/iconutil', ['-c', 'icns', '-o', join(resources, 'Tabnip.icns'), icons])
    const slices = targets.map((triple) => {
      const arch = triple.startsWith('aarch64') ? 'arm64' : 'x86_64'
      const output = join(staging, arch)
      run(
        '/usr/bin/xcrun',
        [
          'swiftc',
          '-parse-as-library',
          '-Osize',
          '-whole-module-optimization',
          '-warnings-as-errors',
          '-target',
          arch + '-apple-macosx' + config.LSMinimumSystemVersion,
          '-module-name',
          'Tabnip',
          '-module-cache-path',
          join(target, 'swift-cache'),
          '-file-prefix-map',
          process.cwd() + '=/build',
          '-Xlinker',
          '-reproducible',
          'macos/IconPreferences.swift',
          'macos/Maintenance.swift',
          'macos/Tabnip.swift',
          '-o',
          output,
        ],
        { stdio: 'inherit' },
      )
      return output
    })
    if (slices.length > 1) run('/usr/bin/lipo', ['-create', ...slices, '-output', binary])
    else copyFileSync(slices[0], binary)
    for (const prefix of ['/Users/', '/private/var/folders/', process.cwd()])
      assert.ok(!readFileSync(binary).includes(prefix), 'Private build path in app')
    sign(app, config.CFBundleIdentifier)
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--all-architectures', app])
    return app
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

// Only an explicit public release submits the developer-signed package.
export function notarize({ run, app, folder, env, target }) {
  const staging = mkdtempSync(join(target, 'notary-'))
  try {
    const file = join(staging, 'Tabnip.zip')
    run('/usr/bin/ditto', ['-c', '-k', '--keepParent', folder, file])
    const result = JSON.parse(
      run('/usr/bin/xcrun', [
        'notarytool',
        'submit',
        file,
        '--keychain-profile',
        env.TABNIP_NOTARY_PROFILE,
        '--wait',
        '--output-format',
        'json',
      ]),
    )
    assert.equal(result.status, 'Accepted', 'Apple notarization did not succeed')
    run('/usr/bin/xcrun', ['stapler', 'staple', app])
    run('/usr/bin/xcrun', ['stapler', 'validate', app])
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', app])
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
