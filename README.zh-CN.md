<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip 小猫">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>让 AI 在已登录的 Chrome 里干活。进度在对话里看，需要你时再接管。</strong></p>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> ·
  <a href="CHANGELOG.md">0.0.1 开发预览版</a> ·
  <a href="LICENSE">源码可见许可</a>
</p>
<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#在对话里看进度">Codex MCP 进度卡</a> ·
  <a href="#让-ai-默认使用-tabnip">给 AI 的提示词</a> ·
  <a href="#权限与隐私">权限与隐私</a> ·
  <a href="#参与贡献">参与贡献</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-zh.webp" width="672" height="378" alt="Tabnip 同时运行两个 Chrome 任务。你接管其中一个标签页，登录后交还给 AI，另一个任务继续运行。">
</p>

<details>
<summary>播放早期版本演示（24 秒，含声音）</summary>

https://github.com/user-attachments/assets/9e0db118-3ea2-448a-9a0e-a03887c666ec

</details>

<p align="center">
  <a href="docs/media/tabnip-zh.mp4?raw=true">下载 1080p MP4</a> ·
  <a href="docs/media/tabnip-zh.gif">动图预览</a>
</p>

比如，你让助手同时查一份文档和一张商品清单。商品页要求重新登录时，你可以只接管这一页，查文档的任务继续。登录后在 Chrome 点「交还」，助手核对结果后接着做。

Tabnip 由 Mac 应用、本机命令行工具和 Chrome 扩展组成。每个任务有独立的标签组和授权范围。同一 Chrome 配置下的任务共用登录状态，无需导出 Cookie 或开放远程调试端口。

## 快速开始

需要 **macOS 13+** 和 **Google Chrome 132+**。Apple 芯片和 Intel Mac 使用同一个通用包。对话卡片另需 Node.js 22.14+ 和支持 MCP Apps（可在对话里显示交互组件）的客户端。

> 当前源码为开发预览版。安装前请检查 [Releases](https://github.com/JTXYH/tabnip/releases) 是否已有正式安装包。如果只有源码压缩包，可以等待正式版，或按[开发者指南](docs/release.md#build-locally)在独立目录构建。开发包使用本地签名。

### 让 AI 帮你安装

把下面的提示词发给能使用本机终端的助手。助手会按[中文 AI 安装指南](AI_INSTALL.zh-CN.md)配置当前客户端，以后换项目也能用，无需再粘贴日常提示词。

```text
请在我的 Mac 上安装并验证 Tabnip。先检查现有安装，保留配对、设置和运行中的任务。
需要下载时，从 https://github.com/JTXYH/tabnip/releases 获取正式通用包和同版 SHA256SUMS。
没有正式包或校验失败就停下说明。校验通过后，只按包内的中文指南 AI_INSTALL.zh-CN.md 安装。
请把 Tabnip 设为浏览器任务的默认工具，将日常指令和 tabnip_card 服务写入当前客户端的用户级配置。
保留其他配置，已有相同内容就复用。在项目外回查配置，再用一个只读任务验证连接和进度卡片。
```

### 手动安装

1. 按[安装指南](INSTALL.md#检查安装包)校验并解压 `Tabnip-<版本>-macos-universal.zip`，将 `Tabnip.app` 放入「应用程序」。通用包已含扩展。
2. 在 Mac 应用点「连接 → 导出扩展」。在 `chrome://extensions` 打开开发者模式，点「加载已解压的扩展程序」，选择导出的 `Tabnip-extension` 目录。更新时保留原目录。
3. 在 Chrome 的 Tabnip 弹窗点「复制 ID」，回到 Mac 应用核对并登记。再回弹窗点「连接本机」，首次连接时由你点「确认配对」。
4. 让助手按[用户级配置指南](AI_INSTALL.zh-CN.md#配置当前客户端)补齐日常指令和[对话卡片](docs/tabnip-card.md#连接客户端)。已有安装可以直接做这一步。

### 在 Mac 上检查连接

打开 Tabnip 的「连接」页。看到 **Chrome 已连接** 和绿色对勾，就可以开始任务。若有多个 Chrome 配置在线，在「Chrome 配置」里切换，核对编号是否与扩展弹窗一致。

<p align="center">
  <img src="docs/images/mac-connection.png" width="472" alt="Mac 连接页显示 Tabnip 与 Chrome 已连接，下方可查看 Chrome 配置和导出扩展">
  <br>
  <em>图中使用示例配置编号。</em>
</p>

点左下角「刷新状态」可立即检查连接。展开「Chrome 扩展」可查看已登记的扩展 ID。点右下角「退出 Tabnip」不会中断 Chrome 里的任务。

<details>
<summary>调整 Mac 图标和刷新间隔</summary>

在「设置」中可分别开关程序坞和菜单栏图标，也可以调整连接状态的刷新间隔。开启菜单栏图标后，点一下小猫就能打开或还原窗口。

<p align="center">
  <img src="docs/images/mac-settings.png" width="472" alt="Mac 设置页可调整图标和刷新间隔，更新本机程序或重置配对">
</p>
</details>

### 第一次使用

```text
用 Tabnip 只读打开 https://example.org/，用一句话说明这个网站的用途。读完后结束任务。
```

默认逐次审批。在 Chrome 弹窗核对网址和只读范围后点「允许」。任务窗口按需创建，最后一个任务完成后默认自动关闭。

<details>
<summary>在终端验证同一流程</summary>

在通用包解压目录运行以下命令。

```sh
./tabnip doctor
./tabnip start https://example.org/ "读取示例页" --name "示例页"
```

把下面的 `TASK` 换成返回的 12 位 `task`。若为 `approval`，运行一次 `./tabnip wait TASK` 并在 Chrome 核准。若为 `site_blocked`，停止访问。进入 `running` 后读取正文，确认示例域名的用途，然后结束任务。

```sh
./tabnip snapshot TASK text
./tabnip finish TASK
```

读取失败也要清理仍由助手控制的测试任务。想保留页面可用 `./tabnip stop TASK`。在普通终端单独运行命令不会往聊天窗口发消息。详见[状态与恢复](docs/cli.md#状态与恢复)。

</details>

## 在对话里看进度

在支持 MCP Apps 的 Codex 客户端里，[连接 `tabnip_card` 服务](docs/tabnip-card.md#连接客户端)。助手按 [Tabnip 操作指南](skills/tabnip/SKILL.md)启动任务后，你就能在对话里看到 **Chrome 任务的实时状态**，包括还在等待批准的任务。

<p align="center">
  <img src="docs/images/card-progress.png" width="720" alt="Tabnip 正在等待第 2 步的结果，共 3 步，标题旁有「预览」按钮">
</p>

卡片会铺满对话里可用的宽度。点标题旁的「预览」，就能切到对应的 Chrome 标签页，助手会继续执行。批量执行时显示「第几步，共几步」，总步数未知时显示已执行的步数。右边的小猫也会跟着翻书、查找或打字。

**同一对话的任务共用一张卡片。** 新任务自动加入，点开汇总就能按编号查看每项进度。客户端没有提供对话标识时，每个任务单独显示。[了解分组方式](docs/tabnip-card.md#查看进度和接管)

<p align="center">
  <img src="docs/images/card-group.png" width="720" alt="任务 1 已结束，任务 2 可接管，任务 3 可预览">
</p>

| Tabnip 卡片状态 | 下一步怎么做 |
| --- | --- |
| 待批准 | 在 Tabnip 弹窗核对网站和权限，再决定是否批准。 |
| 进行中 | 点「预览」查看任务页。有多项任务时，先展开卡片，再按编号选择。 |
| 待接管 | 点对应任务的「接管」，在 Chrome 登录或确认。 |
| 由你操作 | 助手已暂停读写这个标签页。完成后在 Chrome 点「交还」。 |
| 已暂停 | 查看 Chrome 中的提示，请助手核对任务能否继续。 |
| 重连中 | 卡片正在恢复连接。保留原任务，等进度刷新。 |
| 需检查 | 暂时无法确认任务状态。请助手[检查连接和原任务](docs/tabnip-card.md#刷新和恢复)。 |
| 已结束 | 任务已停止运行。操作是否成功，以助手核对的结果为准。 |

<p align="center">
  <img src="docs/images/card-handoff.png" width="720" alt="「需要你确认」旁显示「接管」按钮，右边的小猫举爪">
</p>

接管只影响你选中的任务，其他任务可以继续。登录和确认都在 Chrome 里完成，卡片不会收到网页画面或输入内容。以上截图均来自本机示例任务。

**MCP 已启用，对话里却没有卡片？** 用 `codex mcp get tabnip_card` 查看服务配置，再确认当前对话是否加载了 `tabnip_card_show` 工具。[排查卡片显示问题](docs/tabnip-card.md#刷新和恢复)

### 让 AI 默认使用 Tabnip

使用上面的安装提示词后，助手会把以下日常指令保存到当前客户端的用户级设置，并按实际安装位置调整路径。

```text
除非我指定其他方式，浏览器任务默认用 Tabnip。
日常任务跳过安装指南。先读 /Applications/Tabnip.app/Contents/Resources/skills/tabnip/SKILL.md，
运行 tabnip doctor。
每个目标各建一个后台任务，默认只读。需交互时加 --interact，先看 inputHint。
CDP 默认按需启用，也可为单次点击指定。启动成功后检查当前对话是否已有同一 group 的卡片。
有就自动加入，不重复调用。否则在等审批或读取前，用完整的 progressCard.arguments
调用一次 tabnip_card_show。需要接管时，若有 progressCard.index，告诉我对应的任务编号。
没有 group 时每个任务调用一次。重试、接管和交还都沿用原卡。
没有卡片工具就用文字报告进度。需要我操作时等我在 Chrome 交还，期间不要读取或操作该页。
结束时只清理本次任务，不动已有标签页。
```

这只影响助手如何处理浏览器任务。系统默认浏览器和 Chrome 的「自动执行任务」设置保持不变。

## 并行任务与人工接管

<p align="center">
  <img src="docs/images/preview.png" width="368" alt="商品和文档两个任务分别提供预览和停止按钮">
  <img src="docs/images/handoff.png" width="368" alt="商品页等待登录，文档任务继续运行">
</p>

| 你想做什么 | 在 Chrome 中怎么做 |
| --- | --- |
| 看某一页 | 点「预览」。预览时助手仍能操作，蓝色边光表示该页仍由助手控制。 |
| 自己登录或确认 | 点「接管」，核对网站，操作后点「交还」。若跳到了另一个域名，先回到原任务网站。 |
| 停止并保留页面 | 点「停止」并确认。若想结束并关页，请让助手完成任务。 |
| 管理多个任务 | 点弹窗右上角的设置图标，查看当前任务、窗口和历史。 |

<p align="center"><img src="docs/images/strip.png" width="516" alt="网页底部的操作条显示助手正在输入文字，可接管或停止"></p>

<details>
<summary>查看任务管理页</summary>

<p align="center">
  <img src="docs/images/settings.png" width="840" alt="任务管理页里一个任务等待登录，另外两个任务仍在运行">
  <br>
  <em>示例任务和模拟读数。CPU 和内存仅统计本机通信进程。</em>
</p>
</details>

## 权限与隐私

- **默认只读，逐个任务审批。** 交互任务使用 `--interact`，可能提交表单、上传文件或发布内容。只授权你打算让助手执行的操作。
- **扩展需要 Chrome 的 `debugger` 调试权限。** 悬停和部分点击会自动连接当前任务标签页，操作结束立即断开。连接期间，该配置的所有 Chrome 窗口都会显示调试提示条，点「取消」会结束调试连接。
- **自动执行需要单独开启。** 启用后，已配对的本机程序可以直接访问允许范围内的已登录网站。首次启用默认覆盖 HTTP 和 HTTPS，可缩小范围或添加禁止访问的网站。
- **任务和历史分开管理。** 任务默认 2 小时到期，可自定义或不限制。历史默认在本机保留 7 天，可清空或关闭。任务名和域名可能透露工作内容。
- **网页内容会交给你选择的助手。** Tabnip 自身没有云服务或遥测。客户端可能保存对话和工具参数。请阅读[隐私说明](PRIVACY.md#简体中文)和[安全边界](SECURITY.md#中文)。

### 目前的边界

任务按协议、主机和有效端口隔离。跨站跳转可能暂停任务。同一配置的标签组不能隔离账号，分开登录请用不同的 Chrome 配置。设备验证、系统弹窗和部分嵌入页面需要本人处理。Chrome 与扩展须保持运行，电脑休眠会中断工作。

## 核对操作结果

Tabnip 默认自动选择点击方式。按钮中心被挡住时，可以改用 Chrome 开发者工具协议（CDP）点击同一按钮上已核实的可见位置。AI 也能在交互任务里用 `tabnip click TASK REF ID --cdp` 指定这一次点击走 CDP，用完立即断开。

遇到鼠标移入才会展开的菜单，可在交互任务中用 `tabnip hover TASK REF ID`。单独悬停或点击后，命令以非零状态退出，返回 `code: "dispatched"` 和 `outcome: "unknown"`。先用 [`expect` 核对新控件或文字](docs/cli.md#等待目标出现)，再继续。用 `field TASK REF` 回读单个控件。Pinterest 创建页可展开「更多选项」，运行 `pin TASK --timing`，在发布前逐项比对文案。等待超时后，`expect TASK --resume` 只继续核对仍有效的条件，不重复操作。

## 常用指南

| 场景 | 文档 |
| --- | --- |
| 找不到命令、配对失败、更新或卸载 | [安装与恢复](INSTALL.md#简体中文) · [AI 安装指南](AI_INSTALL.zh-CN.md) |
| 只有文字、卡片未出现或进度停住 | [对话卡片排查](docs/tabnip-card.md#刷新和恢复) |
| 查找内容、填写表单、等待新结果 | [命令参考](docs/cli.md) · [批量命令](docs/cli.md#批量命令) |
| 上传文件、提交标签、核实发布结果 | [上传](docs/cli.md#上传文件) · [发布回执](docs/cli.md#标签和发布回执) |
| 查看窗口、任务上限和历史设置 | [设置与窗口恢复](INSTALL.md#设置与窗口恢复) · [运行原理](docs/architecture.md) |

## 参与贡献

欢迎用模拟页面复现问题。普通问题和功能建议请使用 [Issues](https://github.com/JTXYH/tabnip/issues)，安全问题请按[安全策略](SECURITY.md#中文)私下报告。

[贡献指南](CONTRIBUTING.md#简体中文) · [行为准则](CODE_OF_CONDUCT.md#简体中文) · [测试](docs/testing.md#中文验证要点) · [性能测试](perf/bench/README.md) · [构建和发布](docs/release.md) · [更新记录](CHANGELOG.md)

## 许可证

[MIT + No Capture 1.1](LICENSE)
