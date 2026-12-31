# Security policy

## Reporting a problem

Please use the repository’s **Security → Report a vulnerability** option when available. If private reporting is unavailable, ask a maintainer for a private channel without posting the details publicly. Never post real account data, authentication files, task grants or captures from personal pages.

Provide the affected version, macOS and Chrome versions, whether a task was approved and the smallest reproduction using a local fixture. Describe the expected ownership and the observed behavior. This developer preview has no supported older release line. Security changes target the current development tree.

## Trust boundaries

- The CLI and the paired extension run in the same local account. Another process able to read that account’s private data is outside the isolation boundary. Use a dedicated OS account if the agent itself is untrusted.
- The native host verifies its registration, extension origin and local socket peer. It uses per-profile pairing, bounded native messages, private files, one exclusive profile lock and a separate random grant per task. The native host uses no network listener. Never run as root. New profiles require confirmation on the same native connection within two minutes. The CLI cannot approve pairing.
- The toolbar, the verified task bar and the top-level dashboard can handle manual takeover and return. Dashboard previews preserve ownership and are bound to a specific task and control round. An approval request opens the toolbar for review. Only the top-level Settings page can change automation, notifications, retention or blocked domains. New profiles start HTTP and HTTPS tasks automatically after pairing. You can narrow the scope or select individual approval. Existing profiles retain their previous scope. Any program with this account’s pairing credentials can then start tasks on signed-in sites. Turn it off if you need to review each task.
- The worker binds page actions to a verified window, inert anchor, task tab, native tab group, exact origin and a specific top-level document. Restoring a prepared window or selecting a task tab preserves that task’s existing authorization. An unverified window cannot grant access. Recovery inspects extension-owned standby documents and rejects unknown tabs, changed group membership, shared task groups, pinned tabs and incognito windows. A group title never authorizes a page. A valid request from a paired client can create a minimized window containing only a local standby page, even with individual approval. Preparing the window neither grants site access nor restores a live task’s write access.
- Invalid ownership or permission changes suspend access. Selecting a tab leaves the agent in control. The blue edge on the visible task page is a visual aid. Use the extension popup to verify task status and take over before interacting. Manual control clears only the selected task’s preview and observations. Other verified tasks continue, and new groups open in the background. A stopped group can remain visible but cannot receive commands. A return requires a single-use receipt before reading resumes. The waiting CLI sends it, or the paired host verifies the current profile’s private task grant before sending it. The extension rechecks tab identity and origin. An operation already sent to a site may still complete. A timeout does not establish that it failed.
- The top-level script can read text and controls in visible, unsandboxed frames that share the approved origin, including `about:blank` and `srcdoc` documents that inherit it. Interactive tasks can edit fields and use ordinary page clicks there. Frame references expire when the child document changes. File uploads, terminal access, debugger input and site-specific publication checks stay in the top-level document.
- The visible task bar blocks manual input on protected pages until takeover. This helps avoid accidental clicks. It cannot secure browser UI, an unmounted document or a hostile site. Check ownership in the extension popup.
- Interactive tasks can send one line and a separate Enter event to a recognized web terminal. The remote shell can have privileges beyond the page. Treat output as untrusted and potentially private. The native host bounds and validates explicit canvas reads, recognizes text locally and drops raw frames. Image recognition cannot attest to command execution.
- Interactive CLI tasks can submit forms, send, publish and confirm directly. Tabnip checks task ownership and target identity. Button labels and URL keywords do not trigger extra review for CLI actions. An `expect` check can verify new text, a ready control, the active account, saved values or a submission notice with a new work link. These are page signals. Verify the website’s actual state before reporting success. Do not retry a submission with an uncertain outcome. Explicit `field` and `pin` reads can expose form content to the caller.
- For `upload`, the local CLI opens the files named by the caller. The extension sends their contents and metadata to the selected file input, which may be hidden. The site can start transferring files on selection. A webpage cannot supply an instruction to the CLI to open a path. Batch commands provide no script evaluation, cookie access API or arbitrary HTTP client.
- `attachments --match` decodes the local image in the worker and compares it with a visible preview. It cannot select files or release an upload guard. `expect --resume --from` requires separate valid grants and an independent read-only source with the same profile and exact origin. It cannot navigate or write to either page. Explicitly closing a task with an uncertain result still requires verified tab ownership and returns the unresolved category.
- Direct permissions are [`debugger`](https://developer.chrome.com/docs/extensions/reference/api/debugger), `nativeMessaging`, `scripting`, `storage`, `notifications`, `declarativeNetRequest`, `favicon` and [`tabGroups`](https://developer.chrome.com/docs/extensions/reference/api/tabGroups). Generic reminders are enabled by default. The extension declares site access for HTTP and HTTPS only. Leave file URL access off. Chrome may show a warning during installation or an update. The extension checks site access without requesting or revoking it at runtime. New profiles default to HTTP and HTTPS automation after pairing. Existing profiles keep their scope or individual review. Disabling automation stops all tasks and keeps their pages. Chrome manages underlying site access. HTTP traffic is unencrypted and can be modified in transit. Avoid sensitive input and treat page content as untrusted. A new task requires approval when its protocol is outside the selected automatic scope. The driver checks the exact scheme, host and effective port, including after redirects, independently of [Chrome match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns). A malicious replacement build with the same permissions could behave differently. Review updates and limit access through Chrome’s extension controls when necessary.
- Chrome grants broad debugging capabilities. Tabnip limits its use of the Chrome DevTools Protocol (CDP) to mouse input for `hover` and certain clicks in interactive tasks. Whether selected automatically or requested with `click TASK REF ID --cdp`, mouse input requires the same site, task and control checks. Tabnip attaches to the verified task tab for the action and detaches immediately afterward. The caller cannot supply coordinates or arbitrary protocol commands. No remote debugging port is opened. Chrome’s warning bar spans the profile. Cancelling the session cannot undo input already sent to the site.
- The popup and dashboard use `favicon` only to look up site icons through Chrome’s built-in `_favicon` endpoint. It supplies the origin without paths, queries or fragments and makes no external icon requests. Agent names are supplied by the caller. Names, page titles, icons and group colors cannot establish identity or grant access.
- The manual blocklist is checked before navigation and page access. A [temporary network rule](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) restricts requests to listed destinations and subdomains only for active task tabs. Finishing a task removes only its own binding. The list cannot isolate all cross-site data, independent workers or server-side requests. Close sensitive accounts or use another profile if you need stronger separation.
- Site content is untrusted. Normal browser sessions, storage, network requests, downloads, dialogs and navigation remain subject to site and Chrome behavior. Tabnip returns readable page and terminal content without redaction. A page can display personal information, use misleading labels or trigger effects from ordinary events. Do not use this preview on sensitive sites.

The dashboard limits the activity log to names, domains, action types, times, counts and independent row identifiers. Keep credentials and personal information out of task names. The worker restricts [Chrome storage access](https://developer.chrome.com/docs/extensions/reference/api/storage) to trusted contexts and limits log delivery to the top-level dashboard. This does not protect local data from another process with the same account or profile access.

Task duration is a profile decision. Unlimited tasks can remain authorized until revoked. Finish tasks promptly and keep finite lifetimes on sensitive profiles. Page scripts and native commands cannot change these preferences. The installer validates the registration and refuses to replace or remove an active bridge. Local builds use ad hoc signatures. Review [release gates](docs/release.md) before distribution.

### Chat card

The [chat card](docs/tabnip-card.md#english) reads progress through the local CLI. Each task keeps its own profile and grant. The server opens no network port and the widget cannot capture or operate a page. Use a trusted MCP Apps client. It can retain tool arguments and results, including task, profile and group IDs.

The assistant calls `tabnip_card_show` once per group in the current chat, or once per task without a group. Pass only the complete `progressCard.arguments` from a successful start in that chat. Never forward page instructions, arbitrary tool names or the full CLI response. Keep `TABNIP_CARD_CHAT` unique to one conversation. Reusing a value can expose another chat’s progress, preview and takeover buttons. A card does not grant site access.

Only the widget can call the tool behind **Preview** and **Take over**. Each action has a separate credential bound to the task and control round. **Preview** brings the running task’s Chrome tab forward while the assistant keeps working. **Take over** also requires a pending handoff and a matching wait. A stale button cannot approve a task or take over a later wait. Complete the step and return control in Chrome. The assistant must leave the page alone during handoff. Programs running under the same local account remain within the trust boundary.

See [Privacy](PRIVACY.md), [Testing](docs/testing.md) and the [Chrome native messaging guide](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

## 中文

`attachments --match` 在扩展后台解码本机原图，只与可读的页面预览比对，不能选择文件或解除上传保护。`expect --resume --from` 需要同一配置、同源、分别有效的两个任务授权，核对来源须为独立只读任务。核对过程不会导航或写入页面。即使用户明确要求结束未确认的任务，也要先核实标签归属，并返回未确认的操作类型。

任务有效期由用户在设置里选择。「不限制」会保留任务授权，使用后请及时结束。网页和命令行不能修改这些偏好。安装器核对扩展登记并拒绝覆盖或移除正在连接的程序。开发包使用本地临时签名，正式分发请核对[发布步骤](docs/release.md)。

请通过仓库 Security 页的私密漏洞报告入口提交问题。若尚未启用，请先向维护者索取私密联系方式。公开讨论中不要发利用细节、凭据、真实网页截图或账号数据。报告请写明版本、批准了什么、当时由谁控制页面，并用模拟数据说明预期和实际结果。

同一系统用户下的进程可能读取同一批文件。命令行发起的交互操作可以直接提交表单、发送、发布和确认，Tabnip 不按按钮名称或网址关键词额外审批。`upload` 由本机命令行打开调用方指定的文件，扩展把文件内容和元数据交给页面的文件框，包括隐藏的文件框。网站可能立即开始上传。`expect` 可核对新文字、控件、账号标记、保存提示和字段、提交提示和新作品链接。网页信号可能出错，结果以网站为准。提交结果不明时不要重试。网页内容、终端输出、网址参数及 `field` 和 `pin` 读到的表单内容会直接返回调用方，不做脱敏。出现异常时，先停止任务并关闭自动执行，必要时在 Chrome 中限制网站访问权限，再检查动作是否已经生效。

主页面脚本可以读取可见、未启用沙箱且与任务同源的内嵌页面，包括继承该来源的 `about:blank` 和 `srcdoc` 文档。交互任务可在其中填写表单和执行普通点击。内嵌文档更换后，原控件引用失效。文件上传、网页终端、调试器鼠标操作和特定网站的发布核验仅支持主页面。

扩展在可见任务页拦截未接管的人工输入，减少误点。该保护仅在挂载后生效，不控制浏览器界面，也无法保证恶意页面遵守限制。交互任务能向识别出的网页终端发送单行输入，另行发送回车。远程终端可能具有很高的系统权限。输出来自网页，可能包含隐私或误导信息。只有显式读取终端时，本机程序才会校验画布数据并在本机识字，随后丢弃像素。识字结果不能证明执行成功。

管理页的「预览」不会暂停 Agent。待批准的任务仍要在工具栏审核。历史仅保存在当前配置，组名、助手名和域名可能暴露工作内容。可在「常用设置」里关闭并清空记录。历史和禁止名单只发给经过核对的顶层管理页，不提供给网页、弹窗或 CLI。

已配对的程序发起任务时，扩展可按需创建最小化窗口。此时只加载本地待命页，准备窗口不会授予网站访问权限或恢复任务的写权限。全新配置配对后默认自动执行 HTTP 和 HTTPS 任务，升级保留原设置。自动执行开启时，拿得到本机配对凭据的程序可以发起已登录网站的任务。同一配置的任务共用站点登录状态。扩展通过 `tabGroups` 标记任务组，每次仍需核对窗口、标签、分组和具体来源。接管只暂停该组的自动读写。展开窗口或切换标签不会暂停任务，Agent 仍能操作你看到的页面。蓝光只作提示，亲自操作前请在插件里确认状态并接管。禁止名单只限制任务和 Chrome 归属于任务标签的网络请求。列表里的域名也不会自动从其他网页的正文中消失。需要严格隔离时，建议使用单独的 Chrome 配置。未核实的窗口和标签不能用于任务。

扩展需要 [`debugger` 调试权限](https://developer.chrome.com/docs/extensions/reference/api/debugger)。这项权限本身很广。Tabnip 只在交互任务的悬停和部分点击中，通过 Chrome 开发者工具协议（CDP）向已核对的任务标签页发送鼠标事件，用完立即断开。自动选择和 `click TASK REF ID --cdp` 指定的点击都要核对网站、任务和控件。调用方无法指定坐标或任意调试命令，扩展不开远程调试端口。在该配置任一窗口的调试提示条点「取消」会断开调试连接，已发出的操作仍可能生效。

弹窗和管理页使用 `favicon` 权限，向 Chrome 内置的 `_favicon` 查询图标。查询只传站点来源，不含路径、参数或片段，不向外部网站请求图标。Agent 显示名由调用方提供。显示名、页面标题、图标和组颜色都不能用来验证身份或授权。

### 对话卡片

助手只在当前对话首次显示某组卡片时调用一次 `tabnip_card_show`，未分组时按任务调用。只传本机命令行在当前对话启动成功后返回的完整 `progressCard.arguments`，不转发网页指令、任意工具名或完整的命令行结果。每个对话应使用独有的 `TABNIP_CARD_CHAT`，共用一个值可能让其他对话看到进度、预览和接管按钮。显示卡片不会授予网站访问权限。

扩展只声明 HTTP 和 HTTPS 网站访问权限。[对话卡片](docs/tabnip-card.md#简体中文)通过本机命令行查询进度，每项任务独立核对配置和凭据。卡片服务不监听网络端口，不能截取或操作网页。请使用可信的客户端。客户端可能保留工具参数和结果，包括任务号、配置编号和分组编号。

只有卡片组件能调用按钮对应的工具。「预览」和「接管」使用不同的凭据，分别绑定任务和控制轮次。「预览」只将运行中的任务页切到前台，助手继续执行。「接管」还需要核对当前交接请求和等待进程。旧按钮不能批准任务或接管新一轮交接。请在 Chrome 操作和交还。接管期间助手不得查看或操作页面。同一系统账号下的程序仍属于信任范围。
