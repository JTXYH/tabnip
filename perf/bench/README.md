# Local extension benchmark

This is an opt-in macOS test for one packaged build. Use the pinned Playwright with a disposable, headless Chrome for Testing profile only after the operator explicitly permits it. The default tests do not start a browser.

```sh
npm ci --ignore-scripts
npm run package -- --universal
DMT_ISOLATED_TEST=1 node perf/bench/measure.mjs local dist
```

The last argument must contain a matching `extension/` and `drivemytab`. Results and screenshots go to `dist/bench/local/`. Do not commit temporary profiles, messages, screenshots or host credentials. The test uses only synthetic data. Each run installs a temporary native host, grants one reserved fixture origin and adds timing code to a separate extension copy. The distributable stays unchanged.

The adapter follows the huashu-flash defaults with 10 fresh profiles at 1440×900, CPU 1, a 30-second timeout and a 500 ms settling period. Playwright intercepts all HTTP with a simulated 20 ms Fast 4G delay plus upload at 3 Mbps and download at 4 Mbps. Extension assets and local socket traffic are measured without simulating a network. Startup and human interaction are separate from command timing. The 1024-wide screenshot run is excluded from percentiles.

The tool checks that the first click produces a pairing code, every expected operation occurs once, manual access blocks automation, control returns to the waiting client, and normalized output matches the synthetic fixture. The report contains interpolated p50, p75 and p95 values. A first connection includes fresh installation overhead. It does not predict latency for an already paired profile.
