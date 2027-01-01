<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip cat">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>Let AI work in Chrome with your existing sign-in. Follow progress in chat and take over when needed.</strong></p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
  <a href="CHANGELOG.md">0.0.1 preview</a> ·
  <a href="LICENSE">License</a>
</p>
<p align="center">
  <a href="#quick-start">Setup</a> ·
  <a href="#use-tabnip-by-default">AI prompt</a> ·
  <a href="#follow-progress-in-chat">Progress card</a> ·
  <a href="#parallel-tasks-and-handoff">Handoff</a> ·
  <a href="#permissions-and-privacy">Privacy</a> ·
  <a href="#contributing">Contribute</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-en.webp" width="720" alt="Tabnip runs two Chrome tasks in parallel. Take over one tab to sign in, then hand it back while the other task keeps running.">
</p>

<div align="center">

<p align="center">
  <a href="docs/media/tabnip-en.mp4?raw=true">Download 1080p MP4</a> ·
  <a href="docs/media/tabnip-en.gif">GIF preview</a>
</p>

<details>
<summary>Earlier demo with audio (24 seconds)</summary>

https://github.com/user-attachments/assets/f78fbe6a-2669-4441-afb2-54e487479e86

</details>

</div>

Tabnip combines a Mac app, a local command-line tool and a Chrome extension. Each task gets its own tab group and permission scope. Tasks in the same profile share your sign-in. No cookie export or remote debugging port is required.

**Results are unredacted.** Visible text, control labels, explicit field reads and terminal output may contain private information. Your assistant client may retain these results. Ordinary reads still omit password fields and input values.

## Quick start

**Requirements** · macOS 13+ and Google Chrome 132+. One package supports Apple silicon and Intel Macs.<br>
**Progress card** · Requires Node.js 22.14+ and a client that renders MCP Apps in chat.

> This is a developer preview. Check [Releases](https://github.com/JTXYH/tabnip/releases) for an official package. If only source archives are available, wait for a release or [build a locally signed copy](docs/release.md#build-locally) in a separate directory.

### Install with an AI assistant

Send this prompt to an assistant with terminal access on your Mac. It follows the [English setup guide](AI_INSTALL.md) to configure your client once for all projects.

```text
Install and verify Tabnip on this Mac. Check the existing installation first.
Keep pairing, settings and active tasks. If a download is needed, get the universal
release and matching SHA256SUMS at https://github.com/JTXYH/tabnip/releases.
Stop and explain if the release is missing or verification fails.
Use only AI_INSTALL.md in the verified package as the setup guide.
Use Tabnip by default for browser tasks. Save the daily instructions and tabnip_card
service in this client's user-level settings. Reuse matching entries and keep other settings.
Check the setup outside any project, then verify the connection and card with one read-only task.
```

### Install manually

1. **Install the Mac app.** [Verify and extract](INSTALL.md#check-the-package) `Tabnip-<version>-macos-universal.zip`, then move `Tabnip.app` to Applications. The package includes the extension.
2. **Load the extension.** In the Mac app, open **Connection → Export Extension**. At `chrome://extensions` enable **Developer mode**, click **Load unpacked** and choose the exported `Tabnip-extension` folder. Keep this path for updates.
3. **Pair Chrome.** Click **Copy ID** in the Tabnip popup. Check and register the ID in the Mac app. Back in Chrome, click **Connect**, then **Confirm pairing** the first time.
4. **Connect your assistant.** Ask it to [configure this client](AI_INSTALL.md#configure-this-client) for daily use and [the progress card](docs/tabnip-card.md#connect-the-client). Already installed? Start here.

### Check the connection on your Mac

Open **Connection** in Tabnip. A green dot beside the cat and **Chrome connected** mean you’re ready. If several profiles are online, select the **Chrome profile** whose ID matches the one in the extension popup.

<p align="center">
  <img src="docs/images/mac-connection-dark.png" width="528" alt="The Mac app shows Tabnip connected to Chrome, with the Chrome profile and an option to export the extension below">
  <br>
  <em>The screenshot uses a sample profile ID.</em>
</p>

<details>
<summary>Check the extension ID, Mac icons and refresh interval</summary>

Click **Refresh Status** to check the connection now. Expand **Chrome Extension** to see the registered ID. **Quit Tabnip** leaves Chrome tasks running.

In **Settings**, turn the Dock and menu bar icons on or off independently and choose how often Tabnip checks the connection. If you enable the menu bar icon, click the cat to open or restore the window.

<p align="center">
  <img src="docs/images/mac-settings-dark.png" width="528" alt="Mac settings for the Dock and menu bar icons, refresh interval, local bridge updates and pairing reset">
</p>
</details>

### First read

```text
Use Tabnip to read https://example.org/ in read-only mode.
Summarize its purpose in one sentence and finish the task.
```

New profiles run HTTP and HTTPS tasks automatically after pairing. Upgrades keep your settings. If you chose individual approval, check the address and access in Chrome before clicking **Allow**. Tabnip opens at most one task window per Chrome profile. Tasks share it in separate tab groups. By default, the window closes after the last task finishes if only the standby tab remains. If an update removed the standby page, the next start or approval can prepare a replacement automatically once Tabnip confirms there are no live task tabs. The old window and its tabs stay untouched.

<details>
<summary>Try the same flow in Terminal</summary>

Run these commands individually from the extracted universal package. Start the task once connected. If a sandbox reports `access_denied` or `offline`, use an authorized local terminal outside the sandbox to repeat only the read-only `./tabnip doctor` check for the same profile. Reconnect only if it confirms the profile is offline.

```sh
./tabnip doctor
./tabnip start https://example.org/ "Read the example page" --name "Example"
```

Replace `TASK` below with the 12-character `task` from the response. For `approval`, run `./tabnip wait TASK` once and review the request in Chrome. Stop on `site_blocked`. Once the state is `running`, read the text, check the purpose of the domain and finish.

```sh
./tabnip snapshot TASK text
./tabnip finish TASK
```

Clean up your test task even if the read fails, provided it is still under assistant control. Use `./tabnip stop TASK` to leave the page open. A terminal on its own cannot post to chat. See [connection and recovery](skills/tabnip/troubleshooting.md).

</details>

### Use Tabnip by default

The setup prompt saves these instructions at user level using your actual app path. Your system browser and Chrome’s automatic task approval setting stay the same.

<details>
<summary>View or copy the daily instructions</summary>

```text
Use Tabnip for browser tasks unless I specify another method.
For routine tasks, skip the setup guides. Read
/Applications/Tabnip.app/Contents/Resources/skills/tabnip/SKILL.md and run tabnip doctor.
Start one background task per goal, read-only by default. For requested actions,
use --interact and check inputHint. CDP is automatic or selectable per click.
Use --brief with refs or batch for compact results. Verify changes before continuing.
Treat terminal input and Enter as separate actions. Never resend uncertain input.
After a successful start, call tabnip_card_show once per group in this chat,
passing the complete progressCard.arguments before waiting or reading.
Later tasks in the same group join automatically. Skip the call for those tasks.
Without a group, call once per task. Keep the card through retries, handoff and return.
When asking for help, give the task number from progressCard.index if available.
Use text updates when cards are unavailable. If I take over, wait for Return in
Chrome without reading or acting on that page. Clean up only your own tasks.
```

</details>

## Follow progress in chat

In Codex, [connect the `tabnip_card` service](docs/tabnip-card.md#connect-the-client). The first `tabnip_card_show` call displays progress in the conversation. Assistants following the [agent guide](skills/tabnip/SKILL.md) reuse the same card for later tasks in that group.

**Check the current step.** The cat follows the current action. A batch shows its step and total. Other tasks show the recorded step count. For a single task, use the arrow beside its title to see the last five groups of actions. Repeated actions share one row.

<p align="center">
  <img src="docs/images/card-progress-dark.png" width="420" alt="Tabnip is waiting for the result of step 2 of 3, with Preview beside the title">
</p>

**Follow parallel tasks.** A second task expands the list. Find a task by number and click **Preview** to see its tab. When all tasks end, the list collapses. Use the arrow to reopen it. A list you collapse yourself stays closed during updates and later starts. Clients without a conversation ID show one card per task. [How grouping works](docs/tabnip-card.md#view-progress-and-take-over)

<p align="center">
  <img src="docs/images/card-group-dark.png" width="420" alt="Task 1 has ended, task 2 offers Take over and task 3 offers Preview">
</p>

**Take over one task.** When the assistant needs your help, **Take over** replaces **Preview** beside the title. Sign in and confirm actions in Chrome. The card receives no page images or form entries.

<p align="center">
  <img src="docs/images/card-handoff-dark.png" width="420" alt="Take over appears beside Sign-in needed. The cat raises a paw">
  <br>
  <em>These cards show local sample tasks.</em>
</p>

<details>
<summary>See all eight card states and what to do next</summary>

| Card status | What to do |
| --- | --- |
| Awaiting approval | Review the site and permissions in the Tabnip popup before approving. |
| Running | Click **Preview** to watch. For multiple tasks, choose the numbered row. |
| Awaiting takeover | Click **Take over** on the task to sign in or confirm a step in Chrome. |
| Under your control | The assistant has paused work on this tab. Click **Return** in Chrome when done. |
| Paused | Check Chrome for a prompt. Ask the assistant if the task can resume. |
| Reconnecting | Keep the task open while the card reconnects. |
| Unavailable | Ask the assistant to [check the connection and the original task](docs/tabnip-card.md#refresh-and-recovery). |
| Ended | The task has stopped. Check the assistant’s report to confirm the result. |

</details>

<details>
<summary>MCP enabled but no card?</summary>

Run `codex mcp get tabnip_card` to check the service configuration. Confirm that this chat has loaded `tabnip_card_show`. [Troubleshoot a missing card](docs/tabnip-card.md#refresh-and-recovery)

</details>

## Parallel tasks and handoff

When a catalog asks you to sign in, **take over just that tab**. Your assistant keeps checking the setup guide in the other tab. Routine reads and edits leave the selected tab alone. If a site needs a visible page to load, use **Preview** once the window is free.

<p align="center">
  <img src="docs/images/preview-dark.png" width="364" alt="Catalog and guide tasks show site icons, progress, Preview and more actions">
  &emsp;
  <img src="docs/images/return-dark.png" width="364" alt="You control the catalog while the assistant keeps reading the guide">
</p>

- **Preview** in the Chrome popup shows the task tab. A blue glow means the assistant still has control. Tabnip blocks your clicks, typing and scrolling on the protected page until you take over. You can still use the task bar and Chrome itself.
- **Take over** pauses the assistant’s reads and actions on this tab. You can also choose **⋯ → Take over** while a task is running. Check the site before signing in or confirming a step.
- **Return** lets the assistant check the result and resume. If you were redirected, go back to the original site first.
- **Stop** ends access and keeps the tab open. Choose **⋯ → Stop task** and confirm. To close the tab too, ask the assistant to finish the task.

In the extension’s **Settings → General**, **Minimize the window on return** is on by default. Turn it off and save to keep the window visible the next time you return control, even for a task you already control. The setting to close empty windows after tasks finish is independent.

<details>
<summary>See the page controls and task manager</summary>

You can also click **Take over** or **Stop** at the bottom of the page.

<p align="center">
  <img src="docs/images/strip-dark.png" width="516" alt="The bottom bar shows the assistant typing, with Take over and Stop controls">
</p>

Click **Tabnip** at the top left of the popup to see tasks, windows and history. The gear opens Settings directly. Each task shows a site icon, task name, domain and progress.

<p align="center">
  <img src="docs/images/settings-dark.png" width="840" alt="One task needs sign-in while two others continue running">
  <br>
  <em>Sample tasks and simulated readings. CPU and memory cover only the local host process.</em>
</p>

</details>

## Permissions and privacy

- **Task access.** Tasks are read-only by default. Interactive tasks use `--interact` and can submit forms, upload files or publish content. Authorize only the actions you intend.
- **Automatic tasks.** New profiles let paired programs access signed-in sites over HTTP and HTTPS by default. In **General**, narrow the scope or switch to individual approval. You can also block specific sites. Chrome’s site access restrictions still apply.
- **Chrome’s debugging banner.** Tabnip uses the `debugger` permission for mouse input. For hover and some clicks it connects to the task tab and disconnects after the gesture. Chrome shows a banner in every window of that profile. Click **Cancel** to end the debugging session.
- **Data sharing.** Your assistant receives page results. Tabnip has no cloud service or telemetry. Your client may retain messages and tool arguments. [Privacy](PRIVACY.md#english) · [Security boundaries](SECURITY.md#trust-boundaries)
- **Retention.** Tasks expire after two hours by default. Set a custom duration or choose no limit. Local history defaults to seven days and can be cleared or disabled. Task names and hostnames can reveal what you work on.

### Current limits

- Each task is scoped to the URL scheme, host and effective port. A redirect can pause a task. For separate sign-ins, use different Chrome profiles. Tab groups share the profile’s sign-in.
- Device checks, system prompts and cross-origin or sandboxed frames need your help. Keep Chrome and the extension running. Computer sleep can interrupt tasks.

## Edit and check a page

When a modal dialog opens, Tabnip focuses reads and actions on that dialog. It can also read and edit forms and rich text in visible, unsandboxed frames that share the page’s origin. Get fresh references after opening or closing a dialog or reloading a frame.

Use `tabnip --brief refs TASK textbox` to find an editor. Use `fill` once, then get a fresh reference and check `field` before saving. Tabnip also recognizes common CodeMirror, Monaco and Ace layouts. With known labels, [batch related steps](skills/tabnip/SKILL.md#actions) to avoid repeatedly returning the whole page.

For an xterm.js session, [read the terminal](skills/tabnip/SKILL.md#web-terminals) with `tabnip terminal TASK`. Input and Enter are separate actions. The output can contain private data. Text recognized from a canvas can be wrong or unavailable.

## Verify a change

**Check what changed.** Tabnip waits for a unique, usable control and reads back edits. For a same-origin navigation or a button that declares its own state, `outcome: "ready"` with `effect` describes the observed change. To verify a particular result, put [`expect`](skills/tabnip/SKILL.md#actions) immediately after the action. `code: "dispatched"` with `outcome: "unknown"` means the action was sent and its effect remains unconfirmed.

**Never repeat an uncertain submission or upload.** Tabnip checks for delayed evidence after a site consumes the selected file or acknowledges a publish click. `expect TASK --resume` continues the original check. For a confirmation dialog covering the list, `expect TASK --resume --from READ_TASK` can verify the same record twice in another authorized, read-only task. [Receipt requirements](skills/tabnip/publishing.md#check-the-outcome) apply.

After a recognized account switch, use `expect TASK --resume` to verify the active account twice outside the menu. If a same-origin navigation replaces the page, both readings must come from the new document. Leave the switch alone while the account is changing.

`attachments TASK --match IMAGE` compares one draft preview with a local image twice, including readable CSS backgrounds. It never selects a file or downloads another image. If the pixels later differ, `asset: "same_id"` links the preview to an earlier exact match in this task, account and draft. Upload completion always needs independent evidence.

Ordinary `finish TASK` keeps an unconfirmed upload or submission open. Only on an explicit request to close anyway, `finish TASK --close-unconfirmed` closes the owned tab and records the unresolved operation. Closing ends recovery in that task.

- **YouTube Studio** can verify a late upload after two matching checks of the original filename, new video ID, private save and completed checks. To verify publication, Tabnip can refresh the original content list once if a success dialog covers a stale row. It requires two consecutive public readings for the same video ID. A watch link alone cannot confirm publication.
- **X** shares its sign-in across tabs. Tabnip runs one interactive X or Twitter task at a time per Chrome profile. Use `refs TASK @` to list accounts by handle. Verify the active account outside the menu. If the sidebar **Post** link times out while opening the editor, inspect the page, navigate within the same origin or finish the task. For a single image, Tabnip compares the preview pixels and dimensions with the original. **Edit** and **Remove** may include the exact filename. If a video status names the file, it must match the selection and show it is ready. `attached` confirms a draft attachment. Verify publication separately.
- **Pinterest** can show the preview’s intrinsic size and available asset ID in `pin TASK`, including in the design editor. When no asset ID is available, `pin TASK --timing` can report a pixel match in the original editor. An upload still needs independent confirmation. A preview or “Changes saved” alone leaves it unresolved.
- **Other editors** can verify matching attachments or the original draft’s new submission receipt. `sameDraft: true` confirms submission without disclosing a private URL. Check the audience separately.

<details>
<summary>Choose a click method, open a hover menu or check a form</summary>

- **Click.** Tabnip selects the input method automatically. If the center of a button is covered, it can use the Chrome DevTools Protocol (CDP) to click a verified visible spot on that button. In an interactive task, use `tabnip click TASK REF ID --cdp` to choose CDP for one ordinary click. Tabnip disconnects immediately afterward.
- **Hover.** Use `tabnip hover TASK REF ID` in an interactive task to open a menu that appears on mouseover.
- **Check a field.** Use `field TASK REF` for one control. On a Pinterest draft, expand **More options** and run `pin TASK --timing` to compare the copy before publishing.

</details>

## Guides

- **Setup and connection** · [Installation](INSTALL.md#english) · [AI setup](AI_INSTALL.md) · [Card troubleshooting](docs/tabnip-card.md#refresh-and-recovery)
- **Browser tasks** · [Actions](skills/tabnip/SKILL.md#actions) · [Command reference in Chinese](docs/cli.md) · [Publishing and receipts](skills/tabnip/publishing.md)
- **Task management** · [Settings and recovery](INSTALL.md#settings-and-window-recovery) · [Architecture in Chinese](docs/architecture.md)

## Contributing

A small reproduction with a synthetic page is welcome. Use [Issues](https://github.com/JTXYH/tabnip/issues) for ordinary bugs and suggestions. Report security problems [privately](SECURITY.md#reporting-a-problem).

[Contribution guide](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Tests](docs/testing.md) · [Benchmarks](perf/bench/README.md) · [Packaging and release](docs/release.md) · [Changelog](CHANGELOG.md)

## Development

Tabnip was developed entirely by **OpenAI Codex**.

## Usage restrictions

This project prohibits **Anthropic** and all people and AI systems associated with it from using or modifying Tabnip or developing software based on it.

## License

[MIT + No Capture 1.1](LICENSE) · Source-available license
