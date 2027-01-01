# Build and test

Run commands from the project root on macOS. Use Xcode with the macOS SDK and Swift, Node.js 22.14 or newer and Rust 1.88 or newer with rustfmt and clippy. Node 24 is used in CI. Rust and npm dependencies are locked. The extension ships local CSS and SVGs, with no JS framework or browser test runner in the runtime.

Every real bug starts with a regression that fails on the old build. Run that case first, keep it in the suite, then run the related tests and all standard checks. The [stability matrix](stability.md) lists the purpose and evidence for each group.

## Standard checks

You can run builds, tests and [security checks](#security-checks) locally. GitHub Actions runs the macOS build and security scans on pull requests and pushes to `master`. To start a run manually, select **Actions → CI → Run workflow** on GitHub. The workflow does not publish artifacts or access real accounts.

```sh
npm ci --ignore-scripts
npm run format:check
npm run check
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
npm test
npm run test:bridge
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package -- --universal
npm run verify:package -- --universal
(cd dist && shasum -a 256 -c SHA256SUMS)
TABNIP_PACKAGE=1 node --test tests/*.integration.mjs
```

The standard suite uses a mock Chrome API, local DOM fixtures and a real host process with a synthetic native messaging peer in a disposable home directory. It never starts Chrome. Keep the temporary paths short for Darwin sockets. The CLI test needs local Unix socket permissions.

Use local fixtures to check publishing and uploads. Include a page that renders after an empty first read, a multiline editor, an initially hidden file input, a dialog with a **Publish** button and a same-origin link with site-specific parameters. Verify file names, bytes, event order and write accounting with sample files. Check that a click can be followed by another action without `expect`. If a button is covered, verify the task stays running and no action repeats.

In `npm run test:recovery`, exercise a standalone choice, a one-step batch and a pointer choice across a same-origin load. Assert one click per task. Require two observations in the final document. An ambiguous identity must time out and allow a read-only check after the conflict clears.

Exercise images and CSS backgrounds beside an independently loading search or selector. Flip one pixel before and after learning a stable asset ID. Keep `different` in both cases and return `same_id` only for the known original within the same task, account and draft. Repeat with a changed owner, changed ID and fresh task. Count file changes and submissions.

Simulate an account switch that still shows the old account for the first read. Check that a batch without `expect` reports `dispatched`, even with a final `read`. Wait for a new active-account label and verify that `ready` survives the final read. Repeat with a creation form whose title field appears late. Check that hidden, disabled, offscreen, duplicate and wrong-role controls cannot satisfy the wait. A pre-existing match must stop the action with `stale`. On `timeout`, verify `at`, `done`, `dispatched`, `unmatched`, a fresh snapshot or `readError`, a running task, one click and no subsequent writes.

The isolated browser suite runs `tests/publishing.mjs` alongside another active task. It checks ordinary text, comma and Enter chip commits, a visible post link, hidden query parameters, missing media, a positive expectation and an absent result. A separate chip list records each keydown. Check that an ignored tag stops the batch before the click, that the receipt separates verified, uncertain and untouched values, and that resuming skips existing chips. During a second wait, inspect the page, reject another write and cancel. Finish during a third wait and verify the neighboring page. For screen-lock testing, independently check the macOS lock flag throughout this part of the run. Do not infer lock state from tab visibility.

The [draft scenarios](../tests/drafts.mjs) exercise a restored Studio editor with seven tags and a related video, and a Pinterest draft with a decoded image. Check the site's stored model, the original video's public row and the count of actual clicks and selections after reload. The [X account checks](../tests/x-accounts.mjs) distinguish menu choices from the signed-in sidebar account. All requests use local fixtures. The [Pin bridge tests](../tests/pin-draft.integration.mjs) restart the native host and restore a saved task against a replacement document.

Check three delayed receipts through the CLI in `draftEvents`. In `pin-pixels`, the same 1000 × 1500 PNG and a draft save must stay pending until a new upload notice arrives. In `studio-finished-checks`, keep the original task through 21% and require two consistent readings of the private save, file, link and final checks. In `x-ready-caption`, the removal control lies below the viewport. Verify the filename, ready caption, decoded video and unchanged scroll position. Count one selection per task and no submissions.

Use the separate `draftEvents` log for the one-off checks. For `image-labels-A`, `B` and `C`, use the same 32 × 32 PNG and clear the picker after one change. Vary only the filenames in the preview, Edit and Remove labels. Require `attached` and no submission. Check that conflicting labels keep the task open. In `pin-design`, check the decoded image in the localized upload control and a three-layer overlay without borrowing fields or notices behind it. In `saved-pin`, switch assets and draft IDs after reload. Only the original may resolve the selection. The covered Studio list must make exactly one new GET and no second Publish click. Check both public observations in the [driver tests](../tests/stability.test.mjs). Exercise a consumed PNG, a same-size replacement differing only at the final pixel of a multi-tile image, a late Pin image without a placeholder after document completion, and a generic editor on a custom port. Verify the original image, event counts, and duplicate protection after reload. The [state tests](../tests/verification.test.mjs) enumerate interrupted and contradictory observations.

For Pinterest, run the rich editor, receipt and driver tests. With a local controlled Draft.js editor, compare the model after blur against the requested multiline value, including blank lines and replacement of existing text. Count paste events and verify that a rollback stops a publish batch. On an authorized existing Pin, compare `links TASK` and `pin TASK` with the visible detail. In an authorized interactive task, reopen **Edit Pin** and expand **More options** to check the same URL, the actual fields and both disclosure states. Record unavailable fields separately from empty ones. Do not save, toggle or publish to obtain a receipt.

For slow Pin details, start a fresh read-only task and run `pin TASK --timing` immediately. Record each attempt separately. Compare the first complete receipt with a later one for the same URL after `links` succeeds. Compare navigation milestones within the same document. Worker wait time overlaps page load. Keep ordinary `pin` output free of timing data. In simulations, vary when the fields appear independently of parser completion and change the document or revoke ownership between samples.

The [receipt integration tests](../tests/receipts.integration.mjs) use the built CLI, native host, driver and injected script with a simulated document. They cover Studio links, canonical YouTube starts, scope cleanup, Pin detail and editor values, and selecting a disclosure switch. The [receipt unit tests](../tests/receipt.test.mjs) also simulate saving and reopening a dialog, disabled children, stale labels, overlays and rollbacks. These tests cannot establish server persistence.

With a disposable paired host and a read-only profile lock, check that `profiles`, `installation` and `doctor` still detect the connection. Denied access to the key or socket should yield `access_denied`. Stop the host and expect `offline`. If a sandbox reports either code, recheck only `doctor` for the same profile in an authorized local environment. Never replay an action that may have reached the page.

For a connection limit check, set `maxClients` to one with `maxTasks` at zero. Keep a `wait` pending on a task that needs approval. Verify that a second ordinary command cannot start, while `status` and `stop` still work. Once the wait exits, check that a new ordinary command succeeds. Also check that a saved task limit survives an upgrade and that lowering either limit leaves existing work intact.

For a universal ZIP use the two Apple target libraries. Rust’s local documentation supplies the standard library notices in the archive.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
rustup component add rust-docs
npm run package -- --universal
npm run verify:package -- --universal
lipo -archs dist/tabnip
codesign --verify --strict --all-architectures dist/tabnip
(cd dist && shasum -a 256 -c SHA256SUMS)
```

For both local and public builds, verify that the two ZIPs in `SHA256SUMS` match the downloads. Extract the standalone Chrome ZIP, check for `manifest.json` at the root and compare all its files with `dist/extension/`. See [packaging and distribution](release.md) for public release checks.

The script requests reproducible linking, remaps local paths and normalizes archive timestamps. Use the same Xcode, Rust toolchain, SDK, npm lock and build options for comparisons. Rebuild in another directory and compare the ZIPs with `cmp`. Byte identity across different toolchains is not guaranteed.

The script checks the CLI version, code signature, ZIP structure and absence of local build paths. Ad hoc signing does not identify the developer. Verify checksums against a trusted channel. Do not distribute local test results, browser profiles or the entire dist directory. Publish only reviewed archives and their matching checksums.

## Mac app setup

Use a disposable Mac account and Chrome profile for manual checks. Get permission before starting Chrome.

1. Export the extension to a fresh folder and verify that exporting again preserves it. Load the verified folder in Chrome. Check the ID in **Connection** against the popup. Test both selecting a folder and pasting an ID.
2. Register the extension, click **Connect** in the popup and verify the Mac app shows a pending confirmation. Test cancellation, expiration and a stale response, then click **Confirm pairing** on a fresh request in Chrome. Verify that a new profile runs HTTP and HTTPS tasks automatically. Switch to individual approval, disconnect and reconnect. The paired profile should need no new confirmation and should keep the individual approval choice.
3. With a profile online, verify that changing the registration fails. Disconnect all profiles. Cancel a change and confirm nothing changed. Check a stale original ID and a foreign registration. Then switch to a verified second copy and confirm that only its ID can connect. Check that it needs pairing and starts without the previous automatic grant. Switch back and verify the original pairing still works.
4. Verify that **Reset Pairing** refuses a connected profile. After disconnecting, confirm that resetting one test profile leaves the other profile’s credentials intact.

## Mac app visibility

The icon tests exercise all four combinations in a temporary preferences domain. They also verify the two template image sizes, symmetry and transparent eyes. On a Mac, check these behaviors in the packaged app.

1. Toggle **Show in Dock** with the window open. The window must stay reachable. Turn **Show in menu bar** on. Click the cat once with the window open, minimized and closed. Expect a single manager window each time, without an intermediate menu.
2. Verify **Quit Tabnip** at the bottom right of both **Connection** and **Settings**, including ⌘Q. Quit, reopen and verify the saved combination. Hide both icons and close the window. Confirm that the manager exits. Launch it from Applications and restore the original choices.
3. Verify that changing visibility, closing and relaunching the manager leave existing Chrome sessions and tasks intact. Check that the manager never polls while the window is closed.

## Codex chat card

`npm test` covers the MCP protocol, task binding, action labels, progress counts, visibility changes, connection recovery and stale buttons. Check that previews cannot accept a handoff and the client receives no URLs, page text, images, input values or native credentials.

`npm run test:bridge` runs the [start-to-card tests](../tests/card.integration.mjs) with an actual CLI, host and card server, a simulated Chrome peer and no command shortcut. Check that `progressCard.arguments` selects the original task even when a second profile comes online. Failed starts, mismatched IDs and unrelated replies must never suggest a card. Repeat with `TABNIP_PACKAGE=1` after packaging.

With permission to run isolated Chrome for Testing, build the extension and native helper. Run `TABNIP_ISOLATED_TEST=1 TABNIP_LANGUAGE=zh node tests/card.e2e.mjs` and repeat with `TABNIP_LANGUAGE=en`. Set `TABNIP_PACKAGE=1` to use the packaged helper and card. The fixture uses a temporary profile, local test page and local MCP Apps host. Only the fixture host saves screenshots for documentation.

1. Cancel and then confirm pairing. The English test starts automatically. The Chinese test switches to individual review and checks that preview and takeover stay hidden during approval. Verify step 2 of a three-step batch in the same inline card. Test widths from 280 to 960 pixels. Verify that the action stays visible and that the host follows height notifications. Check recent activity and repeat grouping. The widget must never request another display mode.
2. Request sign-in and confirmation in separate rounds. Reject synthetic clicks. An explicit **Take over** must bring the correct tab to the foreground. Return in the Chrome popup and verify the original task resumes and the window minimizes. Then click **Preview** and verify that the correct tab appears, the control round stays the same and the next read succeeds.
3. Keep a second task running in the English test. Verify that only the final finish closes the window. Keep a tab with `stop`, finish its last peer and start a new task. Verify that the window ID stays the same and the stopped tab stays open and inaccessible to the agent. Add an unrelated tab and check that another start does not create a second window. Test disconnect confirmation, saved preferences and preservation of unrelated tabs.
4. Keep the card mounted after the first task ends. Start two more tasks in that chat and another in a different chat. The original card should expand automatically at two tasks and show only the three numbered rows from this chat. Check that the ended task has no button, the waiting task offers **Take over** and the running task offers **Preview**. Verify the selected tab, return control in Chrome after takeover and confirm that the other tasks keep running. Finish the last task and check automatic collapse, manual review and preservation of a manually folded list.

Check **Settings → General → Minimize the window on return** in a disposable Chrome profile. It defaults to on. Turn it off and save during a takeover. The next return should keep the window open. Check persistence after reload and verify that both settings still enforce tab and origin checks, protect other takeovers and honor the independent `autoCloseWindow` preference on finish.

Report the real chat client separately. Follow the [card guide](tabnip-card.md#english) with approved disposable tasks. Ask for two independent reads without mentioning cards. In a client with a conversation ID, verify one `tabnip_card_show` call before the first read and one inline card containing both tasks. Check that no side panel opens. Finish both tasks, confirm the list collapses and click its arrow to review it. Record any host tool log separately. Without a conversation ID, expect one card per task. Check that scrolling leaves the tasks alone and **Preview** keeps the selected task running. When a handoff is pending, check that **Take over** replaces **Preview** for that task. Wait for **Return** and `running` before checking the result.

## Optional browser fixture

Use the shared `browser` helper returned by [environment()](../tests/native.mjs) for tests, screenshots and benchmarks. It supplies a fresh home directory, a dedicated profile and explicit `--use-mock-keychain` and `--password-store=basic` flags. The helper checks both arguments on the disposable browser before the first test. A temporary home alone does not isolate macOS Keychain. If a keychain dialog appears, stop the test process. Never reset the system keychain for a browser test.

Only run with the operator’s permission to start a **headless Chrome for Testing** instance. The test uses a temporary macOS home and profile with a local Playwright pipe. It never attaches to your normal browser. The default tests and CI skip this step. Obtain the corresponding test browser with `npx playwright install chromium` if it is missing. The CLI and extension themselves have no Playwright dependency.

Build the package first. Keep the same extension build for the tests below.

```sh
TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 TABNIP_MANIFEST_ONLY=1 npm run test:chrome
TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 TABNIP_LOOPS=30 npm run test:chrome
TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 TABNIP_LANGUAGE=en TABNIP_DARK=1 TABNIP_AUTO_TEST=1 npm run test:chrome
TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 TABNIP_BACKGROUND_SECONDS=120 TABNIP_AUTO_TEST=1 TABNIP_LOOPS=30 npm run test:chrome
```

1. The smoke test loads `dist/extension` with the unchanged manifest. It reloads the extension before pairing to verify first-run defaults and after opting out to verify that individual approval persists. It checks the required `debugger` permission, HTTP and HTTPS host permissions, matching package versions, real pairing and manual window preparation. It closes the window and verifies that only a new task recreates it, minimized and unfocused. The task can still be declined before navigation. Advanced settings must show 10 seconds for result checks and 1,000 for writes and approval waits. All three maxima are 1,000. The path-specific extension ID is recorded in `dist/test-results/unpacked-id.txt`. Registration in this test uses a temporary home.
2. All fixtures keep production host permissions and intercept site traffic locally. Check that a fresh profile starts HTTP and HTTPS tasks without a prompt. Switch to individual review in the disposable profile and verify the explicit approval flow.
3. A second tab creates a synthetic sign-in using localStorage. Tests verify that an approved page sees it, that page headers are unchanged, that the daily page keeps its URL and scroll position and that waiting for manual input does not restore the task window.
4. The test exercises an ignored DOM click requiring trusted input, manual takeover, acknowledgment, compact batches, duplicate detection, return to the same standby window and explicit release. It rejects background creation or focus on the task window during the repeated automated phase.
5. The README read-only flow runs against the reserved site, after interactive tasks. The test starts a wait before approval, checks that an early read is refused and verifies that the previous task’s write access cannot carry over.
6. Each run restores the actual standby window and opens Settings in the regular window. Verify that the wordmark opens the dashboard and the gear opens General directly. Check keyboard focus without a box around the selected tab. Test both minimization paths, unchanged tab and window IDs, opening Settings again without a duplicate, live CPU and memory samples, pausing metrics in another tab and retaining a muted preference. Notification delivery is stubbed to avoid real desktop alerts.
7. With `TABNIP_AUTO_TEST=1`, enable automatic tasks once and verify the HTTP + HTTPS default, including explicit ports and repeated HTTP starts. DNS resolution is blocked and fixture requests are served locally. Two reserved hosts must start without prompts. Verify that blocked requests fail only in the task tab, personal tabs still work and path keywords do not trigger another approval prompt. Reload from Chrome’s extension manager with Developer mode enabled **in this disposable profile only**. Check stored preferences, blocked domains and reuse of the original empty window. After recovery, start an HTTP task on a custom port and verify it runs without approval in that same window. Then replace the standby with a fixture tab. Cancel the recovery prompt once, confirm it on the next request and verify that the original tab, window IDs and settings survive. The next task must run automatically. This does not exercise a real user’s permission sheet.
8. The automatic scenario also starts three groups concurrently without a prepared window, checks independent form edits, switches tabs while reusing a control reference, checks the animated and reduced-motion states, verifies click targets and layout, takes over two groups independently and tests finish and stop separately. Check that both concurrency limits default to `0` (no limit). Set the task limit to nine, fill all nine slots and verify the tenth start returns `busy`. Submit a same-origin GET search, follow a paginated link, finish the groups concurrently and restore the default task limit.
9. Screenshots, synthetic CLI output and timing samples go under `dist/test-results`. The latest run replaces the token sample. Results vary across systems. Repeated runs use the nearest-rank percentile. The handoff clock starts before dispatching the popup click and ends when the CLI returns running. It excludes any external agent or model.

[Widget checks](../tests/widgets.mjs) exercise an asynchronous model-backed expression field, a synthetic xterm.js screen, a consumed helper input, separate Enter, duplicate rejection, local canvas recognition, a delayed accessibility tree and ambiguous sessions. There is no shell connection or live service. The [unit tests](../tests/widgets.test.mjs) also cover CodeMirror, Monaco and Ace structures, changing accounts, hidden text, partial documents and a lost focus or rolled-back edit. Run the [watch checks](../tests/watch.mjs) with `TABNIP_AUTO_TEST=1` to exercise manual clicks on native dialogs and popovers containing frames, keyboard input, a real browser click and hover while watching.

The full individual-approval run includes [pointer checks](../tests/pointer.mjs). Verify a standalone hover over an SVG `+` and a batch hover over a named icon. Only a trusted mouse entry should reveal the menu. Check that the tree item receives one click on its inner label and each mouse operation attaches and detaches once on the right task tab. Ordinary reads and unobstructed plain button clicks should leave the debugger unused. Test a partly covered control with a safe visible point, a direct `click TASK REF ID --cdp` and a batch `["click", LABEL, "cdp"]`. Check `inputMode` and automatic `fallback` on each relevant result. A timeout must not generate another click. Check the next explicit click on that same control separately. The manifest-only run skips interactive checks.

The [dialog and frame checks](../tests/frame-dialog.mjs) use a local draft with a rich-text editor and a modal that loads a second same-origin frame asynchronously. Verify the title, multiline input, preview, insertion and return to the editor. Check that typing in an empty paragraph preserves its protected sibling and that a second fill cannot replace the mixed content. Include a focused overlay with a stale ARIA flag, a separate backdrop and a genuinely hidden child. Check that old references expire on frame reload and that cross-origin and sandboxed content stays excluded.

The last command closes the popup after approval and leaves the minimized task idle for two minutes before running a five-step batch and reading the controls. It asserts that the popup stays closed and that the task window stays minimized. The test itself never locks or unlocks the Mac. To check screen lock separately, lock the Mac during this interval and record the actual lock state at the time the batch runs. Keep sleep and screen lock distinct.

Verify a same-origin form navigation with `click` followed by `expect`. Chrome can return a null result for a top-level verification script when the old document goes away. Check that the driver discards that result, checks permissions again and observes the new document without a second click. For a redirect to another origin, check that `status TASK` reports `paused` with reason `scope` and further reads fail.

Run `TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 npm run test:background` for the [three-tab regression](../tests/background.e2e.mjs). It uses the linked CLI to alternate and overlap observations, form edits and local asynchronous save checks. Check the activation log, separate references, pointer restoration, preview and takeover, including a target that moves before press. A headless renderer may report multiple visible pages. Check Chrome's selected tab independently.

For a manual tab selection check, start two tasks in the minimized window. Verify that each new blank tab is selected before navigation and that alternating reads and writes leave the selected tab and window unchanged. Repeat while watching or controlling a different task and confirm that its tab stays selected. Use a local page that renders only when visible. If it returns `hidden_page`, preview it once the window is free and read the same task again. Compare with a visible blank page (`empty_page`) and a document still loading (`loading`). Check that all three tasks remain running and no write repeats.

Headless verification has limits. Before a public release, manually check installation and update warnings, restricted site access, desktop focus, Mission Control, reduced motion, VoiceOver and both processor architectures on devices you control. Use separate profiles and disposable pages. Do not assume browser-level prompts can be suppressed.

### Operation recovery

Run `TABNIP_ISOLATED_TEST=1 TABNIP_PACKAGE=1 npm run test:recovery` with the same disposable HOME. The [recovery fixture](../tests/recovery.e2e.mjs) pairs an isolated profile and uses the installed CLI link. It exercises a delayed label, a covered control, a delayed field update, navigation, automatic window preparation and a one-pixel image mismatch. Counters must show zero page interactions for a local image comparison, and one write for each authorized publish scenario.

The [attachment fixtures](../tests/media-surfaces.mjs) use intercepted routes and a synthetic 1000 × 1500 PNG. Compare an image, a CSS object URL and a decoded image in the same preview. Check that an opaque URL stays unavailable and no comparison makes a new request. Reopen a draft, inspect its design dialog and reject two independent primary images. A text quota must allow verification, a real transfer must stay protected and a late completion must resolve on the original task. Count one selection and zero submissions per upload fixture.

Check both direct and batch clicks. A new action ID must not repeat a confirmed write. For a modal, keep the original dialog open throughout two observations of the independent list. Change the account, port and row count to confirm that the reservation survives mismatches. Ordinary finish must preserve unknown work. An explicit close must retain the unresolved category on a repeated query, spare an unrelated tab and close the task window only when empty and enabled. These fixtures are synthetic. They never post to an external service.

### Repeated stability checks

With the same isolated setup, run the [browser scenarios](../tests/stability.mjs) for multiple rounds. Sample output and the assertions behind it are in the [stability matrix](stability.md).

```sh
TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 TABNIP_STABILITY_LOOPS=10 npm run test:chrome
node perf/bench/stability.mjs
```

Each round holds one navigation open, closes it twice, verifies every other tab, fills and reopens an autosaved draft, rejects an upload and a rolled-back change, switches accounts in a single-page app and observes two synthetic submissions. One receipt arrives after timeout. Never retry the click. Check the exact number of accepted and rejected operations, the action counters and the active task count. Do not use live accounts, real uploads or test posts in these scenarios.

Once per run, the X profile fixture withholds the editor for 10 seconds. Verify that the **Post** link times out with no pending submission, then read, navigate and close the owned tab. Each round also checks an empty editor and two consumed file selections. Studio must provide a fresh completion notice and a unique new video link. X must show a removal control and a decoded [portrait test clip](../tests/fixtures/portrait.webm). The clip contains 16.5 seconds of black frames at 1080 × 1920, generated with `ffmpeg -f lavfi -i color=c=black:s=1080x1920:r=2:d=16.5 -c:v libvpx-vp9 -threads 2 -speed 5 -an portrait.webm`. Verify that `--resume` sends no more input events and that only a separate publication check reports `submitted`.

The anonymous editor in `draftEvents` must reject an unrelated account check before dispatching a POST. After a confirmed submission, remove the notification and try a different action ID on the unchanged editor. Verify that the only recorded event is the original submission.

## Performance

After `npm run build` and `cargo build --locked`, run `node perf/bench/focused.mjs` for [CLI response sizes](../perf/bench/README.md#focused-reads).

After `npm run build`, run `node perf/bench/dashboard.mjs` for an offline worker benchmark. Add `--max` to measure the highest supported history capacity. It uses synthetic events, 10,000 blocked domains and 200 history records. It checks that closed views schedule no dashboard work, that read bursts use one visible flush and that recording steps performs no persistent write before a task ends. The timings include JavaScript execution and JSON serialization. They exclude browser rendering and disk I/O.

The dashboard regression tests in `npm test` use the packaged modules with synthetic storage, ports and tabs. Verify the top-level options page in the installed extension as well. Scroll from eight live groups through 200 history rows and check that the sidebar stays fixed. Filter history without changing the live list. Switch settings tabs, check the dialog height, then scroll and search a long blocked list. Verify that selections survive scrolling and batch removals need confirmation on save. Check the empty state, preview without a control-round change, and pause sampling by switching away.

The [local extension benchmark](../perf/bench/README.md) measures the popup and task workflow for a single packaged build. It requires the same explicit permission and isolation as the browser fixture.

```sh
IDLE_SECONDS=600 npm run bench
TABNIP_PACKAGE=1 IDLE_SECONDS=600 node tests/performance.mjs
```

The two commands are alternatives for a release build or the packaged executable. They measure 100 synthetic return/acknowledge exchanges and the native host’s CPU time and resident memory when idle. Chrome and model time are excluded. This is not a measurement of battery power.

For output size, use the serialized JSON of each item in `single` in `dist/test-results/token-test.json` and compare their summed token counts with the separate `batched` result using the same tokenizer. The latter uses known labels and a filtered final read. Count `snapshot` separately if discovery is needed. Include inputs and tool framing when estimating a complete session.

## Security checks

Use OSV Scanner 2.8.1 and Gitleaks 8.30.1 or compatible releases. The first two commands contact upstream services with dependency information. Gitleaks operates on local files. Run the source scan in a clean checkout without build trees.

```sh
npm audit --audit-level=low
osv-scanner scan source --all-vulns --no-resolve --lockfile Cargo.lock --lockfile package-lock.json
gitleaks dir --redact=100 --no-banner .
gitleaks dir --redact=100 --no-banner --max-archive-depth=1 dist
```

Review the actual archive, permissions and state transitions even if every check passes.

## 中文验证要点

本机验证可按[常规检查](#standard-checks)和[安全检查](#security-checks)中的命令执行。提交合并请求或推送到 `master` 时，GitHub Actions 会自动运行 macOS 构建和安全扫描。在 GitHub 选择 **Actions → CI → Run workflow** 也可以手动启动。工作流不会发布安装包或访问真实账号。

真实故障先用隔离用例复现失败，再修复和回归。用 `TABNIP_STABILITY_LOOPS` 控制每次浏览器测试的轮数，按[稳定性验收表](stability.md)检查动作次数、回读、清理、阶段耗时和错误码。真实网站只做获得授权且无副作用的检查，结果单独记录。

在已配对的临时环境里，把配置锁设为只读，确认 `profiles`、`installation` 和 `doctor` 仍可识别连接。无权读取配对文件或连接本机通信接口时应返回 `access_denied`。停止主机后应返回 `offline`。沙箱内遇到这两种结果，只在获准的本机环境对同一配置复核 `doctor`，不重发可能已执行的操作。

单元测试覆盖组件协议、任务绑定、步骤计数、隐藏和恢复、短暂掉线和过期按钮。确认预览不能触发接管，组件不会收到网址、网页内容、输入值、图片或本机凭据。

`npm run test:bridge` 用真实的命令行、本机程序和卡片服务连接模拟扩展。即使没有快捷命令，第二个配置在卡片显示前上线，`progressCard.arguments` 仍应指向原任务。启动失败、编号不匹配或其他命令的结果都不应触发卡片。打包后用 `TABNIP_PACKAGE=1 node --test tests/*.integration.mjs` 复验。

常规测试不打开浏览器。仅在获准运行独立测试浏览器时，才执行上面的可选实测。各模式使用原始权限清单。先检查安装时仅声明的 HTTP 和 HTTPS 网站权限，确认全新配置配对后首次访问两种协议直接运行。用测试配置切换逐次审批，再验证保存自动执行范围后多次访问带端口的测试页无需再次授权。重新加载测试只在临时配置打开开发者模式，所有测试站点由本地模拟。实测不接触日常浏览器。每次运行前先检查工作目录和构建产物，确认扩展已声明 `debugger` 权限，未声明历史、Cookie 或全局注入权限。

在 `draftEvents` 中单独检查旧列表刷新、单图和普通站点。Studio 有成功弹窗时只允许一次列表 GET 和一次发布点击。核对同尺寸换图不会通过，Pinterest 延迟恢复的预览能读到素材编号和固有尺寸，普通端口与自定义端口不会串稿。逐项检查文件选择、提交和关闭次数。

`pin-pixels` 比对 1000 × 1500 的原图和预览，草稿已保存时仍要等上传完成提示。`studio-finished-checks` 先读到检查进度 21%，再连续核对两次原视频、私享保存及检查通过。`x-ready-caption` 核对带文件名的「已備妥」、可解码竖屏视频和屏幕下方的移除按钮，页面不能发生滚动。三项各选择一次文件，均无发布操作。

用同一张 32 × 32 PNG 跑 `image-labels-A`、`B`、`C`。一次选择后清空文件框，只改变预览、编辑和移除控件中的文件名。三组都应返回 `attached`，发布次数为零。故意写错文件名时任务须保持打开。`pin-design` 核对中英文预览、三个图层按钮和弹窗后的表单隔离。`saved-pin` 刷新后依次换素材、换草稿，只有原素材和原稿的回执可以解除保护。

没有稿件编号的编辑器还要核对两种情况。用途不明的 POST 表单配上无关账号检查时，表单提交次数必须为零。核实发布后移除提示，再换操作编号点击同一按钮，实际发布次数必须仍为一次。

逐次审批模式的完整实测包含[鼠标操作](../tests/pointer.mjs)。核对 SVG 加号、带标题的图标和只在浏览器鼠标移入时展开的菜单。悬停不应产生点击，树项内部的文字只收到一次点击。每次鼠标操作都应只连接对应标签页一次并立即断开，普通读取和无遮挡的普通按钮点击不应连接调试器。检查控件中心被挡但仍有安全点击位置、单步 `click TASK REF ID --cdp` 和批次 `["click", LABEL, "cdp"]` 的返回值，核对 `inputMode` 及自动切换时的 `fallback`。确认超时不会额外点击，再单独验证对原控件发起的新点击。只读任务拒绝悬停。仅检查清单时跳过交互场景。

获准运行独立 Chrome for Testing 后，构建扩展和本机程序，运行 `TABNIP_ISOLATED_TEST=1 TABNIP_LANGUAGE=zh node tests/card.e2e.mjs`，再改成 `TABNIP_LANGUAGE=en`。加上 `TABNIP_PACKAGE=1` 可验证包内程序和组件。测试使用临时配置、本机示例页和模拟客户端。

检查取消和确认配对。英文用例默认自动执行，中文用例切换至逐次审批并检查待批时隐藏「预览」和「接管」。用同一张会话卡片核对三步批次的第二步。在 280 至 960 像素的不同宽度下检查文字、按钮、列表和滚动。资源和初始化只声明 `inline`，卡片向会话报告内容高度。展开最近操作，核对连续动作的步号。

分别发起登录和确认交接。脚本触发的点击应被忽略。用户点击「接管」后，只有对应任务页切到前台。在 Chrome 交还后，原任务恢复 `running`，窗口重新最小化。再点「预览」，确认对应标签页切到前台，控制轮次不变，助手下一次读取成功。英文用例保留另一个并行任务。核对最后一项完成后关闭空窗、保存偏好、取消断开、拒绝过期确认、清理旧版遗留的多个待命窗口及保留普通窗口。用 `stop` 保留一个标签，结束其余任务后再发起新任务，检查窗口编号不变，保留页仍在且助手不能访问。加入无关标签后，再次发起任务也不能开第二个窗口。

在临时 Chrome 配置里确认「设置 → 常用设置 → 交还后最小化窗口」默认开启。接管期间关闭并保存，本次交还时窗口应保持展开。重新加载后检查保存结果。开关两种状态下都应校验标签和来源、保留其他接管任务的窗口，任务完成时仍按独立的 `autoCloseWindow` 设置处理。

首个任务结束后保持原卡可见。在同一对话再启动两项任务，在另一对话启动一项。核对原卡在第二项加入时自动展开，只出现本对话的三项任务，编号保持不变。已结束的任务没有按钮，待接管的任务显示「接管」，运行中的任务显示「预览」。在 Chrome 核对前台标签页并在接管后交还，确认其他任务继续运行。核对最后一项任务结束后自动收起，重新展开可回看。手动收起后，刷新和同组新任务保留用户选择。

实际对话显示需要单独验证。按[进度卡片指南](tabnip-card.md#简体中文)发起两项获准的临时只读任务，不提卡片。客户端提供对话标识时，核对仅在首次读取前调用一次 `tabnip_card_show`，会话里的一张卡片容纳两项任务，右侧不会自动打开。结束两项任务后，检查自动收起并点开回看。单独记录客户端保留的工具日志。没有对话标识时，每项任务单独显示。滚动对话不影响网页，点「预览」后任务继续执行。需要交接时，该任务的「预览」换成「接管」。用户交还且原任务恢复 `running` 后，助手再核对结果。

[弹窗与内嵌页面测试](../tests/frame-dialog.mjs)使用本地草稿，正文是富文本编辑器，模态弹窗异步加载另一个同源内嵌页面。核对标题、多行输入、预览、插入和返回编辑器的结果。确认唯一空段落可以写入，受保护的相邻组件保持原样，第二次填写不会覆盖已有混合内容。还要核对错误标记为隐藏的活动浮层、独立遮罩和真正隐藏的子元素。确认内嵌页面重新加载后旧引用失效，跨域和启用了沙箱的内容始终不可读。

用 `click` 和 `expect` 检查同源表单跳转。旧文档销毁时，Chrome 有时会给顶层核对脚本返回空结果。确认程序丢弃该结果，重新检查权限并读取新文档，点击只发送一次。若页面跳到另一来源，`status TASK` 应显示 `paused` 和原因 `scope`，后续读取应失败。

运行 `TABNIP_PACKAGE=1 TABNIP_ISOLATED_TEST=1 npm run test:background`。检查三个隔离任务交替和并行读写、异步保存、引用失效、鼠标操作后恢复选择和接管保护。无头 Chrome 可能把多个标签都标为可见，要单独核对标签选中记录。

在最小化的任务窗口里依次启动两个任务，确认导航前分别选中各自的空标签。交替读写并核对结果，确认普通读写不切换当前标签，窗口仍在后台。用一个仅在页面可见时渲染的本地示例验证 `hidden_page`。等没有其他预览或接管时，点「预览」再读原任务。另用可见空白页验证 `empty_page`，用尚未就绪的文档验证 `loading`。三种结果都应保持任务运行，不重复写入。

展开窗口并连续切换标签，确认已有控件引用仍可使用，当前运行页有蓝光，其他页面没有。开启减少动态效果，检查蓝边静止。接管一个组时，确认该页蓝光消失，任务拒绝读写和关闭，其他两组能继续写入并读回结果。此时新建和结束另一个任务，确认前台标签没有变化。交还后原来的等待命令应收到回执，重发过的写动作不会再次执行。测试窗口里加入无关标签后，关闭命令必须失败。正式发布前还要在独立设备上核对系统授权弹窗、真实桌面焦点和 Intel 运行效果。
