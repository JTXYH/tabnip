# Security policy

## Reporting a problem

Please use the repository’s **Security → Report a vulnerability** option when available. If private reporting is unavailable, ask a maintainer for a private channel without posting the details publicly. Never post real account data, pairing codes, authentication files, task grants or captures from personal pages.

Provide the affected version, macOS and Chrome versions, whether a task was approved and the smallest reproduction using a local fixture. Describe the expected ownership and the observed behavior. This developer preview has no supported older release line. Security changes target the current development tree.

## Trust boundaries

- The CLI and the paired extension run in the same local account. Another process able to read that account’s private data is outside the isolation boundary. Use a dedicated OS account if the agent itself is untrusted.
- The native host verifies its registration, extension origin and local socket peer. It uses per-profile pairing, bounded native messages, private files, one exclusive profile lock and a separate random grant per task. No network listener is exposed. Never run as root.
- The extension accepts ownership changes only from its packaged toolbar popup. Site permissions are optional, task approval is per use, and notifications are opt-in. The worker binds page actions to a known window, inert anchor, task tab, approved origin and a specific top-level document.
- Unexpected changes suspend access. Manual control clears the preview and the current observation. A return must be acknowledged before reading resumes. An operation already sent to a site may still complete. A timeout does not establish that it failed.
- Batch input is a bounded list of commands. There is no script evaluation, cookie access API or arbitrary HTTP client. Before acting, the driver checks exact labels, supported control types, visibility and current ownership. Neither a label nor an expected string proves the business effect of an action.
- Direct extension permissions are `nativeMessaging`, `scripting` and `storage`. Chrome grants web access by host and scheme. The driver enforces a narrower origin and tab policy. A malicious replacement build with the same permissions could behave differently. Review updates and revoke unused site permissions.
- Site content is untrusted. Normal browser sessions, storage, network requests, downloads, dialogs and navigation remain subject to site and Chrome behavior. Redaction is best effort. A page can display personal information, use misleading labels or trigger effects from ordinary events. Do not use this preview on sensitive sites.

See [Privacy](PRIVACY.md), [Testing](docs/testing.md) and the [Chrome native messaging guide](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

## 中文

请通过仓库 Security 页的私密漏洞报告入口提交问题。若尚未启用，请先向维护者索取私密联系方式。公开讨论中不要发利用细节、配对码、凭据、真实网页截图或账号数据。报告请写明版本、批准了什么、当时由谁控制页面，并用模拟数据说明预期和实际结果。

本地同一系统用户下的进程可能读取同一批文件。请只在可信账号、可信网站及可信 Agent 下使用。批准操作意味着站点可能收到真实请求，最小化并不会隔离站点数据。操作后的确认只能核对页面文字。即使过滤了常见敏感内容，也不要把密钥或密码交给 CLI。出现异常时，先在插件中停止任务并撤销权限，再检查动作是否已经生效。
