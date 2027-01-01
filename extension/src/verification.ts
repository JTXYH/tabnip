import type { PageOutput, PublicationItem } from './page.js'
import {
  evidence,
  evidenceKind,
  matchingControls,
  validUrl,
  type Expectation,
  type Task,
} from './protocol.js'

export const studioOrigin = 'https://studio.youtube.com'
export const videoIdPattern = /^[a-zA-Z0-9_-]{11}$/

// Check the shape again before releasing a lock. The page reader filters
// individual DOM links, this boundary validates the complete observation.
function publicPost(origin: string, value: unknown) {
  const url = validUrl(value)
  if (!url || url.origin !== origin || value !== origin + url.pathname) return false
  if (/^https:\/\/(?:www\.)?(?:x|twitter)\.com$/.test(origin))
    return /^\/(?:\w{1,15}|i\/web)\/status\/[1-9]\d{0,19}$/.test(url.pathname)
  if (/^https:\/\/(?:www\.)?pinterest\.com$/.test(origin))
    return /^\/pin\/[1-9]\d{0,19}\/$/.test(url.pathname)
  return (
    /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname) &&
    /^\/posts\/[1-9]\d{0,19}$/.test(url.pathname)
  )
}

// Never put a private video ID, URL or DOM label in the saved task.
export async function taskDigest(task: Task, id: string) {
  const bytes = new TextEncoder().encode(task.id + ':' + id)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}

export function pinObjectDigest(task: Task, view: string, id: string) {
  return taskDigest(task, 'pin:' + view + ':' + id)
}

export function publicationDigest(task: Task, item: PublicationItem) {
  if (
    !item ||
    typeof item.id !== 'string' ||
    !/^[\w-]{1,128}$/.test(item.id) ||
    typeof item.kind !== 'string' ||
    !/^\w[\w-]{0,63}$/.test(item.kind) ||
    typeof item.scope !== 'string' ||
    !item.scope ||
    item.scope.length > 4096
  )
    return
  return taskDigest(task, JSON.stringify(['publication', task.origin, item.scope, item.kind, item.id]))
}

type Observation = PageOutput & { documentId: string }
type Decision =
  | { kind: 'ready' | 'saved' | 'attached' | 'uploaded' }
  | { kind: 'submitted'; videoId: string; publicRow?: true }
  | { kind: 'submitted'; urls: string[] }
  | { kind: 'submitted'; sameDraft: true; publicRow?: true }
  | { kind: 'refresh'; videoId: string }
  | { kind: 'failed'; code: 'upload_failed' | 'submission_failed' | 'unknown' }

// One verifier per wait. Site readers can supply observations, never release
// locks. An absent decision means keep the original reservation and poll only.
export class Verification {
  private previous?: {
    documentId: string
    kind:
      | 'public'
      | 'refresh'
      | 'sameDraft'
      | 'rejected'
      | 'attached'
      | 'uploaded'
      | 'permalink'
      | 'saved'
      | 'account'
    identity?: string
  }
  private readonly upload: Task['pendingUpload']
  private readonly submission: Task['pendingSubmission']

  constructor(
    private readonly task: Task,
    private readonly documentId: string,
    private readonly expected: Expectation | undefined,
    private readonly resume: boolean,
    private readonly checkSubmission: boolean,
    private readonly requireStable = false,
  ) {
    this.upload = task.pendingUpload
    this.submission = task.pendingSubmission
  }

  reset() {
    this.previous = undefined
  }

  get confirming() {
    return !!this.previous
  }

  async observe(result?: Observation, source?: Observation): Promise<Decision | undefined> {
    const previous = this.previous
    this.reset()
    if (!result || !result.documentId) return
    const { task, expected, resume, upload, submission } = this
    if (upload !== task.pendingUpload || submission !== task.pendingSubmission) return
    if (result.pinObject && !upload) return
    const changed = result.documentId !== this.documentId
    const studioEvidence = result.studioPublic || result.studioFailed || result.studioRefresh
    if ((result.acknowledgement || result.publicRows || source) && (!this.checkSubmission || upload))
      return
    const consecutive = (kind: NonNullable<typeof this.previous>['kind'], identity?: string) => {
      if (
        previous?.documentId === result.documentId &&
        previous.kind === kind &&
        previous.identity === identity
      )
        return true
      this.previous = { documentId: result.documentId, kind, identity }
      return false
    }
    if (upload) {
      if (
        upload === true ||
        submission ||
        upload.documentId !== this.documentId ||
        !upload.view ||
        !Number.isSafeInteger(upload.count) ||
        upload.count < 1 ||
        studioEvidence ||
        result.urls ||
        result.sameDraft
      )
        return
      // A saved Pin is the only selection we can identify across documents.
      if (changed) {
        if (
          !resume ||
          upload.count !== 1 ||
          !/^https:\/\/(?:www\.)?pinterest\.com$/.test(task.origin) ||
          !upload.pinDraft ||
          !/^[a-f0-9]{64}$/.test(upload.pinDraft) ||
          (result.verified && !result.pinObject) ||
          upload.pinDraft !== result.pinDraft
        )
          return
      } else if (result.pinDraft !== undefined) return
      // The editor can replace a photo without changing the draft or URL.
      // A previously observed asset only restricts which receipt may pass.
      const object = result.pinObject
      if (
        object &&
        (!/^https:\/\/(?:www\.)?pinterest\.com$/.test(task.origin) ||
          upload.count !== 1 ||
          object.view !== upload.view ||
          typeof object.id !== 'string' ||
          !/^[a-f0-9]{32}$/.test(object.id) ||
          (result.verified && result.verified !== 'uploaded'))
      )
        return
      if (upload.pinAssetDigest !== undefined && (result.verified || object)) {
        if (
          !object ||
          !upload.pinDraft ||
          !/^[a-f0-9]{64}$/.test(upload.pinDraft) ||
          (await pinObjectDigest(task, upload.view, object.id)) !== upload.pinAssetDigest ||
          upload !== task.pendingUpload ||
          task.pendingSubmission
        )
          return
      }
      if (!result.ok && result.code === 'upload_failed' && !result.verified)
        return { kind: 'failed', code: 'upload_failed' }
      if (!result.ok || result.code || result.issues?.length) return
      // An explicit server completion must survive timeout and reconnect.
      // Local attachment evidence must never silently weaken that contract.
      if (
        result.verified === 'attached' &&
        !upload.completionRequired &&
        resume &&
        !changed &&
        upload.count === 1 &&
        (!this.requireStable || consecutive('attached'))
      )
        return { kind: 'attached' }
      if (result.verified === 'uploaded' && (!this.requireStable || consecutive('uploaded', object?.id)))
        return { kind: 'uploaded' }
      return
    }
    if (this.checkSubmission) {
      if (
        !submission ||
        submission === true ||
        !submission.view ||
        submission.documentId !== this.documentId ||
        result.pinDraft
      )
        return
      if (result.acknowledgement || result.publicRows || source) {
        const item = result.acknowledgement
        const list = source ?? result
        if (
          changed ||
          !submission.publication ||
          !item ||
          studioEvidence ||
          !result.ok ||
          result.code ||
          result.verified ||
          result.urls ||
          result.sameDraft ||
          result.issues?.length ||
          !list.documentId ||
          !list.ok ||
          list.code ||
          list.verified ||
          list.issues?.length ||
          list.urls ||
          list.sameDraft ||
          list.studioFailed ||
          list.studioRefresh ||
          list.studioPublic ||
          (source && (result.publicRows || source.acknowledgement)) ||
          !Array.isArray(list.publicRows) ||
          (await publicationDigest(task, item)) !== submission.publication ||
          list.publicRows.filter(
            (row) => row?.id === item.id && row.kind === item.kind && row.scope === item.scope,
          ).length !== 1
        )
          return
        if (
          'studio' in submission &&
          (task.origin !== studioOrigin ||
            item.kind !== 'video' ||
            !videoIdPattern.test(item.id) ||
            (await taskDigest(task, item.id)) !== submission.studio)
        )
          return
        if ('receipt' in submission && (submission.receipt !== true || task.origin === studioOrigin))
          return
        if (
          submission !== task.pendingSubmission ||
          task.pendingUpload ||
          !consecutive('public', JSON.stringify([submission.publication, list.documentId]))
        )
          return
        return 'studio' in submission
          ? { kind: 'submitted', videoId: item.id, publicRow: true }
          : { kind: 'submitted', sameDraft: true, publicRow: true }
      }
      if ('receipt' in submission) {
        if (changed || studioEvidence || task.origin === studioOrigin || submission.receipt !== true)
          return
        if (
          !result.ok &&
          result.code === 'submission_failed' &&
          !result.verified &&
          !result.sameDraft &&
          !result.urls &&
          consecutive('rejected')
        )
          return { kind: 'failed', code: 'submission_failed' }
        if (!result.ok || result.code || result.verified !== 'submitted') return
        if (
          submission.editorPath === true &&
          result.sameDraft === true &&
          !result.urls &&
          consecutive('sameDraft')
        )
          return { kind: 'submitted', sameDraft: true }
        if (
          result.sameDraft === undefined &&
          result.urls?.length === 1 &&
          publicPost(task.origin, result.urls[0]) &&
          (!this.requireStable || consecutive('permalink', result.urls[0]))
        )
          return { kind: 'submitted', urls: result.urls }
        return
      }
      if (
        !result.ok ||
        result.code ||
        result.verified ||
        result.urls ||
        result.sameDraft ||
        task.origin !== studioOrigin
      )
        return
      const published = result.studioPublic ?? []
      const failed = result.studioFailed ?? []
      const refresh = result.studioRefresh
      for (const id of new Set([...published, ...failed, ...(refresh ? [refresh] : [])])) {
        if (!videoIdPattern.test(id) || (await taskDigest(task, id)) !== submission.studio) continue
        if (Number(published.includes(id)) + Number(failed.includes(id)) + Number(refresh === id) !== 1)
          return
        if (failed.includes(id)) return { kind: 'failed', code: 'submission_failed' }
        const kind = refresh === id ? 'refresh' : 'public'
        if (kind === 'refresh' && (changed || submission.refreshed || !task.interact)) return
        // Do not trust an optimistic row. A gap, navigation, contradiction
        // or change of observation type restarts the consecutive pair.
        if (!consecutive(kind)) return
        if (kind === 'refresh') return { kind: 'refresh', videoId: id }
        return { kind: 'submitted', videoId: id }
      }
      return
    }

    if (!result.ok || result.code) return
    const page = result.page
    if (typeof expected === 'string') {
      if (!page?.text.includes(expected) && !(changed && result.outsideViewport)) return
    } else if (evidence(expected)) {
      if ((changed && !('account' in expected)) || result.verified !== evidenceKind(expected)) return
      if ('submitted' in expected || 'uploaded' in expected) return
    } else if (
      !expected ||
      !page ||
      page.next ||
      page.incompleteControls ||
      matchingControls(page, expected).length !== 1
    )
      return
    // Seeing a heading, button or account can never prove publication.
    if (submission) return { kind: 'failed', code: 'unknown' }
    if (evidence(expected) && 'account' in expected) {
      // A switch can replace the document after a transient optimistic
      // update. Both observations must come from the same final document.
      if (result.issues?.length || !consecutive('account', expected.account)) return
    }
    if (evidence(expected) && 'saved' in expected) {
      if (this.requireStable && !consecutive('saved')) return
      return { kind: 'saved' }
    }
    return { kind: 'ready' }
  }
}
