// Source for the tiny tab-and-pointer brand mark. Deterministic PNGs, no dependencies.
import { deflateSync, crc32 } from 'node:zlib'
import { writeFileSync } from 'node:fs'

function uint(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function chunk(type, data) {
  const payload = Buffer.concat([Buffer.from(type), data])
  return Buffer.concat([uint(data.length), payload, uint(crc32(payload))])
}
function rounded(x, y, w, h, r) {
  const dx = Math.max(0, Math.abs(x - w / 2) - w / 2 + r)
  const dy = Math.max(0, Math.abs(y - h / 2) - h / 2 + r)
  return dx * dx + dy * dy <= r * r
}
function contains(x, y, points) {
  let inside = false
  let [u, v] = points.at(-1)
  for (const [a, b] of points) {
    if (b > y !== v > y && x < ((u - a) * (y - b)) / (v - b) + a) inside = !inside
    u = a
    v = b
  }
  return inside
}
const arrow = [
  [43, 40],
  [85, 56],
  [68, 62],
  [81, 77],
  [73, 84],
  [60, 68],
  [54, 84],
]
function color(x, y) {
  if (!rounded(x, y, 100, 100, 24)) return [0, 0, 0, 0]
  if (contains(x, y, arrow)) return [255, 211, 70, 255]
  if (
    (rounded(x - 17, y - 26, 61, 48, 9) || rounded(x - 17, y - 18, 32, 22, 8)) &&
    !rounded(x - 25, y - 34, 45, 32, 3) &&
    !(x > 43 && y > 45) &&
    !(x > 63 && y > 40)
  )
    return [252, 255, 251, 255]
  return [11, 87, 208, 255]
}
for (const n of [16, 32, 48, 128]) {
  const raw = Buffer.alloc(n * (1 + n * 4))
  const samples = 8
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const sum = [0, 0, 0, 0]
      for (let sy = 0; sy < samples; sy++)
        for (let sx = 0; sx < samples; sx++) {
          const pixel = color(
            ((col + (sx + 0.5) / samples) / n) * 100,
            ((row + (sy + 0.5) / samples) / n) * 100,
          )
          for (let k = 0; k < 4; k++) sum[k] += pixel[k]
        }
      for (let k = 0; k < 4; k++)
        raw[row * (n * 4 + 1) + 1 + col * 4 + k] = Math.round(
          sum[k] / (k === 3 ? samples * samples : sum[3] / 255 || 1),
        )
    }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.concat([uint(n), uint(n), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
  writeFileSync('extension/static/icons/' + n + '.png', png)
}
