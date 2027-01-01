# Publishing with Tabnip

Follow the [main workflow](SKILL.md). Verify the intended account, content and visibility before submitting. An account picker alone cannot prove a switch. Wait for a unique active-account marker. Carry out requested actions in the authorized task. Never repeat a submission to obtain evidence.

## Uploading files

Get a fresh `file` ref with `tabnip refs TASK file`. It can be hidden behind an upload button. Choose a fresh ID and quote each user-provided path. Multiple files can share one command if the input supports them.

```sh
tabnip upload TASK REF video1 --expect "Upload complete" "./Demo clip.mp4"
tabnip snapshot TASK text
```

Use the site's exact new completion notice with `--expect`. `uploaded` requires new completion evidence tied to that selection. A consumed picker needs independent file evidence. Without a known notice, omit the flag. `selected` then confirms only the local file list. Selection can start an upload immediately. On `upload_failed` check the file and the control.

If the input is cleared or removed after the selection events, the CLI observes the original page automatically. An explicit upload check cannot be satisfied by a local attachment alone, even after reconnecting. Without an explicit condition, the initial check uses up to three seconds of the configured wait. A file row needs a fresh stable identity, matching filename and byte size, and a scoped completion signal. A ready player needs a matching file, usable media and matching controls. A progress bar, an existing draft or a preview alone is insufficient.

For an existing draft use `tabnip attachments TASK`. For one image use `tabnip attachments TASK --match "IMAGE"` with a local PNG, JPEG, WebP or AVIF. The extension compares decoded pixels twice without selecting a file in the page. Only `pixels: "match"` confirms the preview matches the original. If pixels differ, `asset: "same_id"` means this task previously matched that local image exactly in the same account, document URL and draft with a unique asset ID. The changed preview still returns `ok: false`. Do not assume it was converted or uploaded. An inaccessible preview, ambiguous group or video cannot supply an image match. This check never clears a pending upload. If the original task ended, open the saved draft in a new authorized read-only task and check the account and draft first. A missing attachment remains unresolved.

Use the same editor and attachment group throughout verification. CSS backgrounds can supply pixels through an embedded raster, a same-origin object URL or an image already decoded for that exact preview. Tabnip does not download an external URL for comparison. Numbered layer thumbnails can repeat the original image. Two independent main previews remain ambiguous even when their pixels match.

Independent text counters, search results and category selectors can coexist with an attachment. A control linked to the media cannot be treated as independent. A transfer in progress, an unidentified progress bar, contradictory evidence or a changed asset keeps the operation unresolved. A completion from another attachment group cannot confirm the original file. Check `attachment.status` and `issues` before proceeding.

If the receipt is late or missing, **never select the file again**. Check `tabnip status TASK`. After a disconnect, wait for control to return and the original task to reach `running`. For `upload: "unknown"`, run `tabnip expect TASK --resume [SECONDS]` even if the upload omitted `--expect`. An initial `upload_picker_cleared` or `upload_picker_removed` issue means the picker was cleared or removed after selection. The upload may already have started. The read-only check looks for new evidence in the original document. A saved Pinterest draft can also qualify after a reload.

- YouTube Studio can return `uploaded` for a completion notice and exactly one new video link. If the notice has disappeared, two consecutive observations must agree on the original filename, a unique new video ID, a new private save and completed checks with no issues. Wait while upload, processing or checks are in progress. A progress bar at 100% or a private link alone is insufficient.
- X can return `attached` for a new **Remove media** control and a valid video preview. If a status names the video, require the exact selected name and a ready status such as `已備妥`. A missing or changed name after upload progress leaves the task protected. For a single image on X or another supported editor, look for the new preview, **Edit** and **Remove**. The controls may include a filename, as in **Edit sample.png**. It must match the selected filename exactly in the same attachment group. Tabnip also compares the decoded dimensions and pixels with the original selection. Controls alone, an unreadable preview or a resized copy cannot establish identity. `attached` leaves upload completion unverified.
- If another editor retains the original files, a fresh completion notice in that editor can verify an upload. A replaced file, an account change, conflicting notices or a progress indicator leave the result unresolved.
- Pinterest single-image drafts require both image identity and an independent upload completion notice. Before a new asset ID is bound, a previously empty, single-image editor can also establish identity by matching all decoded pixels in the original document. After reload, recovery requires the same URL, draft ID and visible account marker, a previously empty single-image picker and an unambiguous result. If Tabnip has already identified the new image in the original document, a different asset cannot settle that selection. An explicit failure returns `upload_failed`.

These results clear only the corresponding upload protection. Verify publication separately. A file matching the name, size and modification time of the selection just recovered in this draft triggers `duplicate_file`. If the file, document or draft no longer matches, or evidence is insufficient, keep the tab and leave the upload unresolved.

## Check the outcome

A standalone publish click or a final batch click can observe delayed evidence automatically. If a confirmation stays open over a content list, keep the original task and its dialog intact. Open the list in a separate authorized read-only task on the same Chrome profile and origin. Follow the usual progress-card rules. Verify the same account or workspace. Use `tabnip expect TASK --resume --from READ_TASK [SECONDS]` with the original task first.

This checks the original document’s fresh confirmation and one matching, visible public record twice. It cannot close a dialog, refresh either tab, replay a click or accept an item ID supplied by the caller. `publicRow: true` with `outcome: "submitted"` requires the original binding. A different port, conflicting rows, a changed account or an older task without that binding cannot pass. Close the read-only task when finished. Independently check the author and published content.

Ordinary `finish` protects unresolved work. Only on explicit user instruction to close despite uncertainty, run `tabnip finish TASK --close-unconfirmed` for your own running task and retain the unresolved category in your report. A close receipt confirms only tab removal. Unsaved changes may be lost and recovery on that task ends.

On an X profile, the ordinary same-origin **Post** link in the sidebar (`role=link`) opens the editor. If the wait times out or the editor is empty, inspect with `tabnip read TASK`, continue within the same origin or use `tabnip finish TASK` to close the task's own tab when safe. An empty editor after a final submission cannot clear `submission: "unknown"`.

In the X account menu, run `tabnip refs TASK @` and choose the exact handle. After a recognized account choice, use `tabnip expect TASK --resume` for a standalone click or a one-step batch. Wait for two readings of the active account on the same final document. A temporary old identity does not justify another click. In a batch, put `["expect",{"account":"@studio"}]` directly after the click. Check that one visible active-account marker matches outside the chooser. If the site has no supported marker, check its account UI separately before writing.

For an autosave, give each field to compare, including the one edited immediately before the check. For an explicit save, put the check directly after clicking Save. A new visible status, alert, live region or output must match exactly. All requested controls must still agree in the same editor.

```sh
tabnip batch TASK draft1 <<'JSON'
[["fill","Title","Paper boat"],["fill","Description","A fold"],["expect",{"saved":"Changes saved","fields":[{"control":"Title","value":"Paper boat"},{"control":"Description","value":"A fold"}]}]]
JSON
```

`committed` confirms that the control retained an edit. `saved` requires the fresh page confirmation and exact readback. Reopen the saved item to check persistence when possible. For an explicitly authorized publication outside YouTube Studio, require a **new** confirmation containing exactly one new supported work link.

```sh
tabnip batch TASK post1 <<'JSON'
[["click","Publish"],["expect",{"submitted":"Post published"},10]]
JSON
```

**YouTube Studio** binds the publish control to the current draft video ID. Check all fields, tags, the related video and the intended audience first. A missing, ambiguous or changed ID stops the click. A standalone publish click supports `tabnip expect TASK --resume` even without a preset notice. In a batch use the submission check above. Both checks require two consecutive observations of the same video marked public in the content list. Compare the returned `videoId` and `visibility`. A link, a selected audience, a toast or another public video cannot confirm publication. A dated success dialog may cover a cached draft. When safe, the check can request the original content list once with GET. It never clicks through a dialog or submits the form again. A different URL, another dialog, an active editor or upload progress prevents this refresh. After reconnection, check the same row in the original task. A draft with an explicit publishing failure on that row returns `submission_failed`.

**Other editors** can also resume a recognized submission in the original document. A configured confirmation must match exactly. Without one, only an explicit recognized success message qualifies. X and Pinterest require a new, unique supported permalink in that message. On a numeric or UUID editor path ending in `/edit`, two matching observations of the editor’s new confirmation and a unique new `rel="bookmark"` link to the exact same item can return `sameDraft: true`. The private path is omitted. An explicit new rejection repeated in the original editor without conflicting success evidence returns `submission_failed`. Check the reason before making corrections. Where local hashing is available, the task can also recognize a previously submitted item by a stable edit path or explicit draft ID after reload. The ID alone cannot prove submission.

Use a submission check for a POST form of uncertain purpose. An unrelated account or save check can be blocked before the click. Without a stable draft ID or edit path, the original document can still reject another click on the same confirmed submitter. This protection depends on the editor remaining identifiable. Never rely on a reload to make a second click safe.

`submitted` confirms the page receipt. Independently verify the work, author and audience. If a site supplies only a button change, generic text or a clipboard notice, the result stays unknown. On `submission: "unknown"`, keep the tab, read the evidence and use `expect TASK --resume` on the original task. Do not change IDs to retry. Use `stop TASK` if access should end while keeping the page.

## Tags and receipts

- In a chip editor use `["fill","Tags","paper,art,","comma"]` or `"enter"`. For a standalone edit pass stdin to `tabnip fill TASK REF ID comma`. A trailing comma chooses comma automatically, otherwise Enter. Check `committed` against every distinct requested chip, including existing ones. Stop before publication on partial failure. Inspect `unconfirmed` values. Only `uncommitted` values are known untouched. Retry missing chips only. A batch reports the last tag edit. Recheck after saving.
- `tabnip links TASK` returns supported X, YouTube and Pinterest links. Match `currentUrl`, author, content and visibility. The `urls` list may include recommendations. Start a separate read-only task for a YouTube public link, normalized to www for bare video permalinks. On `no_public_link`, never infer a URL from a draft ID or clipboard notice.
- `tabnip media TASK` reports visible players, playback position and duration in seconds, pause and end state, and video dimensions. For `no_media` or `media_unavailable`, check the item and wait for metadata. On `page_unavailable`, check loading and access.

## Pinterest checks

Before publication, expand **More options** in the authorized editor if needed. Run `tabnip pin TASK`. A creation form has no public URL. Compare `title`, `description` and `altText` exactly, including line breaks. Compare `destination.value` with the requested link. Older receipts with only `present` cannot verify an exact address. On an existing work also verify `currentUrl`. Check `pin.view` (`create`, `detail` or `edit`). Inspect each field. `empty` identifies a blank control, `unavailable` gives a reason, and `renderedLater` lists delayed fields. Missing required fields return `ok: false` with the partial receipt. Only retry a read on `loading`. On `collapsed` expand the intended section first. Never substitute empty strings for unreadable fields. A draft notice alone proves nothing about publication.

Inspect `pin.asset` on a creation form. The image can appear after the document finishes loading. A decoded preview reports its intrinsic `width` and `height`. A canonical Pinterest image exposes the asset `id`. A design overlay can return a partial receipt with a preview and unavailable form fields. Layer thumbnails, a saved draft or “Changes saved” cannot confirm an upload. Inspect `issues` in `pin TASK --timing` or a timed-out `expect TASK --resume` for an unreadable preview, conflicting media or matching pixels without confirmation. A `pin` read keeps the task protected. Use `expect TASK --resume` to resolve a pending upload. Only `uploaded` confirms completion. Treat `preview` and `unknown` as unresolved. Check the error for `failed`. Never upload another copy to test a receipt.

For a slow first read, use `tabnip pin TASK --timing`. Compare the extension's `elapsedMs` and `probeMs` with the browser's `navigation` milestones measured from navigation start. These intervals overlap. Missing milestones may still be pending. Retry only the read on `loading`. A complete detail can appear while the browser is still parsing the page.

`board.source: "save_picker"` identifies the viewer’s selection. `description.source: "page_text"` indicates layout clipping or a separate expansion control. Explicit truncation stays `collapsed`. For saved values reopen **Edit Pin** for the same work, expand **More options** for alt text and compare title, description, board, alt text and destination. Only an observed empty link field confirms a blank destination.

Change disclosure only on request in an interactive editor. Check `aiDisclosure` and `syntheticPerformer` separately. Skip disabled, unavailable or already correct values. Use `tabnip refs TASK aiDisclosure` and match the exact `pinField` and `checked` state. To turn it on, take the unique fresh ref and a new action ID.

```sh
printf '%s' checked | tabnip select TASK REF disclose1
tabnip pin TASK
```

Use `unchecked` to turn it off. A disabled child has no action ref. On `unconfirmed` stop and inspect the form. After an authorized save reopen the same Pin and verify both states.
