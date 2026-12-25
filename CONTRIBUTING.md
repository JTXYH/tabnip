# Contributing

All local builds use `0.0.1` until the first GitHub release. Use the commit or package SHA-256 to identify a particular build. Keep the version check in `scripts/guard.mjs` in sync when preparing that release.

Read [the license](LICENSE), [security boundaries](SECURITY.md) and [test instructions](docs/testing.md) first. Contributions are distributed under the project license. Retain the license and attribution of third-party materials. Include only work you can distribute under these terms.

1. Start with a small reproduction or describe the intended behavior. Use fictional sites, throwaway profiles and sample data.
2. Make an isolated change. Keep protocol documentation, English and Chinese strings and both client implementations aligned.
3. Add a regression test. Exercise cancellation, stale ownership and failure paths for any action that can change a page. Never run a browser fixture against your normal profile.
4. Run formatting, checks, unit and native integration tests. Inspect the source diff, dependency locks and packaged files for private data. Include test results and any remaining gaps.
5. Propose the change with a concise description and relevant screenshots from synthetic pages only. For security issues use private reporting.

Keep runtime permissions small. Changes to permissions, networking, input control, remote code or storage of page data require an explicit design discussion before release.

## 项目结构

| 位置 | 职责 |
| --- | --- |
| `src/` | Rust 命令行、本机通信、消息边界和用户目录。 |
| `extension/src/worker.ts` | 扩展事件与连接。 |
| `extension/src/driver.ts` | 状态、控制权、交还回执和中断。 |
| `extension/src/browser.ts` | 唯一可准备窗口、核验身份和调用 Chrome 脚本的位置。 |
| `extension/src/page.ts` | 可序列化的隔离脚本，受限的读取和控件操作。 |
| `extension/src/batch.ts` | 批量命令检查、执行和返回结果裁剪。 |
| `extension/src/popup.ts`、`preview.ts`、`words.ts` | 插件面板、预览动画和中英文文案。 |
| `extension/static/` | 扩展清单、图标、本地 HTML 和 CSS。 |
| `scripts/`、`tests/` | 编译、打包、检查和测试。 |

请先读许可和安全说明，使用模拟数据复现问题，补齐相关测试，核对中英文界面和权限变化。在提交说明里写清验证范围，别附个人资料或密钥。不要直接修改 `dist` 下生成的文件。
