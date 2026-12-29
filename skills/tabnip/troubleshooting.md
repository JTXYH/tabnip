# Connection and task details

## Connection and return

- Offline? Ask the user to click **Connect** in Chrome, then check **Connection** in the Mac app. A new profile requires the user to click **Confirm pairing** in Chrome within two minutes. Stop viewing the screen while they confirm. Reconnect if it expires.
- If moving the extension changed its ID, have the user finish all tasks, disconnect all profiles and review both IDs under **Connection → Chrome Extension → Change Extension**.
- On a window error, ask the user to prepare the task window. For a stalled return, check `status TASK`, use one `wait TASK` if needed or have the user click **Connection → Confirm Return**. Resume only on `running`.

## Chat card

- Missing card? Keep the original task. Give text updates and check tool availability in the current chat. A shell cannot post to a conversation on its own. Never switch profiles or start another task to get a card.
- In Codex, compare `codex mcp get tabnip_card` in the affected project and outside any project. If the service only exists in a project, an authorized setup can add it to the user's `config.toml` under `CODEX_HOME` (default `~/.codex`). Preserve local overrides. Check the current chat for `tabnip_card_show` separately.
- Verify the client supports MCP Apps. The local stdio command is `node` (22.14+), with the argument `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`. Adjust the app path if needed. If `tabnip_card_show` is missing or takes no arguments, reload `tabnip_card` in the client. Change settings only with permission. The service reads from `"$HOME/Library/Application Support/Tabnip/tabnip"` even without a shell shortcut.
- Separate cards? Check whether the latest `tabnip_card_show` schema supports `group`, and whether the CLI returned the same `progressCard.arguments.group` in this chat. Codex supplies `CODEX_THREAD_ID` when available. Other clients can pass a unique random `TABNIP_CARD_CHAT` (32 lowercase hexadecimal characters) to the CLI for each chat. Never set a shared value at user or project level. Without a valid chat ID, keep one card per task.
- On reconnect, check `tabnip status TASK` with the same profile. If the card session expired, call `tabnip_card_show` once with the complete original `progressCard.arguments` of an active task in the same group and chat. For an ungrouped task use its original `task` and `profile`. Never create a replacement or assume an ended task from a network error.
- **Take over** appears only for an eligible handoff with an active waiter. Keep one waiter per task. If the user already has control, leave the page alone and wait for **Return** in Chrome. Verify `running` before resuming.

## Reading and acting

| Result | Next step |
| --- | --- |
| `hidden_page` | The document is ready but hidden and empty. Use **Preview** and read again when nobody is viewing or controlling another task. |
| `empty_page` | The current view has no readable content. Try `find` or `read` beyond the viewport. |
| `blocked` | Check for an overlay or disabled control. Get a fresh reference. |
| `stale` | Check the current result. A batch can detect old evidence before clicking. |
| `timeout` or `unknown` | Inspect the current page. Never replay a possible submission. |

Use `click` for links and buttons, `fill` for text (JSON `\n` for line breaks), and `select` for an exact option, `checked` or `unchecked`. Radios accept only `checked`. Pass values to standalone `fill TASK REF ID` or `select TASK REF ID` via stdin. Older extensions support only local filtering of the returned page. Follow `next` for more refs.

`scroll TASK VIEW ID down` or `up` moves a page, region or same-origin frame. Only scrolling uses frame geometry. For `top`, `bottom`, `none`, `ambiguous`, `unavailable` or `scroll_unchanged`, inspect again. A boundary needs no handoff.

## Verifying changes

- Use one `expect` per click or navigation. The saved timeout defaults to 10 seconds. Override with 1–1,000 seconds. An enabled control must uniquely match the full label and optional role in the viewport. A covered center or hidden file input cannot prove readiness.
- During `verify`, `status TASK` includes `expectUntil` in Unix milliseconds. Check the page without acting. `cancel TASK` stops the check and remaining steps and keeps the task open.
- Failure reports one-based `at`, completed count `done` and dispatched step numbers. On timeout check `unmatched`, `seconds` and the fresh snapshot or `readError`. Retry only reads. Use `tabnip expect TASK --resume [SECONDS]` to continue an available check after timeout or cancellation. It never resends the action. After a worker restart, `status TASK` can show `lastOperation` and any pending upload or submission. The private comparison condition is lost. Recheck the page after return.
- `finish TASK` checks the live task binding even during loading. Only a confirmed close returns `kept: false` with success. A repeated finish can reuse an exact receipt from this session. If upload or submission proof is missing, preserve the page. Never disconnect to force cleanup.

## Parallel tasks

`status` lists tasks, rounds and reasons. The top-level state prioritizes tasks needing attention. Groups share a window and sign-in. Avoid conflicting changes. When `pauseOnTabSwitch` is false, changing tabs keeps tasks running. Use `status TASK` to check ownership.

- `--name` labels the group. Fallbacks are `--agent`, then hostname. Names allow 1–32 UTF-16 units with letters or numbers at both ends. Spaces, periods, underscores and hyphens are allowed inside. Exclude secrets.
- `doctor` shows `automaticScope`, `taskCount`, `maxTasks` and `maxClients`. Zero means unlimited for both caps. Paused tasks count. A pending wait occupies one CLI slot. Control commands have reserved capacity. `expiresAt` is Unix milliseconds or null. Waiting never extends it.
- To signal a change between actions use `activity TASK find`, `think` or `idle`. These only change the display. See the [main workflow](SKILL.md) for handoff.
