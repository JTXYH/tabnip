import type { Preview } from './protocol.js'

const width = 432
const height = 240
let pointer: Path2D | undefined

// Draw only measured geometry. The fixed backing store avoids DOM layout reads
// and stays below 0.4 MiB of RGBA pixels per visible tab.
export function paintThumbnail(canvas: HTMLCanvasElement, preview: Preview, dark: boolean) {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return
  ctx.fillStyle = dark ? '#252933' : '#fff'
  ctx.fillRect(0, 0, width, height)
  if (!Number.isFinite(preview.aspect) || preview.aspect <= 0) return

  // Fit the entire viewport, including portrait pages, without stretching it.
  const w = Math.min(width - 8, (height - 8) * preview.aspect)
  const h = w / preview.aspect
  ctx.save()
  ctx.translate((width - w) / 2, (height - h) / 2)
  ctx.fillStyle = dark ? '#758299' : '#c1cad8'
  ctx.beginPath()
  for (const line of preview.lines ?? []) {
    const weight = Math.max(2, line.h * h * 0.78)
    ctx.roundRect(line.x * w, (line.y + line.h / 2) * h - weight / 2, line.w * w, weight, 3)
  }
  ctx.fill()

  ctx.lineWidth = 1.5
  ctx.strokeStyle = dark ? '#687995' : '#bdc9db'
  for (const box of preview.boxes) {
    const x = box.x * w
    const y = box.y * h
    const bw = Math.max(3, box.w * w)
    const bh = Math.max(3, box.h * h)
    ctx.beginPath()
    if (box.kind === 'link' && bh < 18) {
      const weight = Math.max(2, bh * 0.5)
      ctx.roundRect(x, y + (bh - weight) / 2, bw, weight, 4)
      ctx.fillStyle = dark ? '#96afd2' : '#99afcf'
      ctx.fill()
    } else {
      ctx.roundRect(x, y, bw, bh, box.kind === 'check' ? 1.5 : 4)
      if (box.kind === 'button') {
        ctx.fillStyle = dark ? '#9cbbec' : '#5e7399'
        ctx.fill()
      } else {
        ctx.fillStyle = dark ? '#323d50' : '#f1f5fc'
        ctx.fill()
        ctx.stroke()
      }
    }
  }

  const target = preview.target
  if (target) {
    const x = (target.x + target.w / 2) * w
    const y = (target.y + target.h / 2) * h
    ctx.beginPath()
    ctx.roundRect(target.x * w - 2, target.y * h - 2, target.w * w + 4, target.h * h + 4, 5)
    ctx.fillStyle = dark ? '#6199ff55' : '#4688fa35'
    ctx.strokeStyle = dark ? '#88baff' : '#286bfc'
    ctx.lineWidth = 2
    ctx.fill()
    ctx.stroke()

    // Keep the tip at the target center even at the viewport edges.
    pointer ??= new Path2D('M0 0 L18 12 L10 13 L15 21 L11 23 L6 15 L1 21 Z')
    ctx.translate(x, y)
    ctx.scale(x + 20 > w ? -1 : 1, y + 25 > h ? -1 : 1)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3
    ctx.strokeStyle = '#fff'
    ctx.fillStyle = '#191b20'
    ctx.stroke(pointer)
    ctx.fill(pointer)
  }
  ctx.restore()
}
