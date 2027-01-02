import type { PageOutput, PublicationItem } from './page.js'
import {
  compareRecord,
  submissionEvidence,
  uploadEvidence,
  type Resource,
  type Truth,
  type OperationEvidence,
} from './evidence.js'
import type { PageIssue } from './protocol.js'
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

export async function resourceDigest(task: Task, item: Resource) {
  const pending = task.pendingUpload
  if (
    !pending ||
    pending === true ||
    !pending.action ||
    task.actions?.at(-1) !== pending.action ||
    !['asset', 'file', 'video'].includes(item.kind) ||
    (item.draft !== undefined && (typeof item.draft !== 'string' || !/^[\w-]{1,128}$/.test(item.draft)))
  )
    return
  const digest = await publicationDigest(task, item)
  if (!digest || task.pendingUpload !== pending) return
  return taskDigest(
    task,
    JSON.stringify([
      'selection',
      pending.action,
      pending.view,
      pending.documentId,
      pending.round,
      pending.streamDigest,
      digest,
      item.draft,
    ]),
  )
}

type Observation = PageOutput & { documentId: string }

// An editor can retract a local attachment while the other task is being
// read. This is negative evidence about the editor, not a result-list row.
export function localVeto(result: Observation) {
  const facts = result.uploadFacts
  if (
    facts?.owner === 'changed' ||
    facts?.localSource === 'conflict' ||
    facts?.attachment === 'conflict' ||
    facts?.reportedReady === 'conflict'
  )
    return 'conflict'
  if (result.code === 'upload_failed' || facts?.reportedReady === 'rejected') return 'rejected'
  return
}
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
      | 'resource'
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
  report?: OperationEvidence
  issue?: PageIssue
  private readonly round: number
  private readonly upload: Task['pendingUpload']
  private readonly submission: Task['pendingSubmission']

  constructor(
    private readonly task: Task,
    private readonly documentId: string,
    private readonly expected: Expectation | undefined,
    private readonly resume: boolean,
    private readonly checkSubmission: boolean,
    private readonly requireStable = false,
    private readonly separate = false,
  ) {
    this.round = task.round
    this.upload = task.pendingUpload
    this.submission = task.pendingSubmission
  }

  reset() {
    this.previous = undefined
    this.report = undefined
    this.issue = undefined
  }

  get confirming() {
    return !!this.previous
  }

  async observe(result?: Observation, source?: Observation): Promise<Decision | undefined> {
    const decision = await this.decide(result, source)
    if (
      this.upload !== this.task.pendingUpload ||
      this.submission !== this.task.pendingSubmission ||
      this.round !== this.task.round
    ) {
      this.reset()
      return
    }
    if (!result || !result.documentId) return
    if (this.upload && this.upload !== true && !this.report) {
      this.report = uploadEvidence(
        result.documentId === this.documentId ? result.uploadFacts : undefined,
        decision?.kind === 'failed' && decision.code === 'upload_failed'
          ? 'upload_failed'
          : decision?.kind === 'uploaded' || decision?.kind === 'attached'
            ? decision.kind
            : undefined,
        'unknown',
        result.issues,
      )
    }
    if (this.checkSubmission && this.submission && this.submission !== true) {
      const bound = !!this.submission.publication
      const success = decision?.kind === 'submitted'
      const row = success && ('publicRow' in decision || 'videoId' in decision)
      const ack = result.acknowledgement
      const match =
        bound &&
        ack &&
        result.documentId === this.documentId &&
        (await publicationDigest(this.task, ack)) === this.submission.publication
      if (
        this.submission !== this.task.pendingSubmission ||
        this.upload !== this.task.pendingUpload ||
        this.round !== this.task.round
      ) {
        this.reset()
        return
      }
      const bad = decision?.kind === 'failed'
      const acknowledged: Truth = bad
        ? 'rejected'
        : ack && !match
          ? 'conflict'
          : (match && result.ok && !result.code && !result.issues?.length) || (success && !row)
            ? 'confirmed'
            : 'unknown'
      const record =
        match && ack && source?.ok
          ? compareRecord(ack, source.publicationRows, source.resultScope)
          : 'unknown'
      const visible: Truth = row
        ? 'confirmed'
        : bad
          ? 'rejected'
          : record === 'confirmed' || this.previous?.kind === 'public'
            ? 'pending'
            : record
      this.report = submissionEvidence(
        !!this.task.lastOperation?.dispatched?.length || success || !!match,
        bound || 'studio' in this.submission,
        acknowledged,
        visible,
        !!source,
      )
    }
    return decision
  }

  private async decide(result?: Observation, source?: Observation): Promise<Decision | undefined> {
    const previous = this.previous
    this.reset()
    if (!result || !result.documentId) return
    const { task, expected, resume, upload, submission } = this
    if (
      upload !== task.pendingUpload ||
      submission !== task.pendingSubmission ||
      this.round !== task.round
    )
      return
    if (source && source.documentId === result.documentId) return
    if (result.rebound !== undefined && (result.rebound !== true || !upload)) return
    if (result.pinObject && !upload) return
    if (
      result.rowScope !== undefined &&
      (!this.checkSubmission || upload || result.acknowledgement || source)
    )
      return
    const changed = result.documentId !== this.documentId
    const studioEvidence = result.studioPublic || result.studioFailed || result.studioRefresh
    if (
      (result.acknowledgement || result.publicRows || (source && !upload)) &&
      (!this.checkSubmission || upload)
    )
      return
    if (
      result.resourceRows ||
      result.publicationRows ||
      (source?.resourceRows && !upload) ||
      (source?.publicationRows && upload)
    )
      return
    if (this.separate && !source && !upload) return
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
      const facts = result.uploadFacts
      const observed = localVeto(result)
      const veto = upload.localVeto ?? (upload.localAttachment ? observed : undefined)
      if (veto) {
        this.issue = veto === 'rejected' ? 'resource_rejected' : 'resource_conflict'
        this.report = {
          ...uploadEvidence(facts, undefined, 'unknown', result.issues),
          processed: veto,
          readyToSubmit: veto,
        }
        return
      }
      if (upload.resourceConflict || observed === 'conflict') {
        this.issue = 'resource_conflict'
        this.report = uploadEvidence(facts, undefined, 'conflict', result.issues)
        return
      }
      if (upload.resourceRejected) {
        // A bound rejection and a later positive observation are contrary
        // evidence. Do not silently turn either one into permission to retry.
        this.issue = 'resource_rejected'
        this.report = uploadEvidence(facts, undefined, 'rejected', result.issues)
        return
      }
      if (!this.separate && !source && (upload.independentRequired || upload.localAttachment)) {
        this.issue = upload.resourceDigest ? 'resource_row_missing' : 'resource_missing'
        return
      }
      if (this.separate || source) {
        // The independent route is a distinct contract. It cannot fall
        // through to the less specific one-page verifier on a missed read.
        const item = facts?.resource
        this.issue = 'resource_missing'
        if (
          !resume ||
          changed ||
          upload.count !== 1 ||
          upload.round !== task.round ||
          !Number.isSafeInteger(upload.round) ||
          !upload.streamDigest ||
          !/^[a-f0-9]{64}$/.test(upload.streamDigest) ||
          upload.pinDraft ||
          upload.pinAssetDigest ||
          !item ||
          !upload.resourceDigest ||
          result.pinObject ||
          result.pinDraft ||
          result.urls ||
          result.sameDraft ||
          !result.ok ||
          result.code ||
          (result.verified && result.verified !== 'uploaded' && result.verified !== 'attached') ||
          (upload.localAttachment && result.verified !== 'attached' && result.verified !== 'uploaded') ||
          (upload.completionRequired && result.verified !== 'uploaded' && !facts.requestedReceipt)
        )
          return
        const key = await resourceDigest(task, item)
        if (key !== upload.resourceDigest || upload !== task.pendingUpload || task.pendingSubmission) {
          this.issue = 'resource_conflict'
          return
        }
        this.issue = 'resource_row_missing'
        if (
          !source?.documentId ||
          !source.ok ||
          source.code ||
          source.verified ||
          source.issues?.length ||
          source.acknowledgement ||
          source.publicRows ||
          source.studioPublic ||
          source.studioFailed ||
          source.studioRefresh ||
          source.rebound ||
          source.urls ||
          source.sameDraft ||
          source.pinObject ||
          source.uploadFacts ||
          !source.resultScope
        )
          return
        const record = compareRecord(item, source.resourceRows, source.resultScope)
        // Only the named independent path can supply an otherwise missing
        // receipt. Every other warning remains a veto, including a live meter.
        const blocks = result.issues?.filter((issue) => issue !== 'upload_unconfirmed')
        const review = uploadEvidence(facts, undefined, record, blocks)
        const stable =
          review.processed === 'confirmed' &&
          consecutive(
            'resource',
            JSON.stringify([
              key,
              source.documentId,
              facts.binding,
              facts.representation,
              facts.submitEnabled,
              facts.requestedReceipt,
            ]),
          )
        this.report = stable
          ? review
          : uploadEvidence(facts, undefined, record === 'confirmed' ? 'pending' : record, blocks)
        if (!stable) {
          if (record === 'conflict') this.issue = 'resource_conflict'
          else if (record === 'rejected') this.issue = 'resource_rejected'
          else if (record !== 'unknown') this.issue = 'resource_pending'
          return
        }
        this.issue = undefined
        return { kind: 'uploaded' }
      }
      if (facts?.reportedReady === 'rejected' && result.code !== 'upload_failed') return
      if (result.rebound) {
        if (
          resume &&
          !changed &&
          upload.count === 1 &&
          result.ok &&
          !result.code &&
          !result.issues?.length &&
          !result.pinObject &&
          !result.pinDraft &&
          !upload.pinDraft &&
          !upload.pinAssetDigest &&
          result.verified === 'uploaded' &&
          consecutive('uploaded', 'replacement')
        )
          return { kind: 'uploaded' }
        return
      }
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
          (source?.resultScope !== undefined && source.resultScope !== item.scope) ||
          (source?.publicationRows !== undefined &&
            compareRecord(item, source.publicationRows, source.resultScope) !== 'confirmed') ||
          !list.ok ||
          list.code ||
          list.verified ||
          list.issues?.length ||
          list.urls ||
          list.sameDraft ||
          list.studioFailed ||
          list.studioRefresh ||
          list.studioPublic ||
          list.rebound !== undefined ||
          list.rowScope !== undefined ||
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
        (result.issues?.length &&
          !(
            result.studioRefresh &&
            result.issues.length === 1 &&
            result.issues[0] === 'public_row_missing'
          )) ||
        task.origin !== studioOrigin
      )
        return
      const published = result.studioPublic ?? []
      const failed = result.studioFailed ?? []
      const refresh = result.studioRefresh
      for (const id of new Set([...published, ...failed, ...(refresh ? [refresh] : [])])) {
        if (!videoIdPattern.test(id) || (await taskDigest(task, id)) !== submission.studio) continue
        if (
          published.filter((entry) => entry === id).length +
            failed.filter((entry) => entry === id).length +
            Number(refresh === id) !==
          1
        )
          return
        // The platform-specific list must prove the same account and
        // workspace as a cross-panel check, even after a document reload.
        if (
          submission.publication &&
          (!result.rowScope ||
            (await publicationDigest(task, { scope: result.rowScope, kind: 'video', id })) !==
              submission.publication)
        )
          return
        if (submission !== task.pendingSubmission || task.pendingUpload) return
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
