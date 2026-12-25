# DriveMyTab

[English](README.md) · 简体中文

让 Agent 用你已经登录的 Chrome，在一个独立的最小化窗口里完成任务。需要你登录或确认时，点「接管并显示」。操作完点「交还给 Agent」，不用再发一句「好了」。

<p>
  <img src="docs/images/preview.png" width="318" alt="只读预览显示 Agent 刚刚点过的控件">
  <img src="docs/images/handoff.png" width="318" alt="任务已暂停，等待用户点接管并显示">
</p>

**0.0.1 开发预览版** · macOS · Chrome 132+ · 本机 CLI + Manifest V3 扩展 · 中英双语 · 跟随系统明暗外观

[AI 安装提示词](#让-ai-帮你安装) · [手动安装](#手动安装) · [卸载](INSTALL.md) · [CLI 参考](docs/cli.md) · [Agent 使用指南](skills/drivemytab/SKILL.md) · [隐私](PRIVACY.md) · [安全](SECURITY.md) · [测试](docs/testing.md) · [实测结果](perf/报告.md)

## 让 AI 帮你安装

把下面这段发给能在这台 Mac 上运行终端命令的 AI。仓库公开前，请同时提供项目目录或可信的本地安装包。

```text
帮我在这台 Mac 安装并实测 DriveMyTab。优先用我提供的本地项目或安装包，否则只从
https://github.com/JTXYH/DriveMyTab 获取。来源不可用或无法核实时停下来告诉我。

1. 先检查现有安装。核对下载包的 SHA-256，或在独立的源码目录按 README 构建、测试和打包。
   不用 sudo，不改系统安全设置、浏览器偏好或电源设置，不覆盖已有配置，不启动浏览器。
2. 把要长期保留的 extension 文件夹绝对路径发给我，等我在 chrome://extensions 手动加载。
   我只会给你公开的 32 位扩展 ID。请用包里的 ./drivemytab install 执行登记，参数是这个 ID。
   如已登记同一版本和 ID，先核对文件，不重复安装。告诉我实际可用的命令路径。
3. 提醒我点「连接本机」并在自己的终端运行 pair。告诉我可在右上角设置中添加禁止访问
   的域名，再自行决定是否开启「自动执行任务」并确认全部 HTTPS 网站权限。不开启也可
   手动准备窗口、逐次审批。不要代点授权或索要、读取、保存配对码、密码或 Cookie。
4. 用 doctor 核对连接、两端版本和窗口状态。确认空闲后申请 https://example.org/ 只读任务。
   返回 running 直接继续，approval 时只用一个 wait 等我处理，site_blocked 时停止。
   运行 snapshot TASK text 核对示例域名说明，兼容翻译后的正文。
   若内容为空、是错误页或无法确认，请如实说明。最后只 finish 本次任务。
   报告安装路径、版本、实际测试结果和仍需我操作的步骤。不要发布或上传文件。
```

## 手动安装

1. **准备文件。** 有安装包时，先用 `shasum -a 256 文件名.zip` 核对可信来源的校验值，再解压到长期保留的位置。开发预览包只有本机临时签名，未做 Apple 公证。如果 macOS 阻止运行，请从[已核对的源码构建](#自己构建)，不要关闭系统保护。
2. **加载扩展。** 在要复用登录状态的 Chrome 配置中打开 `chrome://extensions`，开启「开发者模式」→「加载已解压的扩展程序」，选择 `extension` 文件夹。固定到工具栏，复制扩展详情里的 32 位 ID。不要移动已加载的目录。可参考 [Chrome 官方步骤](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)。
3. **登记本机程序。** 在解压后的目录打开终端。源码构建时先进入 `dist` 目录。用上一步的 ID 替换 `EXTENSION_ID`，运行下面的命令。

```sh
./drivemytab install EXTENSION_ID
```

4. **本人配对。** 点「连接本机」，在自己的终端运行 `./drivemytab pair`，两分钟内输入八位码并回车。输入时屏幕不显示数字。运行 `./drivemytab doctor`，确认 `ok` 为 `true`，`cliVersion` 和 `extensionVersion` 一致。如果有多个配置在线，按插件提示加 `--profile ID`。
5. **设置访问范围。** 点插件右上角「设置」，在「禁止访问的网站」里先加上要排除的域名。如果信任本机账号和 Agent，可以开启「自动执行任务」，亲自确认 Chrome 对所有 HTTPS 网站的访问请求。这样 Agent 可以在任务窗口里读取已登录页面、操作普通控件。想逐次确认就保留关闭，手动点「准备窗口」。
6. **确认待命。** 启用自动执行时会准备一个最小化窗口，首次可能短暂显示空窗。`doctor` 里 `prepared` 为 `true` 表示已就绪。接着[试一次只读任务](#从只读开始)。更新和卸载步骤见[安装说明](INSTALL.md#简体中文)。

`install` 会在当前用户下[登记 Chrome 本机通信程序](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location)。它不会修改 PATH。可直接把返回的 `binary` 路径告诉 AI。如果 `~/.local/bin` 已在 PATH 且没有同名命令，也可以创建一个快捷命令。

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$HOME/Library/Application Support/DriveMyTab/drivemytab" "$HOME/.local/bin/drivemytab"
drivemytab --version
```

只在确认是自己创建的链接时，才在卸载后移除这个链接。

## 工作流程

1. 确认扩展已连接，显示「任务窗口已就绪」。日常使用可以复用这个窗口。
2. 让 Agent 发起任务。已开启自动执行时，普通任务直接开始。未开启时，可以在插件里核对网址、任务和读写范围，再点「允许本次任务」。Chrome 可能另外询问网站权限。
3. 继续使用自己的标签。只读预览用线框和指针显示动作。插件不改网页标题、图标或系统鼠标。「需要我操作时通知我」默认开启，普通任务开始和完成都不会发通知。
4. 人工接管期间，Agent 不能读取或操作任务页。交还后，CLI 确认收到消息才恢复。任务完成会留下待命窗口供下次使用。

CLI 复用当前配置里的登录状态。没有导入、导出或读取 Cookie 的命令。网站自己的登录过期、设备校验和跨站登录仍可能需要本人处理。[查看运行方式和批量命令原理](docs/architecture.md)。

## 从只读开始

下面的命令假设 `drivemytab` 已在 PATH 里。直接使用解压目录时，换成 `./drivemytab`。逐行运行，把 `TASK` 换成 `start` 返回的编号。返回 `running` 可以跳过 `wait`。返回 `approval` 才需要运行 `wait` 并在插件里处理。若提示 `site_blocked`，请停止。

```sh
drivemytab doctor
drivemytab start https://example.org/ "查看示例页正文"
drivemytab wait TASK
drivemytab snapshot TASK text
drivemytab finish TASK
```

确认 `snapshot` 返回了说明示例域名用途的正文。网页可能已被翻译，直接按英文标题过滤可能返回空字符串。`ok: true` 表示命令执行成功，还要检查实际内容。

## 批量操作

需要点按钮或填搜索条件时，新任务要带 `--interact`。先用 `snapshot TASK controls` 看控件名。知道下一步要做什么后，可以把确定的步骤一次发完。下例使用测试页上的控件名。

```sh
drivemytab batch TASK lookup1 <<'JSON'
[["fill","Search","Alpha"],["select","Filter","Popular"],["click","Query"],["expect","New results"],["read","text","New results"]]
JSON
```

一次最多 16 步，扩展在本地核对每个控件，只返回最后需要的内容。遇到重名控件、结果未知或人工接管会立即停下。已执行的操作不会回滚，别整批重放。

## 设置和后台运行

<img src="docs/images/settings.png" width="840" alt="独立设置页，左侧管理自动执行、通知和禁止网站，右侧显示本机通信进程和扩展活动">

- **一次授权。** 自动执行绑定当前配对的 Chrome 配置，普通 HTTPS 网站无需逐个确认。每个任务仍有独立的读写范围、来源和两小时时限。只读改交互要重新发起 `--interact` 任务。关闭自动执行会停止当前任务、保留页面，并请求 Chrome 撤销全部 HTTPS 网站权限。可在 Chrome 扩展详情中核对其他授权。
- **禁止访问。** 输入域名或网址，只保存域名，同时禁止其子域名。名单只影响任务标签，不列出访问过的网站。添加当前任务的网站会停止该任务。登录如果要经过禁止的网站，任务页也会被拦截。
- **人工接管。** 登录、验证、敏感路径或无法继续的任务可能需要你处理。通知不含网站和任务内容。系统是否展示通知还取决于 Chrome 和 macOS 的设置。关闭待命窗口或重启浏览器后，可能需要手动准备窗口，授权偏好仍会保留。
- **后台运行。** CPU 和常驻内存只统计本机通信进程。设置页选中且可见时每 3 秒更新，切走即停。下方显示扩展存储、任务状态、受管标签、CLI 连接、Agent 等待状态、本次后台运行期间成功的页面命令数和上次耗时。只显示当前情况，不保存历史记录。

## 窗口还在，为什么提示准备？

展开原待命窗口后，点「收起并待命」或手动最小化即可。插件会核对原窗口和待命页，保留同一扇窗口。若提示没有窗口，先检查它是否只剩一个未固定、未分组的 DriveMyTab 待命页。

重新加载开发版扩展时，Chrome 可能把待命页替换为普通新标签页。点插件里的「已经有空窗口了？」，复制显示的本机地址。在原来那扇空窗唯一的标签里打开这个地址，再点「收起并待命」。插件不会代替你覆盖普通标签。如果原窗口已经关闭，再点「准备任务窗口」。

## 锁屏后还能工作吗？

先配对、授权并确认窗口就绪，再[锁定屏幕](https://support.apple.com/guide/mac-help/lock-the-screen-of-your-mac-mchl8e8b6a34/mac)。只要 Mac 保持唤醒、Chrome 和 Agent 继续运行、任务页仍可用，已授权的步骤可以在后台继续。遇到登录、新授权或要求本人操作的页面，需要解锁后亲自处理。[本机实测](perf/报告.md)覆盖日常 Chrome 的锁屏读取和隔离 Chrome 的批量操作。

[系统睡眠](https://support.apple.com/guide/mac-help/set-sleep-and-wake-settings-mchle41a6ccd/mac)、浏览器冻结页面或连接中断都可能让任务暂停或超时。恢复后先查 `drivemytab status TASK`，确认上一步结果，避免重复点击。DriveMyTab 不解锁电脑，也不修改电源设置。

## 目前的边界

- 每个配置同时只能运行一个任务。仅支持 HTTPS 主文档。入口地址不接受账号、密码、查询参数或片段。自动操作限制在批准的来源。
- 支持读取、普通搜索框、原生下拉框、滚动、部分同站导航和点击。支付、发消息、验证码、文件选择、复杂表单、跨域框架和要求真人点击的页面请手动操作。文字过滤和动作判断只能降低风险。
- 任务窗口在 Dock 和 Chrome 窗口菜单中仍可能可见。浏览历史、网站弹窗及系统提示由 Chrome 和网站控制。最小化窗口可能被节流。移动、恢复或混入个人标签后会暂停或失去待命状态。
- 这是普通扩展模式。产品不启动浏览器、不监听网络端口、不调用系统鼠标键盘，也不需要调试权限。关闭或断开扩展后无法接收新任务。

## 自己构建

需要 macOS、Xcode 命令行工具、Node.js 22.14+（建议 24 LTS）及 Rust 1.88+。在独立源码目录的根目录运行。构建会重建 `dist/extension`，不要在正在使用的扩展目录上构建。

```sh
npm ci --ignore-scripts
npm run check
cargo test --locked
npm test
npm run test:bridge
npm run package
```

成品在 `dist` 下。建议解压其中的 ZIP 到固定位置，再从[手动安装](#手动安装)第 2 步继续。只测试本地构建时，也可以直接加载 `dist/extension` 并使用 `dist/drivemytab`。双架构打包、性能测试和隔离浏览器测试见[测试说明](docs/testing.md)。

## 许可与贡献

使用 [MIT + No Capture 1.1](LICENSE)，原文来自 [the-shop/mitnc](https://github.com/the-shop/mitnc/tree/main)。它允许公开源码并对部分使用主体和使用方式设有限制，按协议自己的说明属于 source-available，不符合 OSI 的开源定义。第三方组件保留各自许可。提交变更前请阅读[贡献指南](CONTRIBUTING.md)。
