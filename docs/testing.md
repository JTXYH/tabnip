# Build and test

Run commands from the project root on macOS. Use Xcode Command Line Tools, Node.js 22.14 or newer and Rust 1.88 or newer with rustfmt and clippy. Node 24 is used in CI. Rust and npm dependencies are locked. The extension ships local CSS and SVGs, with no JS framework or browser test runner in the runtime.

## Standard checks

```sh
npm ci --ignore-scripts
npm run format:check
npm run check
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
npm test
npm run test:bridge
npm run package
(cd dist && shasum -a 256 -c SHA256SUMS)
```

The standard suite uses a mock Chrome API, local DOM fixtures and a real host process with a synthetic native messaging peer in a disposable home directory. It never starts Chrome. Keep the temporary paths short for Darwin sockets. The CLI test needs local Unix socket permissions.

For a universal ZIP use the two Apple target libraries. Rust’s local documentation supplies the standard library notices in the archive.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
rustup component add rust-docs
npm run package -- --universal
lipo -archs dist/drivemytab
codesign --verify --strict --all-architectures dist/drivemytab
(cd dist && shasum -a 256 -c SHA256SUMS)
```

The script requests reproducible linking, remaps local paths and normalizes archive timestamps. Use the same Xcode, Rust toolchain, SDK, npm lock and build options for comparisons. Rebuild in another directory and compare the ZIPs with `cmp`. Byte identity across different toolchains is not guaranteed.

The script checks the CLI version, code signature, ZIP structure and absence of local build paths. Ad hoc signing does not identify the developer. Verify checksums against a trusted channel. Do not distribute local test results, browser profiles or the entire dist directory. Publish only reviewed archives and their matching checksums.

## Optional browser fixture

Only run with the operator’s permission to start a **headless Chrome for Testing** instance. The test uses a temporary macOS home and profile with a local Playwright pipe. It never attaches to your normal browser. The default tests and CI skip this step. Obtain the corresponding test browser with `npx playwright install chromium` if it is missing. The CLI and extension themselves have no Playwright dependency.

Build the package first. Keep the same extension build for the tests below.

```sh
DMT_PACKAGE=1 DMT_ISOLATED_TEST=1 DMT_MANIFEST_ONLY=1 npm run test:chrome
DMT_PACKAGE=1 DMT_ISOLATED_TEST=1 DMT_LOOPS=30 npm run test:chrome
DMT_PACKAGE=1 DMT_ISOLATED_TEST=1 DMT_LANGUAGE=en DMT_DARK=1 DMT_AUTO_TEST=1 npm run test:chrome
DMT_PACKAGE=1 DMT_ISOLATED_TEST=1 DMT_BACKGROUND_SECONDS=120 DMT_AUTO_TEST=1 DMT_LOOPS=30 npm run test:chrome
```

1. The smoke test loads `dist/extension` with the unchanged manifest. It checks empty host grants, matching package versions, real pairing, explicit window preparation and declining a task before navigation. The path-specific extension ID is recorded in `dist/test-results/unpacked-id.txt`. Registration in this test uses a temporary home.
2. Without `DMT_AUTO_TEST`, the full test adds only `https://catalog.test/*` to the temporary copy’s host permissions, simulating a previously approved site. All web content is intercepted locally. The production manifest stays unchanged. This cannot validate the operating system’s permission prompt.
3. A second tab creates a synthetic sign-in using localStorage. Tests verify that an approved page sees it, that page headers are unchanged, that the daily page keeps its URL and scroll position and that waiting for manual input does not restore the task window.
4. The test exercises an ignored DOM click requiring trusted input, manual takeover, acknowledgment, compact batches, duplicate detection, return to the same standby window and explicit release. It rejects background creation or focus on the task window during the repeated automated phase.
5. The README read-only flow runs against the reserved site, after interactive tasks. The test starts a wait before approval, checks that an early read is refused and verifies that the previous task’s write access cannot carry over.
6. Each run restores the actual standby window and opens Settings in the regular window. Test both minimization paths, unchanged tab and window IDs, opening Settings again without a duplicate, live CPU and memory samples, pausing metrics in another tab and retaining a muted preference. Notification delivery is stubbed to avoid real desktop alerts.
7. With `DMT_AUTO_TEST=1`, a temporary copy receives an HTTPS wildcard grant. DNS resolution is blocked and fixture requests are served locally. Two reserved hosts must start without prompts. Verify that blocked requests fail only in the task tab, personal tabs still work and a sensitive path waits for a human. Reload from Chrome’s extension manager with Developer mode enabled **in this disposable profile only**. Check stored preferences, blocked domains and reuse of the original empty window. This does not exercise a real user’s permission sheet.
8. Screenshots, synthetic CLI output and timing samples go under `dist/test-results`. The latest run replaces the token sample. Results vary across systems. Repeated runs use the nearest-rank percentile. The handoff clock starts before dispatching the popup click and ends when the CLI returns running. It excludes any external agent or model.

The last command closes the popup after approval and leaves the minimized task idle for two minutes before running a five-step batch and reading the controls. It asserts that the popup stays closed and that the task window stays minimized. The test itself never locks or unlocks the Mac. To check screen lock separately, lock the Mac during this interval and record the actual lock state at the time the batch runs. Keep sleep and screen lock distinct.

Headless verification has limits. Before a public release, manually check the first site permission sheet, desktop focus, Mission Control, reduced motion, VoiceOver and both processor architectures on devices you control. Use separate profiles and disposable pages. Do not assume browser-level prompts can be suppressed.

## Performance

The [local extension benchmark](../perf/bench/README.md) measures the popup and task workflow for a single packaged build. It requires the same explicit permission and isolation as the browser fixture.

```sh
IDLE_SECONDS=600 npm run bench
DMT_PACKAGE=1 IDLE_SECONDS=600 node tests/performance.mjs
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

Review the actual archive, permissions and state transitions even if every check passes. CI scans the current source tree on pushes and pull requests. It does not publish artifacts or test real accounts.

## 中文验证要点

常规测试不打开浏览器。仅在获准运行独立测试浏览器时，才执行上面的可选实测。原始权限清单单独测试。普通回归只给临时副本预授模拟站点，自动模式在临时副本中模拟已批准全部 HTTPS 网站的状态。重新加载测试只在临时配置打开开发者模式，所有测试站点由本地模拟。实测不接触日常浏览器。每次运行前先检查工作目录和构建产物，确认扩展没有调试、历史、Cookie 或全局注入权限。

检查人工接管时应确认网页读取立即停止，交还后原来的等待命令收到回执，重发过的写动作不会再次执行。测试窗口里加入无关标签后，关闭命令必须失败。正式发布前还要在独立设备上核对系统授权弹窗、真实桌面焦点和 Intel 运行效果。
