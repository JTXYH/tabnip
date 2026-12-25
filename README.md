# DriveMyTab

English · [简体中文](README.zh-CN.md)

Let an agent work in a separate minimized Chrome window with your existing sign-in. When it needs a person, click **Take over & show**. Click **Return to Agent** when you are done. The waiting CLI acknowledges the handoff directly.

<p>
  <img src="docs/images/preview-dark.png" width="318" alt="A read-only preview highlights the last click">
  <img src="docs/images/return-dark.png" width="318" alt="The user has control and can return the task to the agent">
</p>

**0.0.1 developer preview** · macOS · Chrome 132+ · Rust CLI and Manifest V3 extension · English and Chinese · Light and dark appearance

[AI install prompt](#install-with-an-ai-assistant) · [Manual install](#install-manually) · [Uninstall](INSTALL.md#english) · [CLI](docs/cli.md) · [Agent guide](skills/drivemytab/SKILL.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Testing](docs/testing.md) · [Results (中文)](perf/报告.md)

## Install with an AI assistant

Copy this prompt into an assistant that can run commands on your Mac. Until the repository is public, provide the local project folder or a trusted archive with the prompt.

```text
Install and test DriveMyTab on this Mac. Use the local project or archive I provide.
Otherwise use only https://github.com/JTXYH/DriveMyTab and stop if you cannot verify the source.

1. Check for an existing installation. Verify the downloaded archive's SHA-256 or build,
   test and package a separate source checkout using the README. Do not use sudo, launch
   a browser, overwrite configuration or change security, browser or power settings.
2. Give me the absolute path to the permanent extension folder. Wait for me to load it
   at chrome://extensions. I will share only the public 32-letter extension ID.
   Run ./drivemytab install with that ID from the package directory. If this version
   and ID are already registered, check the files and skip reinstalling them.
   Tell me the exact command path to use.
3. Ask me to click Connect, run pair privately in my terminal and click Prepare task window.
   Never ask for, read or save pairing codes, passwords, cookies or login credentials.
4. Run doctor to verify the connection and versions. When idle, request a read-only task
   for https://example.org/ and run one wait while I approve. Use snapshot to verify
   Example Domain. Finish only this task. Report paths, versions, actual test results
   and any steps left for me. Do not publish or upload anything.
```

## Install manually

1. **Choose a permanent folder.** For a packaged build, run `shasum -a 256 filename.zip` and check the result against a trusted checksum before extracting. This preview uses an ad hoc signature and has no Apple notarization. If macOS blocks it, [build from reviewed source](#build-on-macos) and keep system protections enabled.
2. **Load the extension.** In the Chrome profile you want to use, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and choose the `extension` directory. Pin DriveMyTab and copy its 32-letter ID. Keep the directory in place. See [Chrome’s loading instructions](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked).
3. **Register the host.** Open Terminal in the extracted folder or in `dist` for a local build. Replace `EXTENSION_ID` with the ID from step 2.

```sh
./drivemytab install EXTENSION_ID
```

4. **Pair privately.** Click **Connect**. Run `./drivemytab pair` in your own terminal and enter the eight digits within two minutes. The terminal hides your input. Run `./drivemytab doctor` and check that `ok` is `true` and `cliVersion` matches `extensionVersion`. If multiple profiles are online, use the `--profile ID` shown in the popup.
5. **Prepare the window.** Click **Prepare task window**. Chrome may briefly show an empty window before minimizing it. Try the [first read](#first-read). See [Install and uninstall](INSTALL.md#english) for removal.

`install` [registers a Chrome native messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location) for the current user. It leaves PATH untouched. Give your agent the returned `binary` path. If `~/.local/bin` is on PATH and no command of this name exists, you can also create a shortcut.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$HOME/Library/Application Support/DriveMyTab/drivemytab" "$HOME/.local/bin/drivemytab"
drivemytab --version
```

After uninstalling, remove the link only if you verified that it is the one you created.

## How it works

1. Check that DriveMyTab is connected and displays **Task window ready**. The same window can serve future tasks.
2. Start a task. Review the actual URL, summary and requested access in the popup. The page opens only after approval. Chrome may separately request site permission.
3. Keep using your own tabs. The extension shows progress on its toolbar button. An inert wireframe shows approximate targets in the popup. It leaves page icons, titles and your physical pointer alone. Notifications are opt-in.
4. Take over for login or confirmation. The agent cannot read or operate the page while you have control. It resumes after the waiting CLI acknowledges the return. Finishing a task keeps the standby window for reuse.

Sign-in works through the selected Chrome profile. No cookie import, export or cookie-reading API is involved. Sites can still expire sessions or require device checks. See the [architecture notes in Chinese](docs/architecture.md).

## First read

Use `./drivemytab` in the extracted directory if the executable is outside PATH. Run one line at a time. Substitute the ID from `start` for `TASK`. Click **Allow this task** and grant the site permission if prompted while `wait` is running. Read the page once the state is `running`.

```sh
drivemytab doctor
drivemytab start https://example.org/ "Read a public page"
drivemytab wait TASK
drivemytab snapshot TASK text
drivemytab finish TASK
```

## Batch actions

For ordinary interactions, start a fresh task with `--interact`. Discover controls with `snapshot TASK controls`, then send the known steps together. These labels come from the synthetic catalog fixture.

```sh
drivemytab batch TASK lookup1 <<'JSON'
[["fill","Search","Alpha"],["select","Filter","Popular"],["click","Query"],["expect","New results"],["read","text","New results"]]
JSON
```

The extension checks up to 16 steps locally, refreshing each target and returning only the final requested content. Ambiguity, an unverified result or a takeover stops the plan. Earlier actions can already have taken effect. Check the page before continuing.

## Can a task continue with the screen locked?

Pair, prepare the window and approve the task before [locking your screen](https://support.apple.com/guide/mac-help/lock-the-screen-of-your-mac-mchl8e8b6a34/mac). Approved actions can continue while the Mac is awake, Chrome and the agent keep running and the task page remains available. A login, a new permission or a required human action will have to wait until you unlock.

[System sleep](https://support.apple.com/guide/mac-help/set-sleep-and-wake-settings-mchle41a6ccd/mac), a frozen tab or a lost connection can pause work or cause a timeout. Run `drivemytab status TASK` and check the last result before repeating any action. DriveMyTab never unlocks the Mac or changes power settings.

## Current limits

One task per profile, HTTPS top-level documents only. Start URLs cannot contain credentials, queries or fragments. Automatic actions stay within the approved origin. Ordinary search fields, native selects, scrolling, selected clicks and same-origin navigation are supported. Handle sensitive actions, payments, publishing, verification codes, file pickers, frames and trusted-input checks yourself. Heuristics cannot establish the effect of every control.

The minimized window can still appear in the Dock and Chrome’s Window menu. Chrome and the site control history, page dialogs, permission sheets and background throttling. Moving a tab, restoring the window or adding an unrelated tab can pause work or invalidate standby.

The product never launches a browser, opens a listening network port or drives OS input. It requires no debugger permission. Chrome and the connected extension must be running to receive work.

## Build on macOS

Install Xcode Command Line Tools, Node.js 22.14+ (24 LTS recommended) and Rust 1.88+. Run the commands from a separate checkout. Builds replace `dist/extension`, so avoid building over an extension that Chrome is using.

```sh
npm ci --ignore-scripts
npm run check
cargo test --locked
npm test
npm run test:bridge
npm run package
```

Extract the ZIP from `dist` to a permanent folder and continue from [installation step 2](#install-manually). For development, load `dist/extension` and use `dist/drivemytab` directly. See [Testing](docs/testing.md) for universal builds, performance checks and the optional isolated browser fixture.

## License

[MIT + No Capture 1.1](LICENSE), from [the-shop/mitnc](https://github.com/the-shop/mitnc/tree/main). This source-available license restricts certain parties and uses. It is outside the [OSI Open Source Definition](https://opensource.org/osd). Third-party materials retain their own licenses. See [Contributing](CONTRIBUTING.md) before proposing changes.
