# Tabnip benchmarks

[Project overview](../../README.md) · [中文说明](../../README.zh-CN.md) · [Build and test](../../docs/testing.md) · [Past measurements (中文)](../报告.md)

Choose the benchmark that covers the code you changed. All benchmarks use synthetic data and exclude model inference time.

| Benchmark | What it measures | Starts a browser |
| --- | --- | --- |
| [Focused reads](#focused-reads) | CLI response size and command count for long lists | No |
| [Dashboard worker](#dashboard-worker) | Domain lookups, activity updates and history serialization | No |
| [Native host](#native-host) | Local handoff acknowledgments, idle CPU time and resident memory | No |
| [Operation outcomes](#operation-outcomes) | CLI latency, usable page, field readback, observed save, errors and state transitions | Yes, opt-in |
| [Extension workflow](#extension-workflow) | Popup readiness, approval, page operations and return of control | Yes, opt-in |

Run commands from the root of [JTXYH/tabnip](https://github.com/JTXYH/tabnip) on macOS. Use Node.js 22.14 or later. The native host and packaged extension also require Rust 1.88 or later and Xcode Command Line Tools.

```sh
npm ci --ignore-scripts
```

## Focused reads

```sh
npm run build
cargo build --locked
node perf/bench/focused.mjs
```

The [benchmark](focused.mjs) starts a temporary native host and uses a simulated page with 55 ordinary buttons, an export button, a hidden file input and 720 text snippets. It checks the requested value before comparing UTF-8 JSON bytes and read counts. A label-only snapshot has no usable reference. Compare the `button` row when a later click needs a reference.

The `briefRefs` row compares `tabnip refs TASK` and `tabnip --brief refs TASK` for the same 40 controls. The benchmark checks each label, role, fresh reference and pagination marker. Byte savings and token savings can differ.

Add `--samples` to include the synthetic `full` and `focused` response arrays for offline token counting. Encode each response separately as compact JSON and add the counts per array. The temporary task and reference IDs can vary across runs. See [measurements and limitations](../focused-reads.md).

## Dashboard worker

```sh
npm run build
node perf/bench/dashboard.mjs
```

The [worker benchmark](dashboard.mjs) uses eight active tasks, 10,000 blocked domains and 200 history records. It checks that a closed dashboard requests no updates and that read events trigger no storage writes before a task finishes.

Pass `--max` to `node perf/bench/dashboard.mjs` to use the configurable storage ceilings (1,000 records with 100 steps each). The default run uses the product defaults.

The JSON on stdout reports p50 and p95 in milliseconds **per batch** after 20 warm-up iterations. A lookup or activity batch contains 1,000 operations. A serialization batch covers all 200 summaries. Rendering, browser messaging and disk I/O are excluded.

## Native host

```sh
IDLE_SECONDS=60 npm run bench
```

The command builds the release binary, then runs the [host benchmark](../../tests/performance.mjs) with a simulated extension in a temporary home directory. It needs local Unix socket access. The first JSON line gives the p50, p95 and maximum time in milliseconds for 100 return-and-acknowledge exchanges. The second gives cumulative CPU seconds and resident memory in KiB before and after the idle interval. Subtract the two CPU readings to get idle CPU time.

To measure an existing packaged binary, use `TABNIP_PACKAGE=1 IDLE_SECONDS=60 node tests/performance.mjs`. Both commands accept an idle interval of 1–3,600 seconds.

## Operation outcomes

After a packaged build, follow the [isolated browser instructions](../../docs/testing.md#optional-browser-fixture). The shared test launcher uses a disposable HOME, a fresh profile and a mock keychain.

```sh
TABNIP_ISOLATED_TEST=1 TABNIP_PACKAGE=1 TABNIP_STABILITY_LOOPS=10 npm run test:chrome
node perf/bench/stability.mjs dist/test-results/stability.json
```

The JSON holds per-operation timing, state and error codes, without URLs, account names, field values or task grants. The next run overwrites it. The [summary](stability.mjs) checks round counts, negative cases and expected transitions before reporting nearest-rank p50, p95 and maximum milliseconds. Use the same test account fixture, build and machine for comparisons. The [measurement notes](../../docs/stability.md) separate the simulated save from the time it takes the CLI to observe it.

Each run waits 10 seconds once for a missing editor after a **Post** link click. Each round also opens an empty editor and checks a recovered Studio upload, an X draft attachment and a delayed publication receipt. The browser suite validates the summary on every run. It counts attachments verified during the initial file selection separately from uploads and submissions confirmed on resume. Trying to resume an already confirmed attachment returns `stale`. The fixture checks that no recovery sends another file or click. The separate `draftEvents` array records one-off draft, image and duplicate checks, including late video receipts on Studio and X and a full-size Pin pixel comparison. These do not enter the per-round timing or recovery counts.

Run `TABNIP_ISOLATED_TEST=1 TABNIP_PACKAGE=1 npm run test:recovery` separately for delayed control binding, edit rollback protection, image comparison, publication evidence across tabs, duplicate prevention and task-window recovery. It uses a fresh paired profile with synthetic data. It does not change the timing sample or the summary schema.

## Extension workflow

The benchmark uses the [shared test launcher](../../tests/native.mjs) with a temporary home, a dedicated browser profile and a mock keychain. The launcher checks the effective credential-store flags before measuring. If macOS prompts for a keychain, cancel the prompt and stop the test browser. Keep the system keychain unchanged.

**Only run this benchmark with explicit permission to launch headless Chrome for Testing.** The [workflow benchmark](measure.mjs) uses Playwright with a disposable profile and a temporary native host. It adds timing probes to a separate extension copy and keeps the original site permissions. The packaged extension stays unchanged.

```sh
npm run package
npx playwright install chromium  # Only if the matching test browser is missing
TABNIP_ISOLATED_TEST=1 node perf/bench/measure.mjs local dist
```

Use a fresh run label in place of `local` for each comparison. Labels accept 1–32 ASCII letters, digits, underscores or hyphens. The optional last argument defaults to `dist` and must contain a matching `extension/` and `tabnip`. For a universal build, replace the first command with the [universal packaging steps](../../docs/testing.md#standard-checks).

Each run verifies pairing, the expected control list, one query click per batch, blocked reads during manual control and a successful return to the waiting CLI. It also checks the normalized output against a fixed reference.

### Read the results

Open `dist/bench/local/result.json` after a successful run. Under `results.A`, `rows` contains the individual samples and `summary` contains interpolated p50, p75 and p95 values. The `extension` and `cli` fields give sizes in bytes. Popup images are in `dist/bench/local/screenshots/`.

| Timing field | Interval in milliseconds |
| --- | --- |
| `ready` | Popup navigation to the later of first contentful paint and a frame with the Connect button enabled |
| `connect` | First Connect click to the visible confirmation button in a fresh profile |
| `firstResult` | Approval click through completion of the first five-step batch |
| `batch` / `largeBatch` | Fill, select, click, check and read on the loaded page, then on the page with 1,400 extra text blocks |
| `handoff` | Return click to the original waiting CLI reporting `running` |

The benchmark follows the [local test plan](../BRIEF.md) with ten fresh profiles and 1440 × 900 windows, without CPU throttling. It allows 30 seconds for browser launch and waits 500 ms after popup readiness before collecting metrics. An extra 1024 × 740 run checks layout and is excluded from the percentiles.

Playwright serves the fixture locally with a simulated 20 ms delay, 3 Mbps upload and 4 Mbps download. Extension resources and local sockets run at native speed. Browser startup, real site traffic, permission prompts and human decision time fall outside the measurements. For comparisons, keep hardware, toolchain, browser version and build options consistent. Keep temporary profiles, messages, screenshots and host credentials out of commits.
