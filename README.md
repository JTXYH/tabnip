<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip cat">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>Let your assistant work in your signed-in Chrome. Follow progress in chat and take over when needed.</strong></p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
  <a href="CHANGELOG.md">0.0.1 developer preview</a> ·
  <a href="LICENSE">Source-available license</a>
</p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#follow-progress-in-chat">Codex MCP cards</a> ·
  <a href="#use-tabnip-by-default">Agent prompt</a> ·
  <a href="#permissions-and-privacy">Permissions and privacy</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-en.webp" width="672" height="378" alt="Tabnip runs two Chrome tasks in parallel. Take over one tab to sign in, then hand it back while the other task keeps running.">
</p>

<details>
<summary>Watch an earlier version in action (24 seconds, with sound)</summary>

https://github.com/user-attachments/assets/f78fbe6a-2669-4441-afb2-54e487479e86

</details>

<p align="center">
  <a href="docs/media/tabnip-en.mp4?raw=true">Download 1080p MP4</a> ·
  <a href="docs/media/tabnip-en.gif">GIF preview</a>
</p>

Ask your assistant to check a setup guide and filter a catalog at the same time. If the catalog needs a fresh sign-in, take over just that tab. Work on the guide can continue. When you click **Return** in Chrome, the assistant checks the result and picks up where it left off.

Tabnip combines a Mac app, a local command-line tool and a Chrome extension. Each task gets its own tab group and permission scope. Tasks in the same Chrome profile share its sign-in. No cookie export or remote debugging port is required.

## Quick start

You need **macOS 13+** and **Google Chrome 132+**. The universal package runs on Apple silicon and Intel Macs. Inline cards also need Node.js 22.14+ and a client that supports MCP Apps, which display interactive components in chat.

> This checkout is a developer preview. Check [Releases](https://github.com/JTXYH/tabnip/releases) for a published package. If you only see source archives, wait for a release or [build a locally signed copy](docs/release.md#build-locally) in a separate directory.

### Install with an AI assistant

Send this prompt to an assistant with terminal access on your Mac. The [English setup guide](AI_INSTALL.md) tells it how to save your preferences across projects in this client.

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

1. [Verify and extract](INSTALL.md#check-the-package) `Tabnip-<version>-macos-universal.zip`. Move `Tabnip.app` to Applications. The package includes the extension.
2. In the Mac app, open **Connection → Export Extension**. At `chrome://extensions` enable **Developer mode**, choose **Load unpacked** and select the exported `Tabnip-extension` folder. Keep this path for updates.
3. Click **Copy ID** in the Tabnip popup in Chrome. Check and register that ID in the Mac app. Click **Connect** in the popup and **Confirm pairing** the first time.
4. Ask your assistant to [configure this client](AI_INSTALL.md#configure-this-client) for daily use and [chat cards](docs/tabnip-card.md#connect-the-client). You can start here if Tabnip is already installed.

### Check the connection on your Mac

Open **Connection** in Tabnip. When you see **Chrome connected** and a green checkmark, you can start a task. If several Chrome profiles are connected, use **Chrome profile** to select the ID shown in the extension popup.

<p align="center">
  <img src="docs/images/mac-connection-dark.png" width="528" alt="The Mac app shows Tabnip connected to Chrome, with the Chrome profile and an option to export the extension below">
  <br>
  <em>The screenshot uses a sample profile ID.</em>
</p>

Click **Refresh Status** at the bottom left to check the connection now. Expand **Chrome Extension** to see the registered extension ID. **Quit Tabnip** at the bottom right closes the Mac app and leaves Chrome tasks running.

<details>
<summary>Adjust Mac icons and the refresh interval</summary>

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

By default, each task needs approval. Check the address and read-only access in Chrome before clicking **Allow**. Tabnip creates a window on demand and closes it by default when the last task finishes.

<details>
<summary>Try the same flow in Terminal</summary>

From the extracted universal package, run the following commands.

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

## Follow progress in chat

In a Codex client that supports MCP Apps, [connect the `tabnip_card` service](docs/tabnip-card.md#connect-the-client). When your assistant follows the [Tabnip guide](skills/tabnip/SKILL.md), you can **track Chrome tasks in the conversation** even while they await approval.

<p align="center">
  <img src="docs/images/card-progress-dark.png" width="720" alt="Tabnip is waiting for the result of step 2 of 3, with Preview beside the title">
</p>

The card fills the available chat width. Click **Preview** next to the title to bring the task’s Chrome tab forward while the assistant keeps working. A batch shows the current step and total. Otherwise you see the number of recorded steps. The cat on the right turns pages, searches or types along with the assistant.

**Tasks in the same conversation share one card.** New tasks join automatically. Expand the summary to see each task’s progress by number. Clients without a conversation ID get a separate card for each task. [How grouping works](docs/tabnip-card.md#view-progress-and-take-over)

<p align="center">
  <img src="docs/images/card-group-dark.png" width="720" alt="Task 1 has ended, task 2 offers Take over and task 3 offers Preview">
</p>

| Card status | What to do |
| --- | --- |
| Awaiting approval | Review the site and permissions in the Tabnip popup before approving. |
| Running | Click **Preview** to watch. For multiple tasks, expand the card and choose the numbered row. |
| Awaiting takeover | Click **Take over** on the task to sign in or confirm a step in Chrome. |
| Under your control | The assistant has paused work on this tab. Click **Return** in Chrome when done. |
| Paused | Check Chrome for a prompt. Ask the assistant if the task can resume. |
| Reconnecting | Keep the task open while the card reconnects. |
| Unavailable | Ask the assistant to [check the connection and the original task](docs/tabnip-card.md#refresh-and-recovery). |
| Ended | The task has stopped. Check the assistant’s report to confirm the result. |

<p align="center">
  <img src="docs/images/card-handoff-dark.png" width="720" alt="Take over appears beside Sign-in needed. The cat raises a paw">
</p>

Taking over affects only the task you choose. Other tasks can continue. You sign in and confirm actions in Chrome. The card receives no page images or form entries. The screenshots above show local sample tasks.

**MCP enabled but no card?** `codex mcp get tabnip_card` shows the service configuration. Check that the current chat has loaded `tabnip_card_show`. [Troubleshoot a missing card](docs/tabnip-card.md#refresh-and-recovery)

### Use Tabnip by default

The setup prompt above asks your assistant to save these instructions at user level, using your actual app path. You only need to run setup once per client.

```text
Use Tabnip for browser tasks unless I specify another method.
For routine tasks, skip the setup guides. Read
/Applications/Tabnip.app/Contents/Resources/skills/tabnip/SKILL.md and run tabnip doctor.
Start one background task per goal, read-only by default. For requested actions,
use --interact and check inputHint. CDP is automatic or selectable per click.
After a successful start, call tabnip_card_show once per group in this chat,
passing the complete progressCard.arguments before waiting or reading.
Later tasks in the same group join automatically. Skip the call for those tasks.
Without a group, call once per task. Keep the card through retries, handoff and return.
When asking for help, give the task number from progressCard.index if available.
Use text updates when cards are unavailable. If I take over, wait for Return in
Chrome without reading or acting on that page. Clean up only your own tasks.
```

This preference leaves your system browser and Chrome’s automatic task approval setting unchanged.

## Parallel tasks and handoff

<p align="center">
  <img src="docs/images/preview-dark.png" width="368" alt="Catalog and guide tasks each have Preview and Stop buttons">
  <img src="docs/images/return-dark.png" width="368" alt="You control the catalog while the assistant keeps reading the guide">
</p>

| Goal | In Chrome |
| --- | --- |
| Watch a task | Click **Preview**. The assistant can still act while the page has a blue glow. |
| Sign in or confirm a step | Click **Take over**, check the site and click **Return** when done. If redirected, go back to the original site first. |
| End access and keep the tab | Click **Stop** and confirm. To close the tab as well, ask the assistant to finish the task. |
| Manage multiple tasks | Open settings from the popup to see active tasks, windows and history. |

<p align="center"><img src="docs/images/strip-dark.png" width="516" alt="The bottom bar shows the assistant typing, with Take over and Stop controls"></p>

<details>
<summary>See the task manager</summary>

<p align="center">
  <img src="docs/images/settings-dark.png" width="840" alt="One task needs sign-in while two others read and scroll">
  <br>
  <em>Sample tasks and simulated readings. CPU and memory cover only the local host process.</em>
</p>
</details>

## Permissions and privacy

- **Read-only, with per-task approval by default.** Interactive tasks use `--interact` and can submit forms, upload files or publish content. Authorize only the actions you intend.
- **Tabnip uses Chrome’s `debugger` permission for mouse input.** For hover and some clicks, it connects to the task tab and disconnects immediately after the action. Chrome shows a warning in every window of that profile while connected. **Cancel** ends the debugging session.
- **Automatic approval is a separate choice.** It lets the paired host access signed-in sites within the allowed scope. The initial selection covers HTTP and HTTPS. Narrow it or block specific sites as needed.
- **Tasks and history have separate lifetimes.** Tasks expire after two hours by default. Set a custom duration or choose no limit. Local history defaults to seven days and can be cleared or disabled. Task names and hostnames can reveal what you work on.
- **The assistant you choose receives page results.** Tabnip has no cloud service or telemetry. Your client may retain messages and tool arguments. Review [privacy](PRIVACY.md#english) and [security boundaries](SECURITY.md#trust-boundaries).

### Current limits

Each task is scoped to the URL scheme, host and effective port. A redirect can pause a task. Use different Chrome profiles for separate sign-ins. Device checks, system prompts and some embedded pages need your help. Keep Chrome and the extension running. Computer sleep can interrupt tasks.

## Verify a change

Tabnip chooses how to click automatically. If another element covers the center of a button, Tabnip can use the Chrome DevTools Protocol (CDP) to click a verified visible spot on the same button. The assistant can also choose browser mouse input for one click with `tabnip click TASK REF ID --cdp`. The connection closes after the gesture.

To open a menu that responds to hovering, use `tabnip hover TASK REF ID` in an interactive task. A hover or click alone returns `code: "dispatched"`, `outcome: "unknown"` and a nonzero exit. Use [`expect`](skills/tabnip/SKILL.md#actions) to check for a new control or text before continuing. Use `field TASK REF` for one control. On a Pinterest draft, expand **More options** and run `pin TASK --timing` to compare the copy before publishing. After a timeout, `expect TASK --resume` rechecks an available condition without repeating the action.

## Guides

| I need to… | Start here |
| --- | --- |
| Find the command, pair, update or uninstall | [Installation](INSTALL.md#english) · [AI setup](AI_INSTALL.md) |
| Recover a missing or stalled card | [Card troubleshooting](docs/tabnip-card.md#refresh-and-recovery) |
| Find content, fill a form or wait for new results | [Actions](skills/tabnip/SKILL.md#actions) · [Command reference in Chinese](docs/cli.md) |
| Upload files and verify a published result | [Publishing and receipts](skills/tabnip/publishing.md) |
| Manage windows, task limits and history | [Settings and recovery](INSTALL.md#settings-and-window-recovery) · [Architecture in Chinese](docs/architecture.md) |

## Contributing

A small reproduction with a synthetic page is welcome. Use [Issues](https://github.com/JTXYH/tabnip/issues) for ordinary bugs and suggestions. Report security problems [privately](SECURITY.md#reporting-a-problem).

[Contribution guide](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Tests](docs/testing.md) · [Benchmarks](perf/bench/README.md) · [Packaging and release](docs/release.md) · [Changelog](CHANGELOG.md)

## License

[MIT + No Capture 1.1](LICENSE)
