# Privacy · 隐私说明

## 简体中文

DriveMyTab 的 CLI 和扩展在本机工作，没有自有云服务、广告、分析 SDK 或遥测。网页仍会正常连接它的服务器。使用什么 Agent、它收到的内容是否发往远端，取决于你选择的服务和配置。

- 默认逐次确认任务。只有你在设置中开启「自动执行任务」并授予所有 HTTPS 网站访问权后，已配对的 Agent 才能在新任务里直接读取已登录页面，或用 `--interact` 操作网页。插件仍会核对任务、精确来源、窗口、标签和当前文档。它不会向日常标签注入脚本。关闭自动执行会停止当前任务并请求撤销整批权限。可在 Chrome 扩展详情里检查其他授权。
- 「禁止访问的网站」只保存你添加的域名，网址中的路径和参数不会写入。限制涵盖子域名。插件拒绝为这些网站启动任务，且只对指定任务标签设置临时拦截规则。名单不发送给 CLI，尝试访问时会返回禁止状态。它不能隔离由其他标签、网站后台或第三方服务器发出的请求。
- `read` 会向调用方返回限长可见文本、控件名称、选项、临时编号及状态。`snapshot` 和 `batch` 可以减少返回内容。输入框现有值、密码框和隐藏表单默认不采集。脱敏规则有局限，正文、选项、地址路径和任务摘要仍可能包含个人或商业信息。请勿批准敏感页面或传入机密。已登录窗口会共享同一 Chrome 配置的站点状态。
- 预览只显示大致位置、动作类别和状态。人工接管后暂停页面读写。插件不录屏、不采集系统鼠标、不记录人工输入。通知默认开启，可随时关闭。提醒不含任务名、网址或输入值。
- 设置页可见时，每 3 秒读取本机通信进程自己的 CPU 时间、常驻内存和 CLI 连接数。扩展另显示自身存储大小、任务状态、受管标签数、成功处理的页面命令数和最近耗时。没有历史性能日志，也不读取其他进程。
- Chrome 本地存储保存随机配置标识、配对凭据、连接偏好、语言、自动执行授权、通知偏好和禁止访问的域名。Chrome 会话存储保存当前任务授权、摘要、站点、控制轮次、动作编号和待命窗口标识。它们不经 Chrome 同步。页面片段和预览只保留在运行时内存中。主动结束或超时后清除当前任务状态。
- 本机程序在 `~/Library/Application Support/DriveMyTab` 保存程序、锁、通信套接字、配对文件和每任务的短期凭据。成功收尾后 CLI 删除凭据。异常中断的残留凭据会在下次启动任务时过期清理。卸载会删除本工具的登记和已识别状态。Chrome 插件数据通过移除插件清除。终端历史、Agent 对话记录和浏览器历史不属于本工具的清理范围。
- 同一系统账号下的其他进程可能拥有同样的文件访问权。只在可信账号中使用。首次授权前，请确认发起请求的 Agent 和目标站点。

## English

The extension and CLI run locally, with no DriveMyTab cloud service, analytics, advertising or telemetry. Sites still use their own networks. Your selected agent may retain or transmit returned data according to its settings.

By default, you review each task. If you enable automatic tasks and grant access to all HTTPS sites, your paired agent can read signed-in pages and interact with them using `--interact`. Only approved task tabs may run packaged, isolated scripts. The driver checks the exact origin, task, window, tab and document. Turning automatic tasks off stops the task and requests removal of the broad permission. Review any remaining host grants in Chrome’s extension details.

Settings stores only the domains you add, including their subdomains in the policy. Paths and queries are discarded. Blocked destinations cannot start tasks. A temporary network rule covers requests attributed to the task tab. This does not isolate other tabs, independent site workers or server-side requests. The CLI can receive a refusal for a specific destination. It cannot retrieve the list.

Results can include bounded visible text, control labels, options, temporary references and status. Existing input values, password fields and hidden forms are excluded by default. Redaction is best effort. Text, options, summaries and paths can still contain sensitive information. Never submit secrets or approve sensitive sites. The preview uses control geometry and action types. Manual control suspends automated reads and writes. There is no screen recording, system input capture or logging of manual text. Generic reminders are on by default and can be disabled.

While visible, Settings requests the native host’s own CPU time, resident memory and CLI connection count every three seconds. Extension activity includes its storage size, task state, managed tabs, successful page command count and most recent duration. No resource history is stored or other process inspected.

Chrome local storage holds a random profile ID, pairing proof, language, connection preference, automatic access choice, notification preference and blocked domains. Session storage holds current grants, task summary, site, action IDs, ownership state and standby identity. There is no Chrome sync. Page fragments and previews are transient. Finish, stop and expiry clear task state.

The local program stores the executable, locks, sockets, pairing files and short-lived grants under `~/Library/Application Support/DriveMyTab`. Completed tasks remove their CLI grants. Stale credentials from interrupted clients are pruned on a later start. Uninstall removes known files. Remove the extension separately to clear its local data. Chrome history, shell history and agent transcripts are under your control. Other programs running under the same OS account may be able to access your files.
