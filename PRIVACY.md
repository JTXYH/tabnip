# Privacy · 隐私说明

## 简体中文

Mac 应用把程序坞和菜单栏的图标开关、连接状态刷新间隔保存在当前用户的本机偏好设置中。应用内卸载会移除这些设置。它们不传给 Chrome 或调用程序。

首次配对时，请在 Chrome 弹窗中确认当前连接。只有本轮连接能确认该请求。请求两分钟后过期，配对信息留在本机。无需输入密码或使用剪贴板。更换扩展 ID 时，本机保留原配对，新扩展不会继承旧扩展的记录、禁止名单或自动执行授权。「重置配对」会删除所选配置的本机配对和任务凭据。

Tabnip 的 CLI 和扩展在本机工作，没有自有云服务、广告、分析 SDK 或遥测。网页仍会正常连接它的服务器。发起任务的客户端可能会保存结果或将结果发往远端，具体取决于服务和配置。

- 扩展只声明 HTTP 和 HTTPS 网站访问权限。文件网址访问可保持关闭。Chrome 可以在安装或更新时提示确认。全新配置配对后默认开启「自动执行任务」。开启期间，持有配对凭据的程序可以在所选范围内直接发起任务、读取已登录页面，带 `--interact` 时还能提交表单、上传文件、发送和发布内容。初始范围为「HTTP + HTTPS」，也可只选一种协议或改为逐次审批。旧配置沿用原范围。插件不会在首次访问时申请新的网站权限。关闭自动执行会停止所有任务并保留页面。需要限制扩展本身的访问权限时，请在 Chrome 的扩展详情中管理。
- 扩展需要 Chrome 的 `debugger` 调试权限。交互任务执行悬停和部分点击时，扩展只连接当前任务标签页，发送鼠标事件后立即断开。用 `--cdp` 指定鼠标点击时也只连接这一次。鼠标位置由扩展根据控件计算，不写入历史。Tabnip 不通过调试连接截屏、读取 Cookie 或监听网络流量。连接期间该配置的所有 Chrome 窗口都会显示调试提示条，点「取消」会结束调试连接。
- 只有已批准的任务标签会运行页面脚本，插件核对任务、精确来源、窗口、标签和当前文档。读取范围包括可见、未启用沙箱且与任务同源的内嵌页面。HTTP 明文传输，请勿处理敏感信息。运行时区分端口，已结束任务的历史只保留主机名，不保留协议和端口。
- 「禁止访问的网站」只保存你添加的域名，网址中的路径和参数不会写入。限制涵盖子域名。插件拒绝为这些网站启动任务，且只对指定任务标签设置临时拦截规则。名单不发送给 CLI，尝试访问时会返回禁止状态。它不能隔离由其他标签、网站后台或第三方服务器发出的请求。
- `read` 会向调用方返回可见文本、控件名称、选项、临时编号及状态。`snapshot`、`batch`、`find` 和 `refs` 可以减少返回内容。搜索词会传给本机程序和扩展，不写入任务历史。普通列表省略输入框现有值和密码框。显式使用 `field` 时会回传当前引用对应的可读内容，包括文本、选项、已提交标签或开关状态。文件控件最多提供数量。网址输入框会返回实际内容，包括查询参数。Tabnip 不对可读内容做脱敏，正文、控件名、选项、表单值、文件名、任务摘要和超时条件都可能包含个人或商业信息。已登录窗口会共享同一 Chrome 配置的站点状态。
- `expect` 超时会附带一次当前页面摘要。标签提交只回传本次请求中已核实的标签。`links` 单独提取当前页上符合规则的公开作品地址，包括可见的只读分享框，移除分享参数，不跟随链接。`media` 返回播放读数和视频尺寸，不返回媒体源地址。以上结果不写入历史。
- 普通读页跳过 xterm.js 终端正文和识别出的代码编辑器正文。显式执行 `field` 可读取允许回读的表达式。显式执行 `terminal` 时，扩展优先读取目标终端文字。仅有画布时，可把该终端文字层的黑白像素交给本机程序，用 macOS Vision 识字。对于 WebGL，最多请求一次该画布的自然重绘。Tabnip 不录屏，不把像素写入文件、发送给命令行或放入历史和对话卡片。命令行直接返回提取到的文字，不做脱敏。输入、输出可能出现在客户端的记录中。
- `pin` 可读取当前稿件的标题、描述、替代文本、保存位置、披露选项和目标网址（含查询参数），以及图片状态、尺寸和素材编号，不返回图片网址。可操作开关的名称和勾选状态也可能出现在控件列表。表单内容可能含有个人信息。回执不写入历史。富文本输入不访问系统剪贴板。
- `upload` 由本机命令行读取指定文件，按块发送给扩展。任务网页的文件框收到文件名、类型、修改时间和内容。扩展不接收本机目录路径。网站可能在选中文件后立即上传。文件路径仍可能出现在终端历史或客户端的命令记录里。
- 比对草稿图片时，命令行只把指定图片分块传给本机扩展，网页不会收到本地文件。隔离环境只把可读预览的尺寸和临时像素摘要交给后台比对。命令行只收到预览类型、尺寸和比对结论等信息。不会额外下载图片或保存图片摘要。
- 上传待核验时，Chrome 会话存储还保留原文档编号、随机视图编号和文件数。文件对象的弱引用、文件名、大小、修改时间、原提示和草稿证据只在该文档的扩展隔离环境中比对，不进入任务存储或历史。对有明确账号标识的空单图草稿，会话存储还保存视图、网址、草稿编号和账号标识组合的摘要。原文档识别出本次新素材后，另存任务、视图和素材编号组合的摘要，用于刷新后核对。原始编号和素材网址不写入任务记录。单图核对在浏览器的隔离环境中逐块比较原图与已加载预览的像素摘要，不另外请求图片，不向后台或命令行发送像素、图片摘要或源地址。恢复核验不会重传文件。显式要求上传完成时，会话还保留这个要求，防止重连后把已附加误判为已上传。 如果只确认了本地附件，会话会保留独立核验要求以及已发现的拒绝或冲突。用于核对文本计数、字段标签和草稿列表控件的原始值及控件关联仅保留在原文档的扩展隔离环境中。
- 弹窗只使用已打开、通过同源校验的任务标签页标题。标题经过过滤和限长，仅保留在内存中，仍可能包含个人信息。等待你登录或由你接管时，插件会隐藏网页标题。弹窗和管理页使用 `favicon` 权限，只把站点来源（协议、主机和端口）传给 Chrome 内置的 `_favicon`，不向外部网站请求图标。
- 弹窗中的小猫图标来自扩展本地资源。网页底部的小猫根据动作类别和任务状态播放本地动画。两处都不截图、不记录网页正文。蓝色边光只在任务运行时显示。底部控制条只在已授权来源的当前可见任务页显示。它在封闭的 Shadow DOM 中展示来源名称、动作类别和批次进度，不含网页正文和输入值。未指定来源名称时，控制条可显示标签组短名。控制条无需新增权限或轮询。人工接管后跳到其他网站时，插件不会在该站注入控制条。
- 底部控制条默认旁观，切换标签不会暂停任务的读写。已保护的任务页在接管前拦截人工点击、输入和滚动，不记录按键内容。点「接管」后，插件清空当前任务的预览，暂停对该页的自动读写，其他组仍可在后台运行。点「交还」后，由等待中的命令确认交还。没有等待命令时，已配对的本机程序会核对该任务的本地凭据并确认。普通接管不会采集画面或人工输入。通知默认开启，可随时关闭。提醒不含任务名、网址或输入值。
- 设置页可见时，默认每 3 秒读取本机通信进程自己的 CPU 时间、常驻内存和 CLI 连接数。扩展另显示自身存储大小、任务状态、受管标签数、成功处理的页面命令数和最近耗时。最近一分钟的性能曲线仅在当前页面内存中生成。切走时停止采样并清除曲线，不读取其他进程。
- 操作历史默认在当前 Chrome 配置的本地存储保留 7 天。进入管理页右上角「设置」的「常用设置」，可选择不记录、保留 1–365 天或清空，点「保存设置」生效。关闭记录或清空会同时丢弃运行中任务已积累的步骤。缩短期限后，超期记录会被删除。
- 任务结束后保存域名、可选的组名和来源名称、结束时间、动作总数、最近若干步的动作类别与时间，以及一枚独立的记录标识。默认最多保存 200 条，每条最近 48 步。「高级设置」支持 1–1,000 条、每条 1–100 步和 1–30 秒的采样间隔。历史不收集网页标题、正文、输入值、完整网址、任务摘要、任务授权或命令参数。域名和自定义名称可能暴露工作内容，不要写入敏感信息。此功能不会读取 Chrome 浏览记录。
- 用于历史记录的运行中步骤只放在后台脚本内存中。异常退出可能导致步骤缺失。按任务结束时间计算期限，到期后不再列出。后台脚本休眠或浏览器关闭时，清理可能推迟至下次启动。历史不会发给 CLI，也不写入同步存储。
- Chrome 标签组优先显示 `--name` 指定的短名。省略时使用 `--agent` 指定的来源名称，两者都省略时使用网站域名。两个名称都只供辨认，不能用来验证身份或授权。Chrome 可能在设备间同步标签组。任务结束时，Tabnip 取消自己创建且能核实的分组，其他设备上的同一分组也可能被移除。请勿在名称中写入敏感信息。
- Chrome 本地存储保存随机配置标识、配对凭据、连接偏好、语言、自动执行授权、通知偏好和禁止访问的域名。Chrome 会话存储按任务保存授权、摘要、可选的来源名称和标签组短名、站点、控制轮次、动作编号、窗口、标签和组编号。扩展不把这些记录写入同步存储。页面片段和预览只保留在运行时内存中。会话存储还记录最近操作的类型、状态、步骤位置和待核验的上传或提交标记，原始核对条件和字段值只在核对期间保留在内存中。提交核验另存原文档和随机视图编号。编辑器提供稳定路径或明确草稿编号、且浏览器支持本地摘要计算时，会按任务保存对应摘要用于防重。核对 YouTube Studio 的视频状态时，扩展按任务保存视频编号的摘要和刷新记录，最多重新加载一次原内容列表。确认公开后，调用方会收到视频编号和可见范围。单次等待超时不清除授权。任务结束或到期后清除授权。为核对重复的 `finish`，会话存储最多保留最近 1,024 个确认关闭的随机任务号，不含授权和标签信息。
- 单文件上传使用当前任务专用的分块摘要。核对独立结果时，会话还保存选择和素材之间的关联摘要、控制轮次和核对状态。核对通过后，分块摘要保留到该任务结束，以拦截同一任务内改名重选。摘要不写入历史，也不用于跨任务识别或证明服务器收到的文件内容。核对不启用网络监听。
- 跨任务核对结果时，两个任务必须属于同一浏览器配置，并且分别获得授权。可见的账号或工作区标识、对象类型和编号只在本机用于核对。会话按任务保留组合摘要。两个页面不会收到对方的授权或内容。若明确要求关闭待核验的任务页，关闭回执和已启用的历史记录还保存未确认的操作类型（上传或提交），不保存文件内容。
- Chrome 本地存储还会保存任务窗口编号，只用于防止重复开窗，不能凭编号获取页面访问权。选择保留页面时，会话存储会保留已停用页的窗口、待命页、标签编号和分组状态，供后续任务核对窗口成员。即使当前任务全部结束，这些标识也可能留到该页移出窗口、关闭或会话结束。
- 本机程序在 `~/Library/Application Support/Tabnip` 保存程序、锁、通信套接字、配对文件和每个任务的凭据。成功收尾后 CLI 删除凭据。任务默认 2 小时到期。选择「不限制」后，在任务结束或授权被撤销前凭据可能一直有效。启动新任务时核对活动列表，只清理已失效的旧凭据。Mac 应用可在 `~/.local/bin` 创建命令链接，卸载时只移除指向本机程序的链接。卸载会删除本工具的登记和已识别状态。Chrome 插件数据通过移除插件清除。终端历史、客户端记录和浏览器历史不属于本工具的清理范围。
- 同一系统账号下的其他进程可能拥有同样的文件访问权。只在可信账号中使用。首次授权前，请确认发起请求的程序和目标站点。

### 对话进度卡片

进度卡片的服务路径保存在客户端设置里，无需填写任务号、配对信息或网页内容。卸载 Mac 应用会保留这些设置。

同一对话的任务共用一张卡片。没有有效的对话标识时，每项任务单独显示。客户端可能显示工具记录并保存调用参数和结果，包括任务号、Chrome 配置编号和可选的随机分组编号。

本机命令行根据 `CODEX_THREAD_ID` 或客户端单独提供的 `TABNIP_CARD_CHAT` 识别对话。不要在多个对话里共用标识。命令行在 `~/Library/Application Support/Tabnip` 的私有 `.cards` 文件中保存对话指纹、随机分组编号、累计任务数和组内序号对应的配置编号及任务号，不写入原始对话标识、任务名称或授权凭据。删除任务凭据时同步移除对应的任务和配置编号。空组保留指纹、组号和计数，方便后续任务沿用原卡。登记新任务时，若其他空组达到 256 个，程序按修改时间从最早的开始清理，直至不足 256 个。卸载时删除已识别的分组文件。

卡片界面按序号显示状态、动作类型、步数、批次进度和交接提示。最近操作最多显示五组，连续同类动作合并显示，只记录动作类型和步数。卡片、预览和接管请求使用临时标识。界面不接收对话标识、分组编号、任务号、配置编号或任务名称。

卡片通过本机标准输入输出通信，不监听网络端口，不接收网页画面、网址、正文、控件或表单输入。「预览」只将标签页切到前台。「接管」会暂停该页的自动读写，直到你在 Chrome 中交还控制权并通过核对。

## English

The Mac app saves Dock and menu bar visibility and the connection refresh interval in local user preferences. The in-app uninstaller removes these preferences. These preferences stay in the Mac app.

Confirm a new connection in the Chrome popup. The request is bound to this connection and expires after two minutes. Pairing stays on this Mac and needs no password or clipboard. Changing the extension ID preserves existing local pairings. The new extension starts with separate history, blocked sites and automatic access settings. **Reset Pairing** deletes the selected profile’s local pairing and task credentials.

The extension and CLI run locally, with no Tabnip cloud service, analytics, advertising or telemetry. Sites still use their own networks. The requesting client may retain or transmit returned data according to its settings.

The extension declares site access for HTTP and HTTPS only. Leave file URL access off. Chrome may ask for confirmation during installation or updates. New profiles run tasks automatically after pairing. With this setting on, any program with the local pairing credentials can start tasks on signed-in sites within the selected scope. Interactive tasks can submit forms, upload files, send messages and publish content. The initial scope covers HTTP and HTTPS. You may select one protocol or choose individual task review. Upgrades preserve the existing automation choice. Tabnip makes no first-visit site permission requests. Turning off automation stops tasks and keeps their tabs. Manage the extension’s site access separately in Chrome.

The extension requires Chrome’s `debugger` permission. For hover and some clicks in interactive tasks, it attaches only to the task tab and detaches immediately after sending mouse input. This also applies when the client requests a single click with `--cdp`. Tabnip computes pointer coordinates from the control and leaves them out of history. Tabnip does not use the debugger to take screenshots, read cookies or monitor network traffic. Chrome shows a warning in every window of that profile while connected. **Cancel** ends the debugging session.

Only approved task tabs run the packaged page scripts. The driver checks the task, exact origin, window, tab and document. Reads include visible, unsandboxed frames that share the approved origin. Interactive operations require `--interact`. Avoid sensitive data on unencrypted HTTP. Live tasks distinguish ports. History stores hostnames without schemes or ports.

The blocklist stores only the domains you add, including their subdomains in the policy. Paths and queries are discarded. Blocked destinations cannot start tasks. A temporary network rule covers requests attributed to active task tabs. This does not isolate other tabs, independent site workers or server-side requests. The CLI can receive a refusal for a specific destination. It cannot retrieve the list.

Results can include visible text, control labels, options, temporary references and status. The `find` and `refs` filters go to the local program and extension and stay out of task history. Ordinary reads omit existing input values and password fields. An explicit `field` read can return permitted text, a selected option, committed chips or a switch state. File controls report at most a count. URL fields return their values, including query parameters. Tabnip does not redact readable data. Page text, control names, options, field values, filenames, summaries and unmatched conditions can include personal or business information.

A timed-out check can return a fresh page summary. Tag receipts include only requested values verified as chips. The explicit `links` command extracts supported post and video links from the authorized page, including visible read-only sharing fields. It removes sharing parameters and never follows the links. The `media` command returns playback details and video dimensions without source URLs. These values stay out of task history.

Ordinary reads omit recognized xterm.js output and code editor bodies. An explicit `field` can return an allowed expression. An explicit `terminal` reads text from the selected terminal first. For a canvas, the extension can send monochrome pixels from the terminal text layer to the paired native host for local recognition by macOS Vision. For WebGL, it can request one natural repaint of that canvas. Tabnip does not record the screen, store these pixels or return them to the CLI, history or chat card. The CLI returns recognized text without redaction. Your client can retain sensitive input and output.

The `pin` command can read the title, description, alt text, save location, disclosure settings and destination URL, including its query string. It can report image status, dimensions and an asset ID without returning the image URL. Control listings can also include switch names and checked states. These fields can contain personal information. Receipts stay out of history. Rich-text input does not use the system clipboard.

For `upload`, the local CLI reads the specified files and sends their data in chunks to the extension. The page’s file input receives the filenames, types, modification times and contents. The extension does not receive the local directory paths. A site can transfer the files as soon as they are selected. Local paths may still appear in shell history or client logs.

When comparing a draft preview with a local image, the CLI sends the image in chunks to the local extension worker. The page never receives that local file. The isolated reader supplies a temporary pixel digest and dimensions to the worker. The CLI receives the preview details and comparison result. The check does not download another image or persist image digests.

For a pending upload, session storage also holds the document ID, a random view ID and the file count. The extension compares weak references to selected files, names, sizes, modification times, the original notice and draft evidence in the isolated document. These comparison values stay out of task storage and history. For eligible empty single-image drafts with a visible account marker, session storage also keeps a digest of the view, URL, draft ID and account marker. Once the original document identifies the new image, a second digest binds the asset ID to that task and view for reload checks. The raw asset ID and image URL stay out of task storage. For a single image, the isolated script can compare pixel digests of the original and the already decoded preview in tiles. It makes no extra image request and sends no pixels, image digests or source addresses to the worker or CLI. Resuming the check never resends a file. Session storage also remembers when upload completion was explicitly required, so reconnecting cannot downgrade the check to a local attachment. When only a local attachment is confirmed, the session keeps the requirement for an independent check and any bound rejection or conflict. Comparisons of text counters, field labels and draft controls use values and node references in the isolated document. Only the classification leaves that context for these diagnostics.

The popup uses titles only from open task tabs that match the approved origin. It filters and limits titles and keeps them in memory only. They may still contain personal information. The popup hides page titles while waiting for you to sign in and during manual control. The popup and dashboard use the `favicon` permission to pass only the origin (scheme, host and port) to Chrome’s built-in `_favicon` endpoint. Neither sends external icon requests.

The popup’s cat icon is bundled with the extension. The bottom bar plays local animations based on task actions and status. Neither takes screenshots or logs page text. The blue glow appears only while a task runs. The bottom bar appears only on the visible task tab at the approved origin. It uses a closed shadow root to display the source name, action type and batch progress without page text or input values. If the source name is omitted, the bar can show the short group name. The bar adds no permissions or polling. During manual control, the extension does not inject the bar on other origins.

The bottom bar defaults to watching. Protected task pages block manual clicks, typing and scrolling until takeover without logging keystrokes. Switching tabs leaves task access unchanged. Clicking **Take over** clears the selected task’s preview and suspends automated reads and writes on its page. Other groups can continue in the background. After you click **Return**, a waiting CLI acknowledges the return. If no command is waiting, the paired host checks the local task grant and sends the receipt. Ordinary handoff captures neither images nor manual input. Generic reminders are on by default and can be disabled.

While visible, Settings requests the native host’s own CPU time, resident memory and CLI connection count every three seconds by default. The interval is adjustable from 1 to 30 seconds. Extension activity includes its storage size, task state, managed tabs, successful page command count and most recent duration. The last minute of performance samples lives in memory only. Hiding the page stops sampling and clears the graph. No other process is inspected.

The dashboard keeps activity history in local storage for this Chrome profile for seven days by default. In **Settings → General**, select **Off**, choose 1–365 days or clear the history, then save. Clearing or disabling recording also discards accumulated steps for live tasks. Shortening retention removes expired records.

An ended task can contribute a domain, optional task and source names, end time, step count, recent action types and timestamps, and a separate random record identifier. The defaults are 200 tasks and 48 steps per task. In Advanced you can keep 1–1,000 tasks and 1–100 steps each. The log omits page titles and content, typed values, full URLs, summaries, task grants and command arguments. Domains and caller-supplied names can reveal private activity. Keep secrets out of names.

Live activity log steps only exist in worker memory and may be lost on interruption. Records expire by task end time. Expired entries are filtered from results. If Chrome or the worker is asleep, physical cleanup can wait until the next startup. The extension neither reads browser history nor sends the task log to the CLI or sync storage.

Chrome tab groups display the short name from `--name`, falling back to the source name from `--agent` and then the site’s hostname. Neither name verifies identity or grants access. Chrome may sync groups across devices. When a task ends, Tabnip ungroups its verified tab. This can also remove that group from other devices. Keep sensitive information out of both names.

Chrome local storage holds a random profile ID, pairing proof, language, connection preference, automatic access choice, notification preference and blocked domains. Session storage holds each task’s grant, summary, optional source and group names, site, action IDs, ownership state and window, tab and group identity. The extension does not write these records to sync storage. Page fragments and previews are transient. Session storage also retains the last operation type, phase, progress and pending upload or submission flags. Raw comparison values stay in memory for the active check and its possible resumption. Submission checks keep the document ID and a random view ID. When the editor exposes a stable item path or draft ID and the browser supports local hashing, a task-specific digest prevents a repeat submission. For YouTube Studio, the extension stores a per-task digest of the video ID and whether it refreshed the original content list. It may reload that list once. When it confirms that a video is public, the caller receives its ID and visibility. A wait timeout preserves the grant. Finish, stop and expiry clear task authorization. Session storage may keep up to 1,024 recent closed task IDs to verify a repeat finish, without grants or tab information.

For a single file, the extension computes a task-specific digest from the ordered chunks. A separate result check also keeps a digest binding the selection to its resource, the control round and the check state in session storage. After confirmation, the chunk digest stays with the task until it ends to prevent selecting the same file under a different name. These digests stay out of history. They cannot identify files across tasks or establish what bytes the server received. Result checks do not enable network monitoring.

Cross-task checks require separate grants for both tasks in the same browser profile. Visible account or workspace markers, object types and IDs are compared locally. Session storage keeps a task-specific digest. Neither page receives the other’s grant or content. When a user explicitly closes a tab with an unresolved operation, the close receipt and enabled history retain its category (upload or submission).

Chrome local storage also holds the task window ID to prevent duplicate windows. This ID cannot authorize page access. For a tab kept after a task stops, session storage retains the window ID, standby and page tab IDs, and grouping state so later tasks can verify the window’s contents. These identifiers can remain after all tasks end, until the tab moves out of the window, closes or the session ends.

The local program stores the executable, locks, sockets, pairing files and task grants under `~/Library/Application Support/Tabnip`. Completed tasks remove their CLI grants. Tasks expire after two hours by default. Selecting No limit can leave a grant valid until the task ends or access is revoked. Later starts check the active list before reclaiming stale files. The Mac app can create a link in `~/.local/bin`. Uninstall removes the link only if it still points to this installation. Uninstall removes known files. Remove the extension separately to clear its local data. Chrome history, shell history and client logs are under your control. Other programs running under the same OS account may be able to access your files.

### Task progress in chat

The client stores the path to the card service in its settings. Setup requires no task IDs, pairing data or page content. Uninstalling the Mac app leaves those settings intact.

Tasks in a conversation share one inline card. Without a valid conversation ID, each task gets its own card. The client may show tool records and store arguments and results, including task and Chrome profile IDs and an optional random group ID.

The CLI identifies a chat using `CODEX_THREAD_ID` or a client-supplied `TABNIP_CARD_CHAT`. Never share a value across chats. Private `.cards` files under `~/Library/Application Support/Tabnip` store a conversation fingerprint, a random group ID, a cumulative task count and each member’s row number, profile ID and task ID. They omit raw conversation IDs, task names and grants. Removing a task grant also removes its profile and task IDs from the group. Empty groups retain the fingerprint, group ID and count so later tasks can reuse the card. When registering a task, if there are at least 256 other empty groups, the CLI removes the oldest by modification time until fewer than 256 remain. Uninstall removes recognized group files.

The widget shows status, action types, step counts, batch progress and handoff prompts by row number. Recent activity shows up to five runs of consecutive actions of the same type, with only the action type and step counts. Temporary identifiers distinguish card sessions, previews and takeover requests. The widget receives no conversation, group, task or profile IDs or task names.

The card uses local standard input and output. It opens no listening port and receives no page images, URLs, page text, controls or form values. **Preview** brings the tab to the foreground. **Take over** pauses automated reads and writes on that tab until you return control in Chrome and Tabnip verifies the return.
