# Contributing to Tabnip

[English](#english) · [简体中文](#简体中文) · [Code of conduct](CODE_OF_CONDUCT.md)

## English

A minimal example, a clearer error message or a correction to the setup guide is a useful contribution. Read the [source-available license](LICENSE) before contributing. Submit only work you can distribute under those terms and retain third-party notices.

### Before opening an issue

- For a [bug](https://github.com/JTXYH/tabnip/issues/new?template=bug_report.md), give the smallest reproduction, expected and actual results, and versions. During the `0.0.1` preview, identify the exact build with a commit or ZIP checksum.
- For a [feature](https://github.com/JTXYH/tabnip/issues/new?template=feature_request.md), describe what someone needs to do and how they would know it worked. Discuss changes to permissions, networking, page control or data retention before implementation.
- Report vulnerabilities [privately](SECURITY.md#reporting-a-problem). Use synthetic examples throughout. Keep private browsing data, local paths, task grants and pairing files out of reports.

### Make and verify a change

Work in a clean checkout on macOS, separate from any extension directory loaded by Chrome. Use Xcode, Node.js 22.14+ and Rust 1.88+ with rustfmt and Clippy. Run the [local checks](#local-checks) from the project root before submitting a pull request. The [CI workflow](docs/testing.md#standard-checks) uses Node 24 and runs on pull requests, pushes to `master` and manual requests.

| Area | Start with |
| --- | --- |
| CLI, registration and native transport | [Rust sources](src) · [Architecture in Chinese](docs/architecture.md) |
| Extension, permissions and page actions | [Worker](extension/src/worker.ts) · [Task state](extension/src/driver.ts) · [Page](extension/src/page.ts) |
| Mac app and Chrome UI | [Mac app](macos) · [Popup](extension/src/popup.ts) · [Languages](extension/src/words.ts) |
| Progress in chat | [Card service](scripts/tabnip-card) · [Agent guide](skills/tabnip/SKILL.md) · [Integration test](tests/card.integration.mjs) |
| Building, packaging and tests | [Scripts](scripts) · [Test guide](docs/testing.md) · [Distribution](docs/release.md) |

### Local checks

```sh
npm ci --ignore-scripts
npm run format:check
npm run check
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
npm test
npm run test:bridge
```

These checks use local fixtures and do not start Chrome. Browser tests are [separate and opt-in](docs/testing.md#optional-browser-fixture). Use an isolated test profile and a local sample page. If you change the card, check the [approval and handoff flow](docs/testing.md#codex-chat-card) and report real-client observations separately.

### Pull requests

1. For every reported bug, reproduce it in an isolated regression test and see the test fail before editing the implementation. Keep the test and verify it passes after the fix. For page actions cover cancellation, expired control and failure after a click. Leave generated files out of the diff.
2. Update both READMEs. For setup changes keep the [English](AI_INSTALL.md) and [Chinese](AI_INSTALL.zh-CN.md) AI guides in sync. For daily tasks update the [agent guide](skills/tabnip/SKILL.md). Use synthetic screenshots in both languages for visible changes. Keep `0.0.1` until the first release.
3. Summarize the user impact, checks run and any gaps. Review changed permissions, dependency locks and examples for private data. For a packaging change, verify both archives against the [release checklist](docs/release.md).

## 简体中文

一个能复现问题的小例子、一句更清楚的报错或一处安装说明修正都很有用。参与前请读[源码可见许可](LICENSE)和[行为准则](CODE_OF_CONDUCT.md#简体中文)。只提交你有权按项目许可分发的内容，并保留第三方声明。

### 提交反馈前

- [报告问题](https://github.com/JTXYH/tabnip/issues/new?template=bug_report.md)时写清最短复现步骤、预期、实际结果和版本。开发预览版统一使用 `0.0.1`，请另附提交号或安装包摘要以便区分构建。
- [提出建议](https://github.com/JTXYH/tabnip/issues/new?template=feature_request.md)时说明使用场景和验收方式。涉及新增权限、联网、网页控制或数据保留时，先讨论影响。
- 安全问题请按[安全策略](SECURITY.md#中文)私下报告。使用模拟数据，删掉私人网址、本机路径、任务凭据和配对文件。

### 修改与验证

在 macOS 上使用独立的源码副本，避开 Chrome 实际加载的扩展目录。需要 Xcode、Node.js 22.14+、Rust 1.88+、rustfmt 和 Clippy。提交合并请求前，在仓库根目录执行上面的[本地检查](#local-checks)。[远端检查](docs/testing.md#中文验证要点)使用 Node 24，提交合并请求或推送到 `master` 时自动运行，也可以手动启动。

| 内容 | 从这里看起 |
| --- | --- |
| 命令行、登记和本机通信 | [Rust 源码](src) · [运行原理](docs/architecture.md) |
| 扩展、权限和网页操作 | [后台事件](extension/src/worker.ts) · [任务状态](extension/src/driver.ts) · [页面脚本](extension/src/page.ts) |
| Mac 应用和扩展界面 | [Mac 应用](macos) · [弹窗](extension/src/popup.ts) · [中英文文案](extension/src/words.ts) |
| 对话卡片 | [卡片服务](scripts/tabnip-card) · [AI 指南](skills/tabnip/SKILL.md) · [集成测试](tests/card.integration.mjs) |
| 构建、打包与测试 | [脚本](scripts) · [测试指南](docs/testing.md#中文验证要点) · [打包与发布](docs/release.md) |

常规检查使用模拟数据，不启动 Chrome。[浏览器实测](docs/testing.md#中文验证要点)单独运行，须使用获准的隔离配置和本机示例页。修改卡片时，核对等待审批、接管和交还，并单独记录真实对话客户端里的结果。

### 提交合并请求

1. 每个真实故障都先写能复现的隔离回归用例，确认旧实现会失败，再修复源码并保留用例。提交前重跑，别提交构建产物。涉及网页操作时，覆盖取消、控制权过期和点击后失败的情况。
2. 同步两份 README。安装流程改动要同时更新[中文](AI_INSTALL.zh-CN.md)和[英文](AI_INSTALL.md) AI 安装指南。日常操作改动更新[操作指南](skills/tabnip/SKILL.md)。界面变化时用模拟数据更新对应截图。首次发布前保持 `0.0.1`。
3. 写清用户能看到的变化、通过的检查和未验证的部分。核对权限、依赖锁文件和示例中的隐私信息。涉及打包时，按[发布清单](docs/release.md)检查两个压缩包。
