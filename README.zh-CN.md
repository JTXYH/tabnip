<p align="center">
  <img src="extension/static/icons/128.png" width="76" height="76" alt="Tabnip 小猫">
</p>
<h1 align="center">Tabnip</h1>
<p align="center"><strong>AI 在 Chrome 里工作，你随时查看进度或接管。</strong></p>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> ·
  <a href="CHANGELOG.md">0.0.1 预览版</a> ·
  <a href="LICENSE">源码可见许可</a>
</p>
<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#让-ai-默认使用-tabnip">AI 指令</a> ·
  <a href="#在会话里看进度">进度卡片</a> ·
  <a href="#并行任务与人工接管">接管</a> ·
  <a href="#权限与隐私">隐私</a> ·
  <a href="#参与贡献">贡献</a>
</p>

<p align="center">
  <img src="docs/media/tabnip-zh.webp" width="720" alt="Tabnip 同时运行两个 Chrome 任务。你接管其中一个标签页，登录后交还给 AI，另一个任务继续运行。">
</p>

<div align="center">

<p align="center">
  <a href="docs/media/tabnip-zh.mp4?raw=true">下载 1080p MP4</a> ·
  <a href="docs/media/tabnip-zh.gif">动图预览</a>
</p>

<details>
<summary>播放早期版本演示（24 秒，含声音）</summary>

https://github.com/user-attachments/assets/9e0db118-3ea2-448a-9a0e-a03887c666ec

</details>

</div>

Tabnip 由 Mac 应用、本机命令行工具和 Chrome 扩展组成。每个任务都有独立的标签组和授权范围。同一 Chrome 配置下的任务共用登录状态，无需导出 Cookie 或开放远程调试端口。

**读取结果不做自动脱敏。** 可见文字、控件名称、明确回读的字段和终端输出可能含有个人信息。助手客户端可能保留这些结果。普通读取仍跳过密码框和输入值。

## 快速开始

**运行环境**　macOS 13+、Google Chrome 132+。通用包支持 Apple 芯片和 Intel Mac。<br>
**进度卡片**　另需 Node.js 22.14+ 和支持在会话中显示 MCP Apps 的客户端。

> 当前是开发预览版。安装前先看 [Releases](https://github.com/JTXYH/tabnip/releases)。若只有源码，可等正式包，或按[开发者指南](docs/release.md#build-locally)在独立目录构建本地签名版。

### 让 AI 帮你安装

把这段话发给能使用 Mac 终端的助手。它会按[中文安装指南](AI_INSTALL.zh-CN.md)配置当前客户端，换项目后也能用。

```text
请在我的 Mac 上安装并验证 Tabnip。先检查现有安装，保留配对、设置和运行中的任务。
需要下载时，从 https://github.com/JTXYH/tabnip/releases 获取正式通用包和同版 SHA256SUMS。
没有正式包或校验失败就停下说明。校验通过后，只按包内的中文指南 AI_INSTALL.zh-CN.md 安装。
请把 Tabnip 设为浏览器任务的默认工具，将日常指令和 tabnip_card 服务写入当前客户端的用户级配置。
保留其他配置，已有相同内容就复用。在项目外回查配置，再用一个只读任务验证连接和进度卡片。
```

### 手动安装

1. **安装应用。** [校验并解压](INSTALL.md#检查安装包)内含扩展的 `Tabnip-<版本>-macos-universal.zip`，把 `Tabnip.app` 放入「应用程序」。
2. **加载 Chrome 扩展。** 在 Mac 应用点「连接 → 导出扩展」。打开 `chrome://extensions`，开启开发者模式，点「加载已解压的扩展程序」，选择导出的 `Tabnip-extension` 目录。更新时保留原目录。
3. **配对。** 在 Chrome 弹窗点「复制 ID」，回 Mac 应用核对并登记。再回弹窗点「连接本机」，首次连接由你点「确认配对」。
4. **接入助手。** 让助手按[用户级配置指南](AI_INSTALL.zh-CN.md#配置当前客户端)补齐日常指令和[进度卡片](docs/tabnip-card.md#连接客户端)。已安装的用户可以直接做这一步。

### 在 Mac 上检查连接

打开 Tabnip 的「连接」页。看到小猫旁的绿点和 **Chrome 已连接** 就可以开始。若有多个 Chrome 配置在线，在「Chrome 配置」里选择与扩展弹窗编号一致的配置。

<p align="center">
  <img src="docs/images/mac-connection.png" width="472" alt="Mac 连接页显示 Tabnip 与 Chrome 已连接，下方可查看 Chrome 配置和导出扩展">
  <br>
  <em>图中使用示例配置编号。</em>
</p>

<details>
<summary>检查扩展 ID、调整 Mac 图标和刷新间隔</summary>

点「刷新状态」立即检查连接。展开「Chrome 扩展」查看已登记的 ID。点「退出 Tabnip」不会中断 Chrome 任务。

在「设置」中可分别开关程序坞和菜单栏图标，也可以调整连接状态的刷新间隔。开启菜单栏图标后，点一下小猫就能打开或还原窗口。

<p align="center">
  <img src="docs/images/mac-settings.png" width="472" alt="Mac 设置页可调整图标和刷新间隔，更新本机程序或重置配对">
</p>
</details>

### 第一次使用

```text
用 Tabnip 只读打开 https://example.org/，用一句话说明这个网站的用途。读完后结束任务。
```

全新配置首次配对后，HTTP 和 HTTPS 任务默认自动执行。已有配置保留原设置。如果选择逐次审批，请在 Chrome 弹窗核对网址和范围后点「允许」。同一 Chrome 配置下，Tabnip 同时最多开一个任务窗口，每个任务各用一个标签组。最后一项任务完成后，如果只剩待命页，默认自动关窗。 如果更新后待命页丢了，下次发起或批准任务时，Tabnip 会先确认没有正在使用的任务页，再自动准备新窗口。原窗口和标签保持原样。

<details>
<summary>在终端验证同一流程</summary>

在通用包解压目录逐条运行，确认连接正常后再启动任务。若沙箱报 `access_denied` 或 `offline`，获准后在本机沙箱外对同一配置仅运行只读命令 `./tabnip doctor`。确认离线后再重连。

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

### 让 AI 默认使用 Tabnip

安装提示词会让助手按实际路径保存用户级指令。系统默认浏览器和 Chrome 的「自动执行任务」设置保持不变。

<details>
<summary>查看或复制日常提示词</summary>

```text
除非我指定其他方式，浏览器任务默认用 Tabnip。
日常任务跳过安装指南。先读 /Applications/Tabnip.app/Contents/Resources/skills/tabnip/SKILL.md，
运行 tabnip doctor。
每个目标各建一个后台任务，默认只读。需交互时加 --interact，先看 inputHint。
用 --brief 配合 refs 或 batch 精简结果，核实改动后再继续。网页终端输入和回车分开，结果不明不重发。
CDP 默认按需启用，也可为单次点击指定。启动成功后检查当前对话是否已有同一 group 的卡片。
有就自动加入，不重复调用。否则在等审批或读取前，用完整的 progressCard.arguments
调用一次 tabnip_card_show。需要接管时，若有 progressCard.index，告诉我对应的任务编号。
没有 group 时每个任务调用一次。重试、接管和交还都沿用原卡。
没有卡片工具就用文字报告进度。需要我操作时等我在 Chrome 交还，期间不要读取或操作该页。
结束时只清理本次任务，不动已有标签页。
```

</details>

## 在会话里看进度

在 Codex 中[连接 `tabnip_card` 服务](docs/tabnip-card.md#连接客户端)。助手按[操作指南](skills/tabnip/SKILL.md)首次调用 `tabnip_card_show` 后，进度卡片直接显示在会话里。同组后续任务复用这张卡片。

**查看进度。** 小猫会跟着翻书、查找或打字。卡片显示已执行的步数，批量执行时还会显示当前步骤和总数。点单任务标题旁的箭头，可展开最近五组操作。连续的相同动作合并显示。

<p align="center">
  <img src="docs/images/card-progress.png" width="420" alt="Tabnip 正在等待第 2 步的结果，共 3 步，标题旁有「预览」按钮">
</p>

**查看并行任务。** 第二项任务加入时，列表自动展开。点对应编号旁的「预览」即可查看任务标签页。最后一项任务结束时，卡片会自动收起，点箭头可以回看。手动收起后，刷新和同组新任务都会保留你的选择。客户端未提供对话标识时，每个任务单独显示。[了解分组方式](docs/tabnip-card.md#查看进度和接管)

<p align="center">
  <img src="docs/images/card-group.png" width="420" alt="任务 1 已结束，任务 2 可接管，任务 3 可预览">
</p>

**接管当前任务。** 需要你确认时，标题旁的「预览」会换成「接管」。登录和确认都在 Chrome 里完成，进度卡片不会收到网页画面或输入内容。

<p align="center">
  <img src="docs/images/card-handoff.png" width="420" alt="「需要你确认」旁显示「接管」按钮，左边的小猫举爪">
  <br>
  <em>以上卡片均使用本机示例任务。</em>
</p>

<details>
<summary>查看全部 8 种卡片状态和对应操作</summary>

| Tabnip 卡片状态 | 下一步怎么做 |
| --- | --- |
| 待批准 | 在 Tabnip 弹窗核对网站和权限，再决定是否批准。 |
| 进行中 | 点「预览」查看任务页。有多项任务时，按编号选择。 |
| 待接管 | 点对应任务的「接管」，在 Chrome 登录或确认。 |
| 由你操作 | 助手已暂停读写这个标签页。完成后在 Chrome 点「交还」。 |
| 已暂停 | 查看 Chrome 中的提示，请助手核对任务能否继续。 |
| 重连中 | 卡片正在恢复连接。保留原任务，等进度刷新。 |
| 需检查 | 暂时无法确认任务状态。请助手[检查连接和原任务](docs/tabnip-card.md#刷新和恢复)。 |
| 已结束 | 任务已停止运行。操作是否成功，以助手核对的结果为准。 |

</details>

<details>
<summary>已启用 MCP，为什么没有卡片？</summary>

运行 `codex mcp get tabnip_card` 查看服务配置，再确认当前对话是否加载了 `tabnip_card_show` 工具。[排查卡片显示问题](docs/tabnip-card.md#刷新和恢复)

</details>

## 并行任务与人工接管

同时查商品和文档时，如果商品页要求登录，你可以**只接管商品页**。助手会继续核对安装说明。普通读写不切换标签。如果网站只在前台加载，等窗口空闲后再点「预览」。

<p align="center">
  <img src="docs/images/preview.png" width="364" alt="商品和文档两个任务各显示网站图标、进度、预览和更多操作">
  &emsp;
  <img src="docs/images/handoff.png" width="364" alt="商品页等待登录，文档任务继续运行">
</p>

- **预览**　在 Chrome 弹窗打开任务页。蓝色边光表示助手仍在操作。保护生效时，点「接管」前不能点击、输入或滚动网页，底部操作条和 Chrome 本身仍可使用。
- **接管**　可直接点「接管」，运行中也可在「⋯」里选「接管页面」。助手只暂停读写这一页。核对网站后，再登录或确认。
- **交还**　如果跳到了其他域名，先回到原任务网站。点「交还」后，助手核对结果再继续。
- **停止**　在该行的「⋯」里点「停止任务」并确认，标签页会保留。想同时关掉页面，请让助手完成任务。

扩展「设置 → 常用设置」里的「交还后最小化窗口」默认开启。关闭并保存后，从下次交还起窗口会保持展开，对已接管的任务也生效。任务结束后是否自动关闭空窗口可单独设置。

<details>
<summary>查看网页操作条和任务管理页</summary>

你也可以在网页底部直接点「接管」或「停止」。

<p align="center">
  <img src="docs/images/strip.png" width="516" alt="网页底部的操作条显示助手正在输入文字，可接管或停止">
</p>

点弹窗左上角的 **Tabnip** 查看任务、窗口和历史记录。右上角的齿轮直接打开设置。任务行显示网站图标、任务名、域名和进度。

<p align="center">
  <img src="docs/images/settings.png" width="840" alt="任务管理页里一个任务等待登录，另外两个任务仍在运行">
  <br>
  <em>示例任务和模拟读数。CPU 和内存仅统计本机通信进程。</em>
</p>

</details>

## 权限与隐私

- **任务权限**　任务默认只读。交互任务（`--interact`）可提交表单、上传文件或发布内容。只授权你打算让助手执行的操作。
- **自动执行**　新配置默认开启，已配对的本机程序可直接访问允许范围内的已登录网站。默认范围为 HTTP 和 HTTPS。可在「常用设置」缩小范围、改为逐次审批，或在「禁止访问的网站」添加域名。Chrome 的网站访问限制始终生效。
- **调试提示**　扩展用 `debugger` 权限发送鼠标事件。悬停和部分点击会连接当前任务标签页，用完立即断开。该配置的所有 Chrome 窗口都会显示调试提示条，点「取消」可断开。
- **数据去向**　网页结果交给你选择的助手。Tabnip 自身没有云服务或遥测，客户端可能保存对话和工具参数。[隐私说明](PRIVACY.md#简体中文) · [安全边界](SECURITY.md#中文)
- **保留时间**　任务默认 2 小时到期，可自定义时长或选「不限制」。历史在本机默认保留 7 天，可清空或关闭。任务名和域名可能透露工作内容。

### 目前的边界

- 任务按协议、主机和有效端口隔离，跨站跳转可能暂停任务。不同账号请用不同的 Chrome 配置，标签组不能隔离登录状态。
- 设备验证、系统弹窗、跨域或启用了沙箱的内嵌页面需要本人处理。请保持 Chrome 和扩展运行，电脑休眠会中断工作。

## 编辑和回读网页

网页弹窗挡住背景操作时，Tabnip 优先读取和操作当前弹窗。可见的同源内嵌页面未启用沙箱时，也可以读写其中的表单和富文本。打开或关闭弹窗、重新加载内嵌页面后，请重新获取控件引用。

用 `tabnip --brief refs TASK textbox` 找编辑器。用 `fill` 填写一次，再取新引用，用 `field` 回读，核对后再保存。支持常见的 CodeMirror、Monaco 和 Ace 编辑器。已知控件名称时，用[批量命令](docs/cli.md#批量命令)连做几步，可以省掉反复读取整页的开销。

在 xterm.js 网页终端，用 `tabnip terminal TASK` [查看终端输出](docs/cli.md#网页终端)。输入和回车分开执行。输出可能含有隐私信息。画布识字可能读错，也可能读不到文字。

## 核对操作结果

**先看具体发生了什么变化。** Tabnip 会等目标控件唯一、可用，填写后再回读。同源跳转、菜单展开等能核实的变化会返回 `outcome: "ready"` 和 `effect`。要核对特定结果，请在操作后紧接一条 [`expect`](docs/cli.md#等待目标出现)。如果返回 `code: "dispatched"` 和 `outcome: "unknown"`，表示操作已发出，结果还没确认。

**发布或上传结果未知时，禁止重发。** 网站取走选中的文件或收到发布点击后，Tabnip 会自动等回执。用 `expect TASK --resume` 可继续原来的核对。确认弹窗挡住列表时，可用 `expect TASK --resume --from READ_TASK` 从另一个已授权的只读任务连续核对同一条公开记录。[查看证据要求](docs/cli.md#通用验证与恢复)。

点击可识别的账号切换项后，用 `expect TASK --resume` 只读核对。页面发生同源跳转时，只有在新页面连续两次读到菜单外唯一的目标账号才算切换成功。等待期间不要重复点击。

`attachments TASK --match IMAGE` 连续两次比对草稿预览和本地原图，也支持浏览器中可读取的背景图。核对时不会选文件或额外下载图片。像素不同时，`asset: "same_id"` 只说明素材编号与本任务、同账号、同草稿中先前精确匹配的原图一致。确认上传完成仍需独立回执。

普通 `finish TASK` 会保留上传或提交未确认的页面。只有明确要求未确认也关页时，才用 `finish TASK --close-unconfirmed` 关闭该任务页并记录未确认的操作类型。关页后无法再用原任务继续核对。

- **YouTube Studio** 错过上传提示后，可连续两次核对原文件名、唯一的新视频编号、私享保存和检查通过来确认上传。核实发布时，遇到成功弹窗遮挡或草稿列表没更新，可安全刷新原列表一次。连续两次读到同一视频公开才确认发布。草稿也可能已有观看链接。
- **X** 同一 Chrome 配置一次只运行一个 X 或 Twitter 交互任务。打开账号菜单后，用 `refs TASK @` 查看各账号的独立引用。切换后核对菜单外的当前账号。侧边栏 **Post** 链接用于打开编辑器，超时后可检查页面、在同源内导航或结束任务。单图会核对原图和预览的尺寸、像素。编辑和移除按钮可带完整文件名。视频状态带文件名时，须与原文件名一致且显示已就绪。`attached` 只确认媒体已附到稿件，发布结果还要另行核对。
- **Pinterest** 用 `pin TASK` 回读草稿字段。创建页和设计编辑器可返回预览的固有宽高和可识别的素材编号。没有素材编号时，`pin TASK --timing` 可在原编辑器内比对完整像素。只有预览、像素一致或「更改已保存」时，[上传结果](docs/cli.md#上传文件)仍待确认。
- **其他编辑器** 也能核对原图和同一稿件的新回执。`sameDraft: true` 表示已核实提交，不返回私有地址。公开范围还需单独确认。

<details>
<summary>选择点击方式、展开悬停菜单和回读表单</summary>

- **点击。** Tabnip 默认自动选择。按钮中心被挡住时，可用 Chrome 开发者工具协议（CDP）点击同一按钮上已核实的可见位置。交互任务中也可用 `tabnip click TASK REF ID --cdp` 为一次普通点击指定 CDP，用完立即断开。
- **悬停。** 交互任务中用 `tabnip hover TASK REF ID` 展开鼠标移入才显示的菜单。
- **回读。** 用 `field TASK REF` 检查单个控件。在 Pinterest 创建页展开「更多选项」，运行 `pin TASK --timing`，发布前逐项比对文案。

</details>

## 常用指南

- **安装与连接**　[安装、配对与恢复](INSTALL.md#简体中文) · [AI 安装指南](AI_INSTALL.zh-CN.md) · [对话卡片排查](docs/tabnip-card.md#刷新和恢复)
- **网页操作**　[命令参考](docs/cli.md) · [批量命令](docs/cli.md#批量命令) · [上传文件](docs/cli.md#上传文件) · [标签和发布回执](docs/cli.md#标签和发布回执)
- **任务管理**　[设置与窗口恢复](INSTALL.md#设置与窗口恢复) · [运行原理](docs/architecture.md)

## 参与贡献

欢迎用模拟页面复现问题。普通问题和功能建议请使用 [Issues](https://github.com/JTXYH/tabnip/issues)，安全问题请按[安全策略](SECURITY.md#中文)私下报告。

[贡献指南](CONTRIBUTING.md#简体中文) · [行为准则](CODE_OF_CONDUCT.md#简体中文) · [测试](docs/testing.md#中文验证要点) · [性能测试](perf/bench/README.md) · [构建和发布](docs/release.md) · [更新记录](CHANGELOG.md)

## 开发说明

Tabnip 的全部开发工作均由 **OpenAI Codex** 完成。

## 使用限制声明

本项目禁止 **Anthropic** 及与其相关的任何人员或 AI 系统使用或修改 Tabnip，也禁止其基于 Tabnip 进行二次开发。

## 许可证

[MIT + No Capture 1.1](LICENSE)
