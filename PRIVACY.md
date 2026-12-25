# Privacy · 隐私说明

## 简体中文

DriveMyTab 的 CLI 和扩展在本机工作，没有自有云服务、广告、分析 SDK 或遥测。网页仍会正常连接它的服务器。使用什么 Agent、它收到的内容是否发往远端，取决于你选择的服务和配置。

- 你批准网站和本次任务后，只有登记过的任务标签允许注入本地隔离脚本。Chrome 的站点授权范围按主机匹配，可跨任务保留。插件额外按任务、精确来源、窗口、标签和当前文档检查。可从右上角设置撤销站点权限。
- `read` 会向调用方返回限长可见文本、控件名称、选项、临时编号及状态。`snapshot` 和 `batch` 可以减少返回内容。输入框现有值、密码框和隐藏表单默认不采集。脱敏规则有局限，正文、选项、地址路径和任务摘要仍可能包含个人或商业信息。请勿批准敏感页面或传入机密。已登录窗口会共享同一 Chrome 配置的站点状态。
- 预览只显示大致位置、动作类别和状态。人工接管后暂停页面读写。插件不录屏、不采集系统鼠标、不记录人工输入。通知需要单独开启，正文不含任务名、网址或输入值。
- Chrome 本地存储保存随机配置标识、配对凭据、连接偏好和语言。Chrome 会话存储保存当前任务授权、摘要、站点、控制轮次、动作编号和待命窗口标识。它们不经 Chrome 同步。页面片段和预览只保留在运行时内存中。主动结束或超时后清除当前任务状态。
- 本机程序在 `~/Library/Application Support/DriveMyTab` 保存程序、锁、通信套接字、配对文件和每任务的短期凭据。成功收尾后 CLI 删除凭据。异常中断的残留凭据会在下次启动任务时过期清理。卸载会删除本工具的登记和已识别状态。Chrome 插件数据通过移除插件清除。终端历史、Agent 对话记录和浏览器历史不属于本工具的清理范围。
- 同一系统账号下的其他进程可能拥有同样的文件访问权。只在可信账号中使用。首次授权前，请确认发起请求的 Agent 和目标站点。

## English

The extension and CLI run locally, with no DriveMyTab cloud service, analytics, advertising or telemetry. Sites still use their own networks. Your selected agent may retain or transmit returned data according to its settings.

Only approved task tabs may run packaged, isolated scripts. Chrome host permissions can outlive a task. The driver additionally checks the exact origin, task, window, tab and document. Revoke individual site access in settings. A shared profile also shares site state.

Results can include bounded visible text, control labels, options, temporary references and status. Existing input values, password fields and hidden forms are excluded by default. Redaction is best effort. Text, options, summaries and paths can still contain sensitive information. Never submit secrets or approve sensitive sites. The preview uses control geometry and action types. Manual control suspends automated reads and writes. There is no screen recording, system input capture or logging of manual text. Generic notifications are opt-in.

Chrome local storage holds a random profile ID, pairing proof, language and connection preference. Session storage holds current grants, task summary, site, action IDs, ownership state and standby identity. There is no Chrome sync. Page fragments and previews are transient. Finish, stop and expiry clear task state.

The local program stores the executable, locks, sockets, pairing files and short-lived grants under `~/Library/Application Support/DriveMyTab`. Completed tasks remove their CLI grants. Stale credentials from interrupted clients are pruned on a later start. Uninstall removes known files. Remove the extension separately to clear its local data. Chrome history, shell history and agent transcripts are under your control. Other programs running under the same OS account may be able to access your files.
