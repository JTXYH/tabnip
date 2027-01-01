<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip cat">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>Run tasks in Chrome with your existing sign-in. Preview a task or take control of its tab.</strong></p>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
  <a href="CHANGELOG.md">0.0.1 preview</a> ·
  <a href="LICENSE">License</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-en.webp" width="720" alt="Tabnip runs two Chrome tasks in parallel. Take over one tab to sign in, then hand it back while the other task keeps running.">
</p>

<p align="center">
  <a href="docs/media/tabnip-en.mp4?raw=true">Download 1080p MP4</a> ·
  <a href="docs/media/tabnip-en.gif">GIF preview</a>
</p>

Tabnip runs on your Mac. A Chrome extension groups task tabs in a separate window, so you can keep working in your own. Tasks in the same Chrome profile share your sign-in.

## Quick start

Requires macOS 13 or later and Chrome 132 or later. The universal package runs on Apple silicon and Intel Macs.

> This is a developer preview. Check [Releases](https://github.com/JTXYH/tabnip/releases) for an official package. If only source archives are available, wait for a release or [build a locally signed copy](docs/release.md#build-locally) in a separate directory.

1. **Install the Mac app.** [Verify and extract](INSTALL.md#check-the-package) `Tabnip-<version>-macos-universal.zip`, then move `Tabnip.app` to Applications. The package includes the extension.
2. **Load the extension.** In the Mac app, open **Connection → Export Extension**. At `chrome://extensions` enable **Developer mode**, click **Load unpacked** and choose the exported `Tabnip-extension` folder. Keep this path for updates.
3. **Pair Chrome.** Click **Copy ID** in the Tabnip popup. Check and register the ID in the Mac app. Back in Chrome, click **Connect**, then **Confirm pairing** the first time.

Open **Connection** in the Mac app to check for **Chrome connected**. If you use several Chrome profiles, match the profile ID to the one in the extension popup.

<p align="center">
  <img src="docs/images/mac-connection-dark.png" width="528" alt="The Mac app shows Tabnip connected to Chrome, with the Chrome profile and an option to export the extension below">
  <br>
  <em>The screenshot uses a sample profile ID.</em>
</p>

<details>
<summary>Mac settings</summary>

Choose which icons appear in the Dock and menu bar and how often Tabnip checks the connection. Quitting the Mac app leaves Chrome tasks running.

<p align="center">
  <img src="docs/images/mac-settings-dark.png" width="528" alt="Mac settings for the Dock and menu bar icons, refresh interval, local bridge updates and pairing reset">
</p>

</details>

## Preview and take over

After [starting a task](skills/tabnip/SKILL.md#connection-and-scope) from the command line, open Tabnip in the Chrome toolbar. **Preview** brings a task to the foreground while it keeps running. If a site asks you to sign in, **Take over** pauses reads and actions on that tab. Other tasks can continue.

<p align="center">
  <img src="docs/images/preview-dark.png" width="364" alt="Catalog and guide tasks show site icons, progress, Preview and more actions">
  &emsp;
  <img src="docs/images/return-dark.png" width="364" alt="The catalog tab is under your control while the guide stays open in a separate task">
</p>

Click **Return** in Chrome when you’re done. Tabnip removes its tab group when the task ends. **Stop** also removes the group and leaves the page open.

<details>
<summary>Page controls and task manager</summary>

The bar at the bottom of the page shows the current action.

<p align="center">
  <img src="docs/images/strip-dark.png" width="516" alt="The bottom bar shows typing in progress, with Take over and Stop controls">
</p>

Click **Tabnip** in the popup to see all tasks and their history. The gear opens settings.

<p align="center">
  <img src="docs/images/settings-dark.png" width="840" alt="One task needs sign-in while two others continue running">
  <br>
  <em>Sample tasks and simulated readings. CPU and memory cover only the local host process.</em>
</p>

</details>

## Follow progress in chat

[Set up the optional progress card](docs/tabnip-card.md#connect-the-client) with Node.js 22.14+ and a client that supports MCP Apps. Expand a single task to see its recent steps.

<p align="center">
  <img src="docs/images/card-progress-dark.png" width="420" alt="Tabnip is waiting for the result of step 2 of 3, with Preview beside the title">
</p>

Tasks in the same group share a card. Each has its own number and controls. The list collapses when all tasks end.

<p align="center">
  <img src="docs/images/card-group-dark.png" width="420" alt="Task 1 has ended, task 2 offers Take over and task 3 offers Preview">
</p>

When a task needs your help, **Take over** opens the tab in Chrome. Page content stays out of the card.

<p align="center">
  <img src="docs/images/card-handoff-dark.png" width="420" alt="Take over appears beside Sign-in needed. The cat raises a paw">
  <br>
  <em>These cards show local sample tasks.</em>
</p>

## Permissions and privacy

- Tasks start read-only. Interactive tasks can edit forms, upload files and submit changes.
- New profiles allow automatic tasks on HTTP and HTTPS sites. In **Settings → General**, narrow the scope or require approval for each task. You can also block individual sites. Chrome’s own restrictions still apply.
- Page results reach the requesting client **without automatic redaction**. The client may store them. Tabnip has no cloud service or telemetry.
- Tasks expire after two hours by default. Local history is kept for seven days by default. Both settings are adjustable.

[Privacy](PRIVACY.md#english) · [Security](SECURITY.md#trust-boundaries) · [Report a vulnerability](SECURITY.md#reporting-a-problem)

## Documentation

[Installation and updates](INSTALL.md#english) · [Command reference (Chinese)](docs/cli.md) · [Progress card](docs/tabnip-card.md#english) · [Contributing](CONTRIBUTING.md) · [Issues](https://github.com/JTXYH/tabnip/issues)

[MIT + No Capture 1.1](LICENSE) · Source-available license
