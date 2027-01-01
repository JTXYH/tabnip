# Tabnip 本地相册演示

> 日常任务使用[对话进度卡片](tabnip-card.md#简体中文)。卡片显示步骤，点「预览」或「接管」会切到 Chrome 任务页，无需配置这个相册示例。

这个开发示例只操作自己创建的「对话相册」。真实 Chrome 页面将三幅风景画在 800 × 450 的 Canvas 上，允许预览时把该画布的 JPEG 传给本机服务。其他标签页、浏览器窗口、桌面和麦克风都不在采集范围内。示例不随安装包分发。

## 在 Mac 上运行

1. 安装 Node.js 22.14 或更新版，使用已配对的 `~/.local/bin/tabnip`。先运行 `tabnip doctor`。演示只在能唯一确定 Chrome 配置时启动。
2. 在项目根目录运行 `node scripts/tabnip-demo/run.mjs`。保留终端中显示的任务号。只让一个演示实例运行。需要审批时请在 Chrome 弹窗核对「对话相册」并批准。
3. 在支持 MCP Apps 的客户端中，将本项目下的 `scripts/tabnip-demo/mcp.mjs` 作为 Node.js 标准输入输出服务注册，工作目录设为项目根目录。调用 `tabnip_demo_show`。如果客户端尚未载入工具，可重启该 MCP 服务。配置已被 CLI 识别不代表当前对话已加载卡片。
4. 若要独立验证界面，在另一终端运行 `node scripts/tabnip-demo/view.mjs`，仅在本机打开输出的私有预览地址。这个地址包含临时的演示控制凭据，请勿分享。此模式通过本机 HTTP 直接连接同一服务，独立于消息内的 MCP 渲染。
5. 点「下一页」由 Tabnip 操作 Chrome。点「请求接管」暂停任务并清空画面。在 Chrome 的 Tabnip 弹窗中找到「对话相册」，点「接管」，翻页后在底部点「交还」。演示使用一个等待进程，在同一任务恢复为 `running` 后重新取图。没有提供代替用户确认交还的接口。
6. 结束时先单独运行启动日志中给出的 `tabnip --profile ID finish TASK`，核对任务号。然后在服务终端按 Control-C 停止监听并清理连接文件。若用户已停止任务，请直接关闭服务。服务不会自动重建任务。

若卡片提示响应超时，先调用 `tabnip_demo_check`，打开卡片后再调用一次。对比同一个 MCP 进程的计数。若客户端缓存了界面，`resourceReads` 可以不变。`stateCalls` 增加表示收到了组件的状态请求，`framesReturned` 增加表示服务返回了画面。最终仍需在对话里目视确认。计数只存在内存中，重启 MCP 后清零。检查工具不会读取 Chrome 或返回图片。

`TABNIP_DEMO_INTERVAL_MS` 控制画布和卡片的刷新间隔，范围 500 至 5000 毫秒，默认 1000。页面最小化时浏览器可能降低刷新频率。每次运行只在 127.0.0.1 的随机端口监听，在内存中保留最新一帧。MCP 将预览放在组件的 `_meta` 中，不写入工具返回的文本。客户端如何保存或同步工具结果取决于客户端本身。

开发用相册只展示示例页自己的画布，不随安装包分发。日常任务请用[进度卡片](tabnip-card.md#简体中文)查看步骤和进度。

## Local album demo

Use Node.js 22.14+ and an already paired Tabnip CLI at `~/.local/bin/tabnip`. Run `tabnip doctor` and start `node scripts/tabnip-demo/run.mjs` at the project root. Approve the new demo in Chrome if prompted. Register `node scripts/tabnip-demo/mcp.mjs` as a local stdio server in an MCP Apps host with the same working directory. Call `tabnip_demo_show`. You can also run `node scripts/tabnip-demo/view.mjs` to get a private loopback preview URL. Keep it private. A working preview does not establish that the host supports inline cards.

If the widget times out, compare `tabnip_demo_check` counters before and after showing it. A cached widget may skip resource reads. State calls and returned frames indicate traffic, but only a visual check confirms rendering. Counters reset with the MCP process. The check never reads Chrome or returns images.

The page sends only its own 800 × 450 canvas while the task is running. It never captures arbitrary sites or windows. Set `TABNIP_DEMO_INTERVAL_MS` to 500–5000 milliseconds (default 1000). A takeover request hides the image. Take over and return in Chrome. After the test run the printed task-specific finish command separately, then press Control-C in the server terminal. No separate Chrome, remote service or browser debugging session is needed.

This development-only album is excluded from the package. For regular tasks, use the [progress card](tabnip-card.md#english).
