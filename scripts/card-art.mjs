// A running v2 server reads only direct.html and bridge.js after an upgrade.
// Ship the same self-contained template it would get from a new server.
export async function inlineMascot(template) {
  if (!template.includes('<!--mascot-->')) throw Error('Missing mascot placeholder')
  const { mascotArt } = await import(
    process.features.typescript ? '../extension/src/mascot.ts' : '../dist/extension/mascot.js'
  )
  const { css, face, props } = mascotArt
  const data = JSON.stringify({ face, props }).replaceAll('<', '\\u003c')
  return template.replace(
    '<!--mascot-->',
    () =>
      '<style>' + css + '</style><script type="application/json" id="mascot-art">' + data + '</script>',
  )
}
