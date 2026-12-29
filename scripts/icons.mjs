// Source for the white cat logo. Deterministic PNGs, no dependencies.
import { deflateSync, crc32 } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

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

function curve(path, x1, y1, x2, y2, x3, y3) {
  const [x0, y0] = path.at(-1)
  for (let i = 1; i <= 16; i++) {
    const t = i / 16
    const s = 1 - t
    path.push([
      s ** 3 * x0 + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t ** 3 * x3,
      s ** 3 * y0 + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t ** 3 * y3,
    ])
  }
}

// Trace half of the 128-unit mark from forehead to chin. X is distance
// from the centerline so both ears and both eyes are exact mirrors.
const outline = [[0, 27.6]]
curve(outline, 7.8, 27.6, 11.1, 27, 15.4, 22.7)
curve(outline, 20.3, 17.8, 26.1, 12.7, 33, 12.7)
curve(outline, 46.8, 12.7, 51.6, 30.5, 53.2, 46.2)
curve(outline, 60, 54.7, 64, 64.5, 64, 74.6)
curve(outline, 64, 88.6, 54.8, 101.3, 43, 107.7)
curve(outline, 31.9, 113.7, 16.1, 115.3, 0, 115.3)

const face = [[0, 32.9]]
curve(face, 9.2, 32.9, 13.6, 32, 19, 26.5)
curve(face, 23.2, 22.2, 28.6, 18.1, 33, 18.1)
curve(face, 42.6, 18.1, 46.7, 34.7, 47.7, 48.1)
curve(face, 54.4, 56.1, 58.6, 65.2, 58.6, 74.6)
curve(face, 58.6, 86.8, 50.7, 97.6, 40.2, 103.2)
curve(face, 30.6, 108.3, 16.6, 110.3, 0, 110.3)

const ear = [[24, 31.2]]
curve(ear, 24.5, 29.5, 30.9, 23.6, 33.9, 23.6)
curve(ear, 37.4, 23.6, 41, 33.9, 41, 38.9)
curve(ear, 41, 41.3, 39.8, 40.7, 38, 39.4)
curve(ear, 30.9, 34.5, 23.5, 32.8, 24, 31.2)

const blue = [0, 65, 209, 255]
const peach = [255, 176, 161, 255]
const white = [255, 255, 255, 255]
const clear = [0, 0, 0, 0]

function color(x, y, size) {
  const dx = Math.abs(x - 64)
  if (!contains(dx, y, outline)) return clear
  // Keep the outline close to a full pixel and align the eyes at toolbar size.
  const small = size === 16
  const inside = small ? contains(dx * 1.05, 64 + (y - 64) * 1.06, face) : contains(dx, y, face)
  if (!inside) return blue
  if (y < 41 && contains(dx, y, ear)) return peach
  const eye = small ? rounded(dx - 8, y - 52, 16, 32, 8) : rounded(dx - 8.8, y - 54.4, 11.5, 26.4, 5.75)
  return eye ? blue : white
}
// The app uses the same mark with a softly shaded tile for the Dock.
function appColor(x, y, n) {
  if (!rounded(x - 11, y - 11, 106, 106, 24)) return clear
  const logo = color((x - 64) / 0.67 + 64, (y - 64) / 0.67 + 64, n)
  if (logo[3]) return logo
  const t = (y - 11) / 106
  return [248 - 42 * t, 252 - 28 * t, 255, 255]
}

// The status item uses a template so macOS can tint it for the active menu bar.
function menuColor(x, y) {
  const dx = Math.abs(x - 64)
  if (!contains(dx, y, outline) || rounded(dx - 7, y - 51, 14.5, 33, 7)) return clear
  return [0, 0, 0, 255]
}

function render(n, paint = color) {
  const raw = Buffer.alloc(n * (1 + n * 4))
  const samples = paint === appColor ? Math.min(8, 1024 / n) : 8
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const sum = [0, 0, 0, 0]
      for (let sy = 0; sy < samples; sy++)
        for (let sx = 0; sx < samples; sx++) {
          const pixel = paint(
            ((col + (sx + 0.5) / samples) / n) * 128,
            ((row + (sy + 0.5) / samples) / n) * 128,
            n,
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
  return png
}
if (process.argv[2] === '--menu') {
  const out = process.argv[3]
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'MenuCatTemplate.png'), render(18, menuColor))
  writeFileSync(join(out, 'MenuCatTemplate@2x.png'), render(36, menuColor))
} else if (process.argv[2] === '--app') {
  const out = process.argv[3]
  mkdirSync(out, { recursive: true })
  const images = new Map()
  for (const n of [16, 32, 128, 256, 512])
    for (const scale of [1, 2]) {
      const px = n * scale
      if (!images.has(px)) images.set(px, render(px, appColor))
      writeFileSync(
        join(out, 'icon_' + n + 'x' + n + (scale === 2 ? '@2x' : '') + '.png'),
        images.get(px),
      )
    }
} else {
  for (const n of [16, 32, 48, 128]) writeFileSync('extension/static/icons/' + n + '.png', render(n))
}
