import type { PageInput, PageOutput } from './page.js'

type FileInfo = { name: string; size: number; modified: number | null }
export type UploadChunk = { sequence: number; data: string; last: boolean; file?: FileInfo }
// Recording the one selection returns a way to mark a synchronous rejection
// without exporting a File, a selector or any document proof.
export type PrepareUpload = (
  files: File[],
  notice?: string,
) => (() => () => boolean) | 'duplicate' | undefined

export function isUploadChunk(value: unknown): value is UploadChunk {
  if (!value || typeof value !== 'object') return false
  const { sequence, data, last, file } = value as UploadChunk
  if (
    !Number.isSafeInteger(sequence) ||
    sequence < 0 ||
    typeof data !== 'string' ||
    typeof last !== 'boolean'
  )
    return false
  if (file === undefined) return sequence !== 0
  return (
    !!file &&
    typeof file.name === 'string' &&
    !!file.name &&
    !file.name.includes('/') &&
    Number.isSafeInteger(file.size) &&
    file.size >= 0 &&
    (file.modified === null || Number.isSafeInteger(file.modified))
  )
}

// Runs in the reader's isolated world, pinned to the document from read.
// Keep parts on the short-lived view, never in task storage or the page DOM.
export async function executeUpload(input: PageInput): Promise<PageOutput> {
  type Transfer = {
    ref: string
    next: number
    files: File[]
    current?: { info: FileInfo; received: number; parts: Blob[] }
  }
  type View = {
    view: string
    href: string
    entries: Map<
      string,
      {
        element: HTMLElement
        isCurrent?: (checkAccount?: boolean) => boolean
        prepareUpload?: PrepareUpload
      }
    >
    readObserver?: MutationObserver
    transfer?: Transfer
  }
  const world = globalThis as typeof globalThis & { __tabnipView?: View }
  const stale = { ok: false, code: 'stale' } as const
  const chunk = input.upload
  if (input.mode !== 'upload' || !input.ref || !chunk) return stale
  if (input.checkOwnership && (await chrome.runtime.sendMessage({ op: 'task-access' })) !== true)
    return { ok: false, code: 'scope' }
  if (window.top !== window || location.origin !== input.origin || !/^https?:$/.test(location.protocol))
    return { ok: false, code: 'scope' }
  const cache = world.__tabnipView
  if (!cache || cache.view !== input.view || cache.href !== location.href) return stale
  const entry = cache.entries.get(input.ref)
  const target = entry?.element
  if (!(target instanceof HTMLInputElement) || target.type !== 'file' || !entry?.isCurrent?.(chunk.last))
    return stale
  if (input.deadline !== undefined && Date.now() > input.deadline) return stale
  if (chunk.sequence === 0) cache.transfer = { ref: input.ref, next: 0, files: [] }
  const state = cache.transfer
  if (!state || state.ref !== input.ref || state.next !== chunk.sequence) return stale
  // A failed or interrupted transfer never dispatches a partial file list.
  delete cache.transfer
  if (chunk.file) {
    if (state.current) return stale
    if (state.files.length && !target.multiple) return { ok: false, code: 'blocked' }
    state.current = { info: chunk.file, received: 0, parts: [] }
  }
  const current = state.current
  if (!current) return stale
  const { info } = current
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = Uint8Array.from(atob(chunk.data), (ch) => ch.charCodeAt(0))
  } catch {
    return stale
  }
  current.received += bytes.length
  if (current.received > info.size) return stale
  current.parts.push(new Blob([bytes]))
  if (current.received === info.size) {
    // File() does not infer the MIME type. Unknown extensions still pass through.
    const types: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      svg: 'image/svg+xml',
      avif: 'image/avif',
      heic: 'image/heic',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      m4v: 'video/x-m4v',
      webm: 'video/webm',
      avi: 'video/x-msvideo',
      mkv: 'video/x-matroska',
      mpeg: 'video/mpeg',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      wav: 'audio/wav',
      ogg: 'audio/ogg',
      pdf: 'application/pdf',
      txt: 'text/plain',
      csv: 'text/csv',
      json: 'application/json',
      html: 'text/html',
      md: 'text/markdown',
      zip: 'application/zip',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }
    const ext = info.name.split('.').at(-1)!.toLowerCase()
    state.files.push(
      new File(current.parts, info.name, {
        type: Object.hasOwn(types, ext) ? types[ext] : '',
        // Missing timestamps must stay stable across duplicate checks.
        lastModified: info.modified ?? 0,
      }),
    )
    delete state.current
  }
  if (!chunk.last) {
    state.next++
    cache.transfer = state
    return { ok: true }
  }
  if (state.current || !state.files.length) return stale
  cache.readObserver?.disconnect()
  delete world.__tabnipView
  const list = new DataTransfer()
  for (const file of state.files) list.items.add(file)
  if (list.files.length !== state.files.length) return { ok: false, code: 'blocked' }
  const notice =
    input.expected && typeof input.expected === 'object' && 'uploaded' in input.expected
      ? input.expected.uploaded
      : undefined
  const record = entry.prepareUpload?.(state.files, notice)
  if (record === 'duplicate') return { ok: false, code: 'duplicate_file' }
  if (!record) return stale
  if (input.deadline !== undefined && Date.now() > input.deadline) return stale
  target.files = list.files
  if (
    target.files?.length !== state.files.length ||
    state.files.some((file, i) => target.files?.[i] !== file)
  )
    return { ok: false, code: 'unknown' }
  // The site can synchronously replace a FileList or dispatch a second
  // selection from inside either handler. Never send change for a substituted
  // list, even if the replacement has exactly the same name and size.
  const inputEvent = new Event('input', { bubbles: true, composed: true })
  const changeEvent = new Event('change', { bubbles: true })
  const watch = new AbortController()
  const changed: PageOutput = { ok: false, code: 'unknown', issues: ['upload_file_changed'] }
  let nested = false
  const observe = (event: Event) => {
    const field = event.composedPath()[0]
    if (
      event !== inputEvent &&
      event !== changeEvent &&
      field instanceof HTMLInputElement &&
      field.type === 'file'
    )
      nested = true
  }
  const replaced = () =>
    nested ||
    (!!target.files?.length &&
      (target.files.length !== state.files.length ||
        state.files.some((file, i) => target.files?.[i] !== file)))
  try {
    for (const node of [window, target])
      for (const type of ['input', 'change'])
        node.addEventListener(type, observe, { capture: true, signal: watch.signal })
    target.dispatchEvent(inputEvent)
    if (replaced()) return changed
    if (!target.files?.length) return { ok: false, code: 'unknown', issues: ['upload_picker_cleared'] }
    target.dispatchEvent(changeEvent)
    if (replaced()) return changed
  } finally {
    watch.abort()
  }
  const rejected = record()
  // Selection is the only effect under our control. A site may consume,
  // reject or replace the picker synchronously or on its next render.
  await new Promise<void>((resolve) => setTimeout(resolve, input.settle?.interval ?? 0))
  if (input.checkOwnership && (await chrome.runtime.sendMessage({ op: 'task-access' })) !== true)
    return { ok: false, code: 'scope' }
  // Once the events have fired, a cleared or replaced picker says nothing
  // about server acceptance. Report what changed and keep the original guard.
  if ((input.deadline !== undefined && Date.now() > input.deadline) || location.origin !== input.origin)
    return { ok: false, code: 'unknown' }
  // Report an editor transition only after a verified selection in this
  // document, with both events dispatched. A lost response is still unknown.
  if (cache.href !== location.href)
    return { ok: false, code: 'unknown', issues: ['upload_context_changed'] }
  if (!target.isConnected) return { ok: false, code: 'unknown', issues: ['upload_picker_removed'] }
  if (!entry.isCurrent()) return { ok: false, code: 'unknown', issues: ['upload_context_changed'] }
  if (!target.files?.length) return { ok: false, code: 'unknown', issues: ['upload_picker_cleared'] }
  if (
    target.files.length !== state.files.length ||
    state.files.some((file, i) => target.files?.[i] !== file)
  )
    return { ok: false, code: 'unknown', issues: ['upload_file_changed'] }
  if (target.matches('[aria-invalid="true"],:invalid')) {
    return { ok: false, code: rejected() ? 'upload_failed' : 'unknown' }
  }
  return { ok: true }
}
