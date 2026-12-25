# Security policy

## Reporting a problem

Please use the repository’s **Security → Report a vulnerability** option when available. If private reporting is unavailable, ask a maintainer for a private channel without posting the details publicly. Never post real account data, pairing codes, authentication files, task grants or captures from personal pages.

Provide the affected version, macOS and Chrome versions, whether a task was approved and the smallest reproduction using a local fixture. Describe the expected ownership and the observed behavior. This developer preview has no supported older release line. Security changes target the current development tree.

## Trust boundaries

- The CLI and the paired extension run in the same local account. Another process able to read that account’s private data is outside the isolation boundary. Use a dedicated OS account if the agent itself is untrusted.
- The native host verifies its registration, extension origin and local socket peer. It uses per-profile pairing, bounded native messages, private files, one exclusive profile lock and a separate random grant per task. No network listener is exposed. Never run as root.
- The packaged toolbar controls manual takeover and return. Only the top-level Settings page can change automation, notifications or blocked domains. Individual approval is the default. A trusted click and a confirmed [optional HTTPS host grant](https://developer.chrome.com/docs/extensions/reference/api/permissions) can enable automatic tasks for a paired profile. Any program with this account’s pairing credentials can then start tasks on signed-in sites. Turn it off if you need to review each task.
- The worker binds page actions to a verified window, inert anchor, task tab, exact origin and a specific top-level document. A restored standby window cannot execute until minimized again. Recovery inspects extension-owned standby documents and rejects shared, grouped, pinned or incognito tabs. It never restores a live task’s write access automatically.
- Unexpected changes suspend access. Manual control clears the preview and the current observation. A return must be acknowledged before reading resumes. An operation already sent to a site may still complete. A timeout does not establish that it failed.
- Batch input is a bounded list of commands. There is no script evaluation, cookie access API or arbitrary HTTP client. Before acting, the driver checks exact labels, supported control types, visibility and current ownership. Neither a label nor an expected string proves the business effect of an action.
- Direct permissions are `nativeMessaging`, `scripting`, `storage`, `notifications` and `declarativeNetRequest`. Generic reminders are enabled by default. The optional `https://*/*` grant covers HTTPS sites. Chrome grants access by host and scheme. The driver enforces a narrower origin and tab policy. A malicious replacement build with the same permissions could behave differently. Review updates and revoke unused site permissions.
- The manual blocklist is checked before navigation and page access. A [temporary network rule](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) restricts requests to listed destinations and subdomains only for the task tab. The list cannot isolate all cross-site data, independent workers or server-side requests. Close sensitive accounts or use another profile if you need stronger separation.
- Site content is untrusted. Normal browser sessions, storage, network requests, downloads, dialogs and navigation remain subject to site and Chrome behavior. Redaction is best effort. A page can display personal information, use misleading labels or trigger effects from ordinary events. Do not use this preview on sensitive sites.

See [Privacy](PRIVACY.md), [Testing](docs/testing.md) and the [Chrome native messaging guide](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

## 中文

请通过仓库 Security 页的私密漏洞报告入口提交问题。若尚未启用，请先向维护者索取私密联系方式。公开讨论中不要发利用细节、配对码、凭据、真实网页截图或账号数据。报告请写明版本、批准了什么、当时由谁控制页面，并用模拟数据说明预期和实际结果。

本地同一系统用户下的进程可能读取同一批文件。请只在可信账号、可信网站及可信 Agent 下使用。批准操作意味着站点可能收到真实请求，最小化并不会隔离站点数据。操作后的确认只能核对页面文字。即使过滤了常见敏感内容，也不要把密钥或密码交给 CLI。出现异常时，先在插件中停止任务并撤销权限，再检查动作是否已经生效。

自动执行默认关闭。开启后，拿得到本机配对凭据的程序可以发起已登录网站的任务。禁止名单只限制任务和 Chrome 归属于任务标签的网络请求。列表里的域名也不会自动从其他网页的正文中消失。需要严格隔离时，建议使用单独的 Chrome 配置。重新展开待命窗口会暂停待命，只有收起并核实原待命页后才可复用。
