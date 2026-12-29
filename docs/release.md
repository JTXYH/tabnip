# Tabnip packaging and distribution

## What each artifact is for

| File in `dist/` | Intended use |
| --- | --- |
| `Tabnip-<version>-macos-universal.zip` | Move Tabnip.app to Applications. The archive also includes the CLI, extension folder, user guides, agent guide, build mode and notices. |
| `Tabnip-<version>-chrome.zip` | Extract to a stable directory and load unpacked in Chrome. The manifest sits at the archive root. |
| `SHA256SUMS` | Verify both ZIPs against checksums from a trusted release channel. |

The universal ZIP and `Tabnip.app/Contents/Resources/` both contain the [English](../AI_INSTALL.md) and [Simplified Chinese](../AI_INSTALL.zh-CN.md) AI setup guides. Each README directs assistants to one guide. Routine browsing uses [SKILL.md](../skills/tabnip/SKILL.md).

Local builds and public releases produce the same two ZIPs. For local testing of [trusted extension code](https://developer.chrome.com/docs/extensions/how-to/distribute), verify the Chrome ZIP and extract it. In `chrome://extensions`, enable Developer mode, click **Load unpacked** and select the directory containing `manifest.json`. The universal ZIP includes the same files under `extension/`. Use just one copy and keep the path stable. Register only the ID shown in the installed popup. The native host accepts one exact origin. A future Chrome Web Store release will need its own publisher review.

## Build locally

Use a clean checkout on macOS with Xcode, Node 22.14+ and Rust 1.88+. The app runs on macOS 13+. Build away from a directory Chrome currently loads. Run the [standard and security checks](testing.md) before packaging.

```sh
npm ci --ignore-scripts
rustup target add aarch64-apple-darwin x86_64-apple-darwin
rustup component add rust-docs
npm run package -- --universal
npm run verify:package -- --universal
(cd dist && shasum -a 256 -c SHA256SUMS)
TABNIP_PACKAGE=1 node --test tests/*.integration.mjs
```

Check `BUILD.json` for the architecture, distribution mode and Chrome ZIP hash. Verification compares the extracted ZIP byte for byte with the extension build and both bundled copies. The ZIP itself contains no local signing identity.

Run local checks in a clean environment without publisher credentials. The default local build uses an ad hoc macOS signature. It does not identify a publisher.

## Public distribution

1. Confirm version alignment across Cargo, npm, the manifest, docs and app. The pre-release guard currently pins 0.0.1. Update that guard as part of the first approved public version change. Keep the [project license](../LICENSE) and all third-party notices intact. This project uses a source-available license.
2. Review permissions, the complete source diff and generated package. Run dependency audits and secret scans in [testing.md](testing.md). Exercise first install, update, conflicts, disconnect, uninstall and offline behavior on disposable accounts. Check screenshots, both architectures, task isolation, timeouts, large histories and idle resource use.
3. Set `TABNIP_SIGNING_IDENTITY` to an installed Developer ID Application identity and `TABNIP_NOTARY_PROFILE` to a notarytool Keychain profile. Do not put passwords or private key material into the repository or command arguments.
4. Only with authorization for an Apple upload, run `npm run release`. The release path rejects missing macOS signing details. It signs the helper and universal app with hardened runtime and secure timestamps, submits the package to [Apple for notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution), staples the ticket and checks Gatekeeper. If any command fails, discard that output and investigate before release.
5. Verify the final extracted product with `npm run verify:package -- --release`, repeat the packaged integration tests and scan the resulting artifacts. Verify `SHA256SUMS` against the downloaded copies. Check the app on a clean Mac and test an unpacked update from the verified Chrome ZIP. Attach only the two ZIPs and `SHA256SUMS` to an authorized release. Publication and future Chrome Web Store submissions are separate decisions. The build does not perform either action.

## Update and removal

For an installed profile, finish tasks and disconnect before updating. Keep the old package until a smoke test succeeds. Use the exact existing extension path and ID for a development update. Reconnect and check `tabnip doctor`, `tabnip installation`, site restrictions and task defaults. Never overwrite another publisher’s registration or delete an unrelated command. See [Install and uninstall](../INSTALL.md) for the user-facing steps.
