import { protocolLimits } from './limits.js'
import { execute, type ImageSample } from './page.js'
import { isUploadChunk } from './upload.js'

// The native stream ends here, in the worker. Never put a path, a file,
// the local sample, or a selected reference in an injected PageInput.
// One comparison per task and only consecutive chunks of one raster file.
export class ImageComparison {
  private transfer?: { id: string; size: number; next: number; received: number; parts: Blob[] }
  private timer?: ReturnType<typeof setTimeout>
  clear() {
    clearTimeout(this.timer)
    this.transfer = undefined
  }
  async read(id: unknown, chunk: unknown): Promise<ImageSample | 'more' | undefined> {
    const previous = this.transfer
    this.clear()
    if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id) || !isUploadChunk(chunk)) return
    const file = chunk.file
    if (file && (chunk.sequence !== 0 || !/\.(?:png|jpe?g|avif|webp)$/i.test(file.name) || !file.size))
      return
    const pending = file ? { id, size: file.size, next: 0, received: 0, parts: [] as Blob[] } : previous
    if (!pending || pending.id !== id || pending.next++ !== chunk.sequence || !chunk.data) return
    try {
      const bytes = Uint8Array.from(atob(chunk.data), (char) => char.charCodeAt(0))
      pending.received += bytes.length
      if (
        !bytes.length ||
        pending.received > pending.size ||
        chunk.last !== (pending.received === pending.size)
      )
        return
      pending.parts.push(new Blob([bytes]))
      if (!chunk.last) {
        this.transfer = pending
        this.timer = setTimeout(() => this.clear(), protocolLimits.batchBaseMs)
        return 'more'
      }
      // The very same decoder and tile loop sample both sides, using
      // the browser's decoded pixels including orientation and alpha.
      const result = await execute(
        {
          mode: 'receipt',
          detail: 'attachments',
          view: id,
          origin: '',
          deadline: Date.now() + protocolLimits.injectionMs,
        },
        false,
        new Blob(pending.parts),
      )
      return result.sample
    } catch {
      return
    }
  }
}
