# Connection and task details

## Connection and return

- `access_denied` means the environment restricted access to Tabnip. A sandbox can also hide a live connection, especially with older CLIs reporting `offline` or `unpaired`. With permission, recheck only `tabnip doctor` outside the sandbox on the same Mac, keeping the same user and profile (`tabnip --profile ID doctor` if selected). If permission is denied or the check is unavailable, report the connection as unknown. Leave pairing and tasks intact.
- On `connected`, keep using that environment within the permissions granted for each command. For an existing task, check `tabnip status TASK` before resuming. Never replay a command that may have reached Chrome.
- Only after confirming the profile is offline, ask the user to click **Connect** in Chrome, then check **Connection** in the Mac app. A new profile requires the user to click **Confirm pairing** in Chrome within two minutes. Stop viewing the screen while they confirm. Reconnect if it expires.
- If moving the extension changed its ID, have the user finish all tasks, disconnect all profiles and review both IDs under **Connection → Chrome Extension → Change Extension**.
- `prepared: false` is normal at idle. A new start or approval checks for a lost standby page and can prepare a minimized replacement without touching the old window or tabs. If the window is still unavailable, check `tabnip status`. Leave active, stopped and personal tabs alone. For a lost standby page with no tasks, the dashboard can offer **Prepare window now → Prepare new window**. Never stop another task to enable recovery.
- For a stalled return, check `status TASK`, use one `wait TASK` if needed or have the user click **Connection → Confirm Return**. Resume only on `running`.

## Progress card

- Missing card? Check support for inline MCP Apps. An ended list collapses automatically. Use its arrow to review previous tasks. Keep the original task. Give text updates and check tool availability in the current chat. A shell cannot post to a conversation on its own. Never switch profiles or start another task to get a card.
- In Codex, compare `codex mcp get tabnip_card` in the affected project and outside any project. If the service only exists in a project, an authorized setup can add it to the user's `config.toml` under `CODEX_HOME` (default `~/.codex`). Preserve local overrides. Check the current chat for `tabnip_card_show` separately.
- Verify the client supports MCP Apps. The local stdio command is `node` (22.14+), with the argument `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`. Adjust the app path if needed. If `tabnip_card_show` is missing or takes no arguments, reload `tabnip_card` in the client. Change settings only with permission. The service reads from `"$HOME/Library/Application Support/Tabnip/tabnip"` even without a shell shortcut.
- Separate cards? Check whether the latest `tabnip_card_show` schema supports `group`, and whether the CLI returned the same `progressCard.arguments.group` in this chat. Codex supplies `CODEX_THREAD_ID` when available. Other clients can pass a unique random `TABNIP_CARD_CHAT` (32 lowercase hexadecimal characters) to the CLI for each chat. Never set a shared value at user or project level. Without a valid chat ID, keep one card per task.
- On reconnect, check `tabnip status TASK` with the same profile. If the card session expired and the user asked to restore it, call `tabnip_card_show` once with the complete original `progressCard.arguments` of an active task in the same group and chat. For an ungrouped task use its original `task` and `profile`. Never create a replacement or assume an ended task from a network error.
- **Take over** appears only for an eligible handoff with an active waiter. Keep one waiter per task. If the user already has control, leave the page alone and wait for **Return** in Chrome. Verify `running` before resuming.

## Reading and acting

| Result | Next step |
| --- | --- |
| `preview_in_use`, `handoff_in_use` or `foreground_busy` in `issues` | Another tab is being viewed, a person has control, or selection is busy. Keep the current task, wait for that window to be free and read again. Never replay ambiguous input. |
| `busy` with `shared_session` | One X or Twitter interaction at a time per Chrome profile. Wait for the other work to finish and verify the account before editing. |
| `hidden_page` | No readable content yet. When safe, Tabnip has already tried briefly selecting a persistently empty tab. Use **Preview** and read again when nobody is viewing or controlling another task. |
| `empty_page` | The current view has no readable content. Try `find` or `read` beyond the viewport. |
| `unreadable_dialog` | The active dialog has no readable text or usable controls. If it is still loading, retry only the read. Avoid clicking the opener again. |
| `restricted_frame` | Only restricted embedded content is available. Cross-origin and sandboxed frames require takeover. |
| `hidden_content` | Check the active view before reading again. A legacy overlay with a focused, reachable editor and separate backdrop can be detected even with a stale visibility flag. Never click a background control to dismiss it. |
| `blocked` | Check for an overlay or disabled control. For expressions, find the editor with `refs TASK textbox` and use `fill` on the editor reference. |
| `terminal_unavailable` | A terminal may still be drawing or expose no readable buffer. Read only after a natural update or use takeover. Never press Enter to force a repaint. |
| `version` on a requested CDP click | Check that the CLI, native host and Chrome extension come from the same build. |
| `stale` | Check the current result. A batch can detect old evidence before clicking. |
| `timeout` or `unknown` | Check `status TASK` and inspect the page only if running. An unknown result alone does not mean the connection dropped. Never replay a possible submission. |

Some failed reads and fills return `issues`. For instance, `editor_exposed` with `editor_parent_hidden` indicates that a rendered editor is inside a region marked hidden. Check the current view. Respect `covered`, `focus_moved`, `protected_region` and `input_cancelled`. Never use these diagnostics as control references or as a reason to resend an action.

Use `hover` to reveal a menu on a button or same-origin link, `click` to activate a control, `fill` for text (JSON `\n` for line breaks), and `select` for an exact option, `checked` or `unchecked`. Radios accept only `checked`. Pass values to standalone `fill TASK REF ID` or `select TASK REF ID` via stdin. Older extensions support only local filtering of the returned page. Follow `next` for more refs.

Icon labels can come from SVG titles or a recognized `+` shape. Get fresh refs and confirm the target first. Tabnip uses Chrome’s `debugger` permission for hover and some clicks on menu and tree items, menu triggers and SVG buttons without visible text. It releases the connection after each gesture. If Chrome cancels or blocks it, check task status and the page. Respect cancellation. Never open a debugging port.

`scroll TASK VIEW ID down` or `up` moves a page, region or same-origin frame. For `top`, `bottom`, `none`, `ambiguous`, `unavailable` or `scroll_unchanged`, inspect again. A boundary needs no handoff.

If a protected page ignores your mouse, choose **Take over** in the task bar or Chrome popup. Wait for human control before entering data. Choose **Return** when finished.

## When a button does not respond

For a sidebar item with a label and a decorative icon, start with ordinary `click` and an `expect` for a new heading or control. For incomplete CDP input, `pointerPhase` on the reply or failed step identifies the last event attempted (`move`, `press` or `release`). A move may reveal a menu even without a press. Inspect the result before doing anything else.

1. Inspect `inputMode` on the reply or click step. `dom` means the page click method, `cdp` means browser mouse input. `fallback: true` marks an automatic switch. These fields alone cannot confirm that the site applied the action.
2. Check the result with `expect` or a fresh read. A timeout can mean a delayed response or an incorrect condition. Do not resend a possibly completed action. Never repeat a batch containing earlier writes.
3. If a harmless control such as **Details** definitely stayed closed, check that the task is still running and get fresh refs. After a timed-out page click, a new ordinary click on the same control can use CDP automatically. To choose CDP yourself for one new action, use `tabnip click TASK REF ID --cdp` or `[["click","Details","cdp"],["expect","Item details"]]`. Keep the original task and use actual page labels. The option cannot override permissions, blocked sites or human control.

## Verifying changes

- For account checks, `identity_loading` means no identity has settled yet. `identity_mismatch` means the active account differs. `identity_conflict` means incompatible account markers are visible. For `identity_scope_changed`, inspect the intended draft or form again. Recheck the original task without repeating the switch.

- `value_unstable` means a field changed again or did not settle. Use fresh refs and read `field` before editing further. A pending operation survives a failed observation.
- `publication_receipt_missing` means the original binding or confirmation is unavailable. `public_row_missing` means the authorized list lacks a unique matching public row. `source_changed` means the second task cannot safely be used. Check the [original record](publishing.md#check-the-outcome). Keep an uncertain result separate from a failed result.
- `attachments TASK` reports visible draft evidence. For `--match`, `busy` means the last reliable reading showed processing or a progress indicator that might belong to the media. `editor_busy` and `attachment_busy` locate the activity. `transfer_active` requires an explicit progress message. `progress_unbound` means the indicator has no clear owner. `preview_loading` concerns the preview itself. With `pixels: "different"`, an earlier match carrying the same asset ID still cannot confirm upload or publication. With `ambiguous`, verify the intended editor and attachment group. A background with `unavailable` lacks safely readable pixels. Never reselect the file to resolve these states. If a task has ended, inspect the saved draft in a new authorized read-only task.

- A confirmed `effect` describes a specific change such as navigation or opening a menu. To require a specific target, use one `expect` immediately after the action. For hover, use only new text or a new control. The saved timeout defaults to 10 seconds. Override with 1–1,000 seconds. An enabled control must match the full label and optional role uniquely.
- During `verify`, `status TASK` includes `expectUntil` in Unix milliseconds. Check the page without acting. `cancel TASK` stops the check and remaining steps and keeps the task open.
- Failure reports one-based `at`, completed count `done` and dispatched step numbers. On timeout check `unmatched`, `seconds` and the fresh snapshot or `readError`. Use `tabnip expect TASK --resume [SECONDS]` to continue an available check after timeout or cancellation. It never resends the action. After a worker restart, `status TASK` can show `lastOperation` and any pending upload or submission. Dispatched step numbers record delivery only. Check the [Studio video ID](publishing.md#check-the-outcome) after return. A pending [upload check](publishing.md#uploading-files) needs the original selection evidence or a matching saved Pinterest draft with a verifiable upload receipt. If a condition is lost, inspect the page and keep uncertain submissions protected.
- A recognized submission with a lost reply can still have a check in the original document. A saved result and its protection change together. If persistence fails, return control and resume verification. A Studio success date can allow one safe list refresh, never another publish click. `sameDraft: true` confirms the editor receipt only. For an image, `attached` means a matching preview is present. Check completion and publication separately.
- `finish TASK` checks the live task binding even during loading. Only a confirmed close returns `kept: false` with success. A repeated finish can reuse an exact receipt from this session. If upload or submission proof is missing, preserve the page. Never disconnect to force cleanup.

## Parallel tasks

`status` lists tasks, rounds and reasons. The top-level state prioritizes tasks needing attention. Groups share a window and sign-in. Avoid conflicting changes. When `pauseOnTabSwitch` is false, changing tabs keeps tasks running. Use `status TASK` to check ownership.

- `--name` labels the group. Fallbacks are `--agent`, then hostname. Names allow 1–32 UTF-16 units with letters or numbers at both ends. Spaces, periods, underscores and hyphens are allowed inside. Exclude secrets.
- `doctor` shows `automaticScope`, `taskCount`, `maxTasks` and `maxClients`. Zero means unlimited for both caps. Paused tasks count. A pending wait occupies one CLI slot. Control commands have reserved capacity. `expiresAt` is Unix milliseconds or null. Waiting never extends it.
- To signal a change between actions use `activity TASK find`, `think` or `idle`. These only change the display. See the [main workflow](SKILL.md) for handoff.
