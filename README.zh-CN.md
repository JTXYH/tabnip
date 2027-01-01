<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip 小猫">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>沿用 Chrome 里的登录状态，并行处理多个任务。随时查看进度、接管或停止。</strong></p>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> ·
  <a href="CHANGELOG.md">0.0.1 预览版</a> ·
  <a href="LICENSE">源码可见许可</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-zh.webp" width="720" alt="Tabnip 同时运行两个 Chrome 任务。你接管其中一个标签页，登录后交还，另一个任务继续运行。">
</p>

<p align="center">
  <a href="docs/media/tabnip-zh.mp4?raw=true">下载 1080p MP4</a> ·
  <a href="docs/media/tabnip-zh.gif">动图预览</a>
</p>

Tabnip 由 Mac 应用、本机命令行工具和 Chrome 扩展组成。任务集中在单独的窗口里，每个任务有自己的标签组。同一 Chrome 配置里的任务共用登录状态。

## 快速开始

需要 macOS 13 或更高版本、Chrome 132 或更高版本。通用包支持 Apple 芯片和 Intel Mac。

> 当前是开发预览版。安装前先看 [Releases](https://github.com/JTXYH/tabnip/releases)。若只有源码，可等正式包，或按[开发者指南](docs/release.md#build-locally)在独立目录构建本地签名版。

1. **安装应用。** [校验并解压](INSTALL.md#检查安装包)内含扩展的 `Tabnip-<版本>-macos-universal.zip`，把 `Tabnip.app` 放入「应用程序」。
2. **加载 Chrome 扩展。** 在 Mac 应用点「连接 → 导出扩展」。打开 `chrome://extensions`，开启开发者模式，点「加载已解压的扩展程序」，选择导出的 `Tabnip-extension` 目录。更新时保留原目录。
3. **配对。** 在 Chrome 弹窗点「复制 ID」，回 Mac 应用核对并登记。再回弹窗点「连接本机」，首次连接由你点「确认配对」。

打开 Mac 应用的「连接」页，看到「Chrome 已连接」就可以使用了。如果有多个 Chrome 配置，请核对编号是否与扩展弹窗一致。

<p align="center">
  <img src="docs/images/mac-connection.png" width="472" alt="Mac 连接页显示 Tabnip 与 Chrome 已连接，下方可查看 Chrome 配置和导出扩展">
  <br>
  <em>图中使用示例配置编号。</em>
</p>

<details>
<summary>Mac 设置</summary>

在「设置」里可以分别开关程序坞和菜单栏图标，调整连接状态的刷新间隔。退出 Mac 应用后，Chrome 任务会继续运行。

<p align="center">
  <img src="docs/images/mac-settings.png" width="472" alt="Mac 设置页可调整图标和刷新间隔，更新本机程序或重置配对">
</p>

</details>

## 预览和接管

用[命令行](docs/cli.md#申请和交还)发起任务后，打开 Chrome 工具栏里的 Tabnip，点「预览」就能看到任务正在做什么。需要登录时，点「接管」会暂停这个标签页的读写，其他任务照常运行。

<p align="center">
  <img src="docs/images/preview.png" width="364" alt="商品和文档两个任务各显示网站图标、进度、预览和更多操作">
  &emsp;
  <img src="docs/images/handoff.png" width="364" alt="商品页等待登录，文档任务继续运行">
</p>

操作完成后，在 Chrome 里点「交还」继续任务。任务结束时，Tabnip 会自动移除自己的标签页分组。点「停止」也会取消分组，网页会保留。

<details>
<summary>网页操作条和任务管理</summary>

网页底部的操作条会显示当前动作。

<p align="center">
  <img src="docs/images/strip.png" width="516" alt="网页底部的操作条显示正在输入文字，可接管或停止">
</p>

点弹窗里的「Tabnip」查看所有任务和操作历史，点齿轮打开设置。

<p align="center">
  <img src="docs/images/settings.png" width="840" alt="任务管理页里一个任务等待登录，另外两个任务仍在运行">
  <br>
  <em>示例任务和模拟读数。CPU 和内存仅统计本机通信进程。</em>
</p>

</details>

## 在会话里看进度

如果客户端支持 MCP Apps，可以[开启进度卡片](docs/tabnip-card.md#连接客户端)，需要 Node.js 22.14 或更高版本。展开任务能看到最近的操作。

<p align="center">
  <img src="docs/images/card-progress.png" width="420" alt="Tabnip 正在等待第 2 步的结果，共 3 步，标题旁有「预览」按钮">
</p>

同组任务共用一张卡片。每项任务都有独立的编号和操作按钮，全部结束后列表会自动收起。

<p align="center">
  <img src="docs/images/card-group.png" width="420" alt="任务 1 已结束，任务 2 可接管，任务 3 可预览">
</p>

需要你操作时，点「接管」回到 Chrome。卡片只显示任务进度，网页内容留在浏览器里。

<p align="center">
  <img src="docs/images/card-handoff.png" width="420" alt="「需要你确认」旁显示「接管」按钮，左边的小猫举爪">
  <br>
  <em>以上卡片均使用本机示例任务。</em>
</p>

## 权限与隐私

- 任务默认只读。交互任务可以填写表单、上传文件和提交更改。
- 新配置默认允许 HTTP 和 HTTPS 任务自动执行。可以在「设置 → 常用设置」缩小范围或改为逐次审批，也可以单独禁止某些网站。Chrome 的网站访问限制始终生效。
- 网页结果会**原样返回给发起任务的客户端**，其中可能包含个人信息。客户端可能保存这些内容。Tabnip 没有云服务或遥测。
- 任务默认 2 小时后到期，本地历史默认保留 7 天。两项都可以在设置里调整。

[隐私说明](PRIVACY.md#简体中文) · [安全边界](SECURITY.md#中文) · [报告安全问题](SECURITY.md#中文)

## 相关文档

[安装和更新](INSTALL.md#简体中文) · [命令参考](docs/cli.md) · [进度卡片](docs/tabnip-card.md#简体中文) · [参与贡献](CONTRIBUTING.md#简体中文) · [反馈问题](https://github.com/JTXYH/tabnip/issues)

[MIT + No Capture 1.1](LICENSE) · 源码可见许可
