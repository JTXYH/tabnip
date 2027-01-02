import type { PageIssue, AttachmentCheck, AttachmentReceipt } from './protocol.js'
import type { PublicationItem } from './page.js'

// Facts from an isolated reader. Object keys are compared in the worker and
// must never be returned in an evidence report, sent to the other tab or
// accepted from command arguments.
export type Truth = 'confirmed' | 'unknown' | 'pending' | 'conflict' | 'rejected'
type Owner = 'same' | 'workspace' | 'anonymous' | 'changed'
type Progress = 'unknown' | 'clear' | 'unbound' | 'active' | 'independent'
type Representation = 'unknown' | 'candidate' | 'exact_pixels' | 'different' | 'same_object' | 'derived'
export type Resource = PublicationItem & { draft?: string }
export type ResourceRow = Resource & { state: Truth }
export interface UploadFacts {
  localSource: Truth
  owner: Owner
  attachment: Truth
  representation: Representation
  progress: Progress
  reportedReady: Truth
  // Set only for a unique new object bound to this selection. A visible
  // object, name, preview or saved-draft notice alone cannot supply this.
  resource?: Resource
  binding?: 'assigned' | 'exact_pixels' | 'derived' | 'named_media' | 'editor_video'
  requestedReceipt?: true
  submitEnabled?: true
  persisted?: true
}

export interface UploadEvidence {
  operation: 'upload'
  localSource: Truth
  owner: Owner
  attachment: Truth
  representation: Representation
  object: Truth
  progress: Progress
  // No network collection. A site receipt is separate from transport.
  transport: 'unknown'
  reportedReady: Truth
  processed: Truth
  draft: Truth
  independent: Truth
  readyToSubmit: Truth
}
export interface SubmissionEvidence {
  operation: 'submission'
  attempted: Truth
  object: Truth
  acknowledgement: Truth
  publicRecord: Truth
  independent: Truth
}
// An observation can describe a hold. Its absence never grants a write.
export type OperationEvidence = (UploadEvidence | SubmissionEvidence) & {
  writeBlock?: 'upload' | 'submission'
}

// A row in an independently authorised document is joined by typed identity.
// A missing row is inconclusive. Do not drop a contrary duplicate while
// filtering the list down to positive rows.
export function compareRecord(key: Resource, rows?: ResourceRow[], scope?: string): Truth {
  if (!key?.id || !key.kind || !key.scope || !Array.isArray(rows)) return 'unknown'
  if (scope !== undefined && scope !== key.scope) return 'conflict'
  const matches = rows.filter((row) => row?.id === key.id && row.kind === key.kind)
  if (!matches.length) return 'unknown'
  const match = matches[0]!
  if (matches.length !== 1 || match.scope !== key.scope || match.draft !== key.draft) return 'conflict'
  return ['confirmed', 'conflict', 'pending', 'rejected'].includes(match.state) ? match.state : 'unknown'
}

export function attachmentFacts(
  check: AttachmentCheck | undefined,
  receipt: AttachmentReceipt,
): UploadFacts {
  const selected = check?.selection
  const changed = selected === 'changed' || check?.owner === 'changed' || check?.draft === 'changed'
  const mismatch =
    changed || !!check?.conflict || check?.video === 'conflict' || check?.resource === 'conflict'
  // A previous match identifies a candidate. Only a comparison on this read
  // can attest to the pixels of the currently visible representation.
  const exact = receipt.pixels === 'match'
  const active = !!check?.activity || check?.video === 'processing'
  const blocked = !!check?.blocked || receipt.status === 'busy'
  return {
    localSource: selected === 'changed' ? 'conflict' : selected ? 'confirmed' : 'unknown',
    owner: check?.owner === 'same' ? 'same' : check?.owner === 'changed' ? 'changed' : 'anonymous',
    attachment: mismatch ? 'conflict' : 'unknown',
    representation: exact
      ? 'exact_pixels'
      : receipt.asset === 'same_id'
        ? 'same_object'
        : receipt.pixels === 'different'
          ? 'different'
          : receipt.status === 'preview' ||
              check?.previews ||
              check?.namedControls ||
              check?.resource === 'observed' ||
              check?.resource === 'matched'
            ? 'candidate'
            : 'unknown',
    progress: active
      ? 'active'
      : blocked
        ? 'unbound'
        : check?.independent
          ? 'independent'
          : // The reader can stop at an ambiguous dialog, editor, picker or
            // preview before it inspects progress. Missing blockers are not
            // evidence of clear progress in an unresolved attachment scope.
            check && !check.conflict && check.scope !== 'ambiguous' && receipt.status !== 'ambiguous'
            ? 'clear'
            : 'unknown',
    reportedReady:
      check?.video === 'conflict'
        ? 'conflict'
        : check?.video === 'failed'
          ? 'rejected'
          : check?.video === 'ready'
            ? 'confirmed'
            : active
              ? 'pending'
              : 'unknown',
  }
}

// One observation, no accumulation of weak signals. A confirmation from
// another document needs a stable, uninterrupted pair before it can affect
// policy. Keep positive and negative facts visible at their actual stages.
export function uploadEvidence(
  facts?: UploadFacts,
  result?: 'selected' | 'attached' | 'uploaded' | 'upload_failed',
  independent: Truth = 'unknown',
  issues: PageIssue[] = [],
): UploadEvidence {
  const progress =
    facts?.progress ??
    (issues.includes('progress_unbound')
      ? 'unbound'
      : issues.includes('upload_busy') || issues.includes('video_processing')
        ? 'active'
        : 'unknown')
  const localSource = facts?.localSource ?? (result === 'selected' ? 'confirmed' : 'unknown')
  const owner = facts?.owner ?? 'anonymous'
  const representation = facts?.representation ?? 'unknown'
  const reportedReady = facts?.reportedReady ?? 'unknown'
  const mismatch =
    owner === 'changed' ||
    localSource === 'conflict' ||
    facts?.attachment === 'conflict' ||
    independent === 'conflict' ||
    reportedReady === 'conflict' ||
    issues.some((issue) =>
      ['upload_file_changed', 'video_mismatch', 'attachment_mismatch'].includes(issue),
    )
  const rejected =
    result === 'upload_failed' || reportedReady === 'rejected' || independent === 'rejected'
  const pending = progress === 'active' || reportedReady === 'pending' || independent === 'pending'
  const veto = mismatch ? 'conflict' : rejected ? 'rejected' : pending ? 'pending' : undefined
  const attachment = mismatch
    ? 'conflict'
    : result === 'attached' || result === 'uploaded'
      ? 'confirmed'
      : (facts?.attachment ?? 'unknown')
  const binding = facts?.binding
  const causal =
    !!facts?.resource &&
    ((binding === 'assigned' && representation === 'unknown') ||
      (binding === 'exact_pixels' && representation === 'exact_pixels') ||
      (binding === 'derived' && representation === 'derived') ||
      (binding === 'named_media' && representation === 'candidate') ||
      (binding === 'editor_video' &&
        facts.resource.kind === 'video' &&
        (representation === 'unknown' || representation === 'candidate')))
  const object = mismatch ? 'conflict' : causal ? 'confirmed' : 'unknown'
  // A legacy attachment/upload receipt proves its own, narrower fact.
  // Independent business processing is deliberately a different claim.
  const processed: Truth =
    veto ??
    (causal &&
    localSource === 'confirmed' &&
    attachment === 'confirmed' &&
    (owner === 'same' || owner === 'workspace') &&
    independent === 'confirmed' &&
    reportedReady === 'confirmed' &&
    (progress === 'clear' || progress === 'independent') &&
    !issues.length
      ? 'confirmed'
      : 'unknown')
  return {
    operation: 'upload',
    localSource,
    owner,
    attachment,
    representation,
    object,
    progress,
    transport: 'unknown',
    reportedReady,
    processed,
    draft: mismatch
      ? 'conflict'
      : facts?.persisted && processed === 'confirmed'
        ? 'confirmed'
        : 'unknown',
    independent,
    readyToSubmit: processed === 'confirmed' && !facts?.submitEnabled ? 'unknown' : processed,
  }
}

export function submissionEvidence(
  attempted: boolean,
  bound: boolean,
  ack: Truth,
  record: Truth,
  separate: boolean,
): SubmissionEvidence {
  return {
    operation: 'submission',
    attempted: attempted ? 'confirmed' : 'unknown',
    object: ack === 'conflict' ? 'conflict' : bound ? 'confirmed' : 'unknown',
    acknowledgement: ack,
    publicRecord: record,
    independent: separate ? record : 'unknown',
  }
}
