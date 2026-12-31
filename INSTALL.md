# Tabnip 0.0.1

[简体中文](#简体中文) · [English](#english) · [JTXYH/tabnip](https://github.com/JTXYH/tabnip)

## 简体中文

需要 **macOS 13+ 和 Chrome 132+**。先在 [GitHub Releases](https://github.com/JTXYH/tabnip/releases) 确认已有正式版，再下载同版的 `Tabnip-<版本>-macos-universal.zip` 和 `SHA256SUMS`。通用包适用于 Apple 芯片和 Intel，已包含 Mac 应用、本机程序和扩展。

### 让 AI 协助安装

把安装包路径和下面的提示词发给能使用本机终端的 AI 助手。助手会在当前客户端保存跨项目通用的浏览器偏好和卡片设置。

```text
请用同版 SHA256SUMS 校验 Tabnip 安装包。校验失败就停下说明。
校验通过后，只按包内的中文指南 AI_INSTALL.zh-CN.md 安装。
保留已有配对、设置和任务。请把 Tabnip 设为浏览器任务的默认工具。
将日常指令和 tabnip_card 服务写入当前客户端的用户级配置，已有相同内容就复用。
在项目外回查配置，再用一个只读任务验证连接和进度卡片。
```

[查看中文 AI 安装指南](AI_INSTALL.zh-CN.md)

### 检查安装包

1. 在下载目录运行 `shasum -a 256 文件名.zip`，把文件名换成实际下载的 ZIP 名。与 `SHA256SUMS` 中该文件对应的值比较。清单还列出了其他发布文件，无需全部下载。
2. 校验通过后解压到固定目录。正式版的 `BUILD.json` 中 `distribution` 应为 `release`，Mac 应用经过 Developer ID 签名和 Apple 公证。`local` 和 `test` 是本地构建。校验失败或系统拦截时停止，保留系统保护。

### 安装 Mac 应用

将 `Tabnip.app` 拖入「应用程序」或个人的 `~/Applications`，打开「连接」页。在 Mac 应用中登记扩展，在 Chrome 中确认首次配对，无需终端。

「在程序坞中显示」和「在菜单栏中显示」可分别开关，设置立即生效。默认只显示程序坞图标。开启菜单栏图标后，点一下小猫即可打开管理窗口，已最小化的窗口会还原。在「连接」或「设置」页右下角点「退出 Tabnip」，或按 ⌘Q。关闭菜单栏图标时，关窗就会退出管理应用。即使两个图标都隐藏，也能从「应用程序」重新打开 Tabnip。退出管理应用不会中断 Chrome 任务。

Mac 窗口可见时，应用默认每 3 秒检查一次连接。切到 Chrome 操作时，只要 Mac 窗口仍可见，状态就会继续更新。在「设置 → 连接状态刷新」里可选 1、3、5 或 10 秒。窗口被完全遮住或最小化时暂停检查，重新显示时立即检查。

### 加载、登记和配对

扩展需要 Chrome 的 [`debugger` 调试权限](https://developer.chrome.com/docs/extensions/reference/api/debugger)。安装或更新时若 Chrome 要求确认，请核对新增权限后再决定是否启用。无需修改 Chrome 启动参数或开放远程调试端口。交互任务在悬停和部分点击时自动连接任务标签页，动作结束立即断开。助手也可用 `click TASK REF ID --cdp` 为单次普通点击指定鼠标输入，无需另开调试模式。连接期间，该配置下的所有 Chrome 窗口都会显示调试提示条，点「取消」会断开调试连接。

1. 点「导出扩展」，选一个固定位置，例如 `~/Applications`。应用会新建 `Tabnip-extension` 文件夹，已有文件夹不会被覆盖。也可以直接用通用包内的 `extension/`，或单独下载同版 `Tabnip-<版本>-chrome.zip`，核对 SHA-256 后解压到固定位置。只启用一份扩展。
2. 在 `chrome://extensions` 开启「开发者模式」，点「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的扩展文件夹。固定 Tabnip，打开工具栏弹窗，点「复制 ID」复制 32 位扩展 ID。
3. 在 Mac 应用粘贴 ID，也可以选择同版扩展文件夹预填。核对 ID 与弹窗一致，点「登记扩展」。如果已有登记，请按[更新和卸载](#更新和卸载)中的步骤操作。
4. 在 Chrome 的 Tabnip 弹窗点「连接本机」。首次连接时，在两分钟内点「确认配对」即可。超时后重新连接，已配对的配置可直接连接。Mac 应用的「连接」页会自动更新，多个配置可按 12 位配置编号区分。
5. 看到「Chrome 已连接」就可以发起任务。普通任务按需创建最小化窗口，Chrome 可能短暂显示空窗。新配置默认直接执行 HTTP 和 HTTPS 任务，升级沿用原来的选择。

**配对不匹配**　仅在扩展明确提示不匹配时，先结束该配置的任务并断开连接。在 Mac 应用「设置 → 重置配对」中输入弹窗给出的 12 位配置编号，核对后确认。这会删除该配置的本机配对及任务凭据。回到 Chrome 重新连接并配对。更换扩展目录无需重置配对。

### 可选的命令行方式

在通用包解压目录打开终端。将 `EXTENSION_ID` 换成弹窗中的 32 位 ID，运行 `./tabnip install EXTENSION_ID`。只为当前用户登记，无需 `sudo`，也不会修改 `PATH`。可将返回的 `binary` 路径和 [Agent 操作指南](skills/tabnip/SKILL.md) 一并交给助手。

在 Chrome 的 Tabnip 弹窗点「连接本机」。首次连接时，在两分钟内点「确认配对」即可。超时后重新连接，已配对的配置可直接连接。多个配置在线时，运行 `./tabnip profiles` 查看编号，在后续命令中通过 `--profile ID` 指定同一配置。用 `./tabnip doctor` 核对 `ok: true`，并确认 `cliVersion`、`hostVersion` 和 `extensionVersion` 三个版本一致。空闲时即使显示 `prepared: false`，也可以直接发起任务。

沙箱报 `access_denied` 表示访问受限，旧版也可能误报 `offline` 或 `unpaired`。获准后，在本机沙箱外对同一配置仅运行只读命令 `./tabnip doctor`。无法复核时连接状态未知，确认离线后再重连。

### 验证只读任务

可以请助手按 [AI 安装指南](AI_INSTALL.zh-CN.md#只读验收和收尾)验证，也可以在通用包解压目录自己运行以下命令。

```sh
./tabnip start https://example.org/ "查看示例页正文"
```

把 `TASK` 换成响应中的 `task` 值。若为 `approval`，运行一次 `./tabnip wait TASK`，核对网站和只读范围后在弹窗点「允许」。若为 `site_blocked`，停止操作。进入 `running` 后，逐行运行下面的命令。先确认 `text` 说明了示例域名的用途，再清理本次任务，即使内容不符合预期也要清理。

```sh
./tabnip snapshot TASK text
./tabnip finish TASK
```

### 可选的快捷命令

应用安装时会尝试创建 `~/.local/bin/tabnip`，同名文件会保留。使用命令行安装时可选 `./tabnip install EXTENSION_ID --link`。

如果 `$HOME/.local/bin` 已在 `PATH` 里，并且 `command -v tabnip` 没有返回同名命令，可以创建一个符号链接。卸载后只移除自己创建且已核对目标的链接。

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$HOME/Library/Application Support/Tabnip/tabnip" "$HOME/.local/bin/tabnip"
tabnip --version
```

### 对话卡片

需要 Node.js 22.14+ 和支持在会话中显示 MCP Apps 的客户端。遵循 [Tabnip 指南](skills/tabnip/SKILL.md)的助手会把同一对话的任务放在一张卡片里。没有有效的对话标识时，每个任务单独显示。卡片不获取网页画面、网址或表单内容。单独在终端执行命令不会向对话发消息。

1. AI 安装时，助手会[配置当前客户端](AI_INSTALL.zh-CN.md#配置当前客户端)。手动安装后也可让助手单独完成这一步。若自己配置，请在客户端的**用户级**设置添加本机服务 `tabnip_card`，选择 **stdio**。命令用 `command -v node` 返回的绝对路径，参数为 `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`。按实际安装位置调整路径。
2. 用 `"$HOME/Library/Application Support/Tabnip/tabnip" doctor` 检查连接。卡片直接用这个路径，快捷命令可省略。重启服务后，确认 `tabnip_card_show` 的 `task` 必填、`group` 可选。让助手执行上面的只读任务。助手在等待审批或读取前，用完整的 `progressCard.arguments` 显示卡片。同一对话只在首次遇到该 `group` 时调用一次工具，后续同组任务自动加入。若看不到卡片，先检查工具列表，沿用原任务并用文字汇报。
3. 首次调用后，Codex 在会话中显示进度。点单任务标题查看最近操作。全部结束时自动收起，点箭头可回看。需要逐次批准时，在 Chrome 审核。多任务卡片默认展开，按编号选择任务。点任务总数收起列表后，进度刷新时仍保持收起。点「预览」可在 Chrome 查看任务页，助手继续运行。助手发起交接后，点「接管」，核对网站并完成操作，再在 Chrome 的 Tabnip 里点「交还」。原任务恢复 `running` 后助手继续。
4. 卡片默认每秒刷新。可将服务环境变量 `TABNIP_CARD_INTERVAL_MS` 设为 500 至 1500 之间的整数，单位为毫秒。无效时使用 1000。

### 设置与窗口恢复

预览时，任务页会挡住手动点击、输入和滚动。请用扩展弹窗或底部操作条点「接管」，看到「由你操作」后再操作网页。点「交还」恢复保护。安装验收只需上面的只读任务，无需运行终端命令或发布内容。

点弹窗右上角的齿轮直接打开「设置」，点左上角的 Tabnip 进入管理页。可以先添加「禁止访问的网站」并保存，子域名也会被禁止。默认在本机保留 7 天操作历史，可在「常用设置」里调整、清空或关闭记录。任务有效期默认 2 小时，可自定义 1–525,600 分钟或选「不限制」。默认只影响新任务，勾选同步后按各任务原开始时间重算。已超时的任务会停止并保留页面。在「高级设置」中，任务数和普通命令行连接数可分别填正整数或 `0`（默认不限制）。已有上限会保留，普通连接满额时仍可查询或停止任务。这里也能调整写操作、等待时间、记录容量和性能刷新频率。[了解记录内容](PRIVACY.md#简体中文)

扩展只声明 HTTP 和 HTTPS 网站访问权限。文件网址访问可保持关闭。Chrome 可能在安装或更新时提示确认。新配置在首次配对后默认开启「自动执行任务」，范围为「HTTP + HTTPS」。在「设置 → 常用设置」中可改为逐次审批或只选一种协议。已配对的助手可在所选范围内直接启动任务，在已登录的网站上读取页面或用 `--interact` 填写表单、上传文件和发布内容。无需按网站再次授权。旧版已开启自动执行的用户会保留原范围。若只选过 HTTPS，改选两种协议后保存即可。HTTP 不加密，请勿传入敏感信息。关闭自动执行会停止所有任务并保留页面。扩展本身的网站访问权限由 Chrome 管理。

弹窗显示「暂无后台任务」和「已连接」时，可以直接发起任务。若没有任务窗口，Tabnip 会按需创建。要查看窗口状态，请在管理页的「当前任务」里清空搜索和筛选。没有任务时，这里会根据窗口状态显示「提前准备窗口」「收起」或「关闭窗口」。要最小化已展开的窗口，也可以直接在待命页点「收起」。

扩展的「设置 → 常用设置」中有两个独立的窗口选项，默认都开启。

- **交还后最小化窗口**　交还时收起因接管而展开的窗口。关闭并保存后，从下次交还起窗口会保持展开，包括你正在接管的任务。
- **任务完成后自动关闭窗口**　最后一个任务成功执行 `finish` 后，Tabnip 会关掉空闲窗口。想复用窗口就关闭此选项并保存。用 `stop` 留下的页面会保留。

**每个 Chrome 配置同时最多有一个在用的任务窗口。** 多个任务可以分组并行。如果能核实 `stop` 留下的标签，新任务会复用原窗口，保留页不受影响。若发现多个待命页、原待命页被移动、窗口混入未登记标签或仍有任务依赖原窗口，Tabnip 不会接管或关闭这些标签。先检查 `tabnip status`，保留其他任务。

如果更新后原窗口还在，待命页却丢失了，直接发起一次正常任务即可。发起或批准时，Tabnip 会再次确认原窗口编号、待命页确已丢失且没有在用的任务标签，然后创建最小化的新任务窗口。原窗口和全部标签保持原样。`doctor`、`status` 和重连不会触发这项替换。若仍需手动处理，可在没有任务时点击管理页的「提前准备窗口」，按提示选择「重新准备」。恢复窗口不会扩大网站权限。

如果更新后待命页变成了普通新标签页，请先确认没有任务、没有其他待命窗口，且原窗口只剩一个空白标签。复制管理页的地址，把末尾的 `options.html` 换成 `idle.html`，在原空白标签里打开这个地址，再点「收起」。请勿覆盖日常标签。

### 更新和卸载

先结束所有任务。`finish` 关闭核实过的任务页，`stop` 保留页面。在每个已连接的 Chrome 配置中打开「设置」，点「断开连接」。确认前核对任务和窗口数量。默认关闭全部核实过的 Tabnip 窗口。取消勾选可保留页面，点「取消」则保持连接。确认后该配置的未完成任务都会结束。普通窗口、混有个人标签的窗口和其他配置的窗口都会保留。意外掉线不会触发批量关闭。旧版没有确认框时，请先在管理页手动关闭待命窗口。

- **原 ID 更新**　核验安装包，替换「应用程序」中的 Tabnip，在 Mac 应用的「设置」里点「更新本机程序」。也可在新包目录用原 ID 运行 `./tabnip install EXTENSION_ID`。扩展沿用原渠道更新。开发预览版在原目录替换文件，再到 `chrome://extensions` 重新加载。重新连接并检查版本。
- **更换扩展**　移动文件夹可能改变扩展 ID。确认要换目录时，在 Chrome 停用旧版并加载新版，先保留旧版数据。在 Mac 应用的「连接」页展开「Chrome 扩展」，点「更换扩展」，粘贴新 ID 或选择同版扩展文件夹，核对原登记和 Chrome 显示的新 ID 后确认。命令行可用 `./tabnip switch-extension OLD_ID NEW_ID`。只有新 ID 能连接。旧配对保留，新扩展需重新配对，旧扩展的记录、禁止名单和自动执行授权不会转移。请重新检查网站限制，再开始任务。
- **登记异常**　若原 ID 与预期不符、来源不明或文件损坏，请保留已有登记并检查安装。普通 `install` 不会覆盖其他 ID。
- **助手设置**　Mac 卸载器不会修改客户端的用户配置。卸载时可让助手仅移除已核对属于本次安装的 `tabnip_card` 条目和 Tabnip 日常指令，保留其他设置。
- **卸载**　打开 Tabnip.app，点「卸载 Tabnip」并确认。本机程序、登记、配对和指向本机程序的命令链接会被移除。标准安装位置的应用会移到废纸篓。若提示手动移除，请在访达拖入废纸篓。也可在安装包目录运行 `./tabnip uninstall` 后手动移除应用。最后到 `chrome://extensions` 手动移除 Tabnip。Chrome 保留它管理的浏览记录和登录状态。

## English

Use **macOS 13+ and Chrome 132+**. Check [GitHub Releases](https://github.com/JTXYH/tabnip/releases) for a published version, then download `Tabnip-<version>-macos-universal.zip` and `SHA256SUMS` together. The universal package supports Apple silicon and Intel and includes the app, CLI and extension.

### AI-assisted setup

Send the package path and this prompt to an AI assistant with terminal access. The assistant saves your browser preference and card settings across projects in this client.

```text
Check my Tabnip package against the matching SHA256SUMS. Stop if verification fails.
Use only AI_INSTALL.md in the verified package as the setup guide.
Keep existing pairing, settings and tasks. Use Tabnip by default for browser tasks.
Save the daily instructions and tabnip_card service in this client's user-level settings.
Reuse matching entries. Check the setup outside any project, then verify the connection
and card with one read-only task.
```

[Read the English AI setup guide](AI_INSTALL.md)

### Check the package

1. Run `shasum -a 256 filename.zip` in the download folder, substituting the actual ZIP filename. Compare the result with the matching entry in `SHA256SUMS`. You can skip the other files listed there.
2. After verification, extract the archive to a permanent folder. Public releases have `distribution` set to `release` in `BUILD.json` and a Developer ID signed, Apple-notarized app. The `local` and `test` labels identify local builds. Stop if verification fails or macOS blocks the app. Keep system protections enabled.

### Install the Mac app

Drag `Tabnip.app` into Applications or `~/Applications` and open **Connection**. Load the extension in Chrome. Register the extension in the Mac app and confirm the first pairing in Chrome. No terminal is needed.

**Show in Dock** and **Show in menu bar** take effect independently. Only the Dock icon is on by default. Click the cat in the menu bar once to open or restore the manager. Choose **Quit Tabnip** at the bottom right of **Connection** or **Settings**, or press ⌘Q. With the menu bar icon off, closing the window quits the manager. Open Tabnip from Applications to restore either icon. Quitting the manager leaves Chrome tasks running.

The Mac app checks the connection every three seconds while its window is visible, even when Chrome has focus. Choose 1, 3, 5 or 10 seconds in **Settings → Refresh connection status**. Checks pause when the window is minimized or fully covered and resume as soon as it becomes visible.

### Load, register and pair

The extension requires Chrome’s [`debugger` permission](https://developer.chrome.com/docs/extensions/reference/api/debugger). If Chrome prompts during installation or an update, review the permissions before enabling Tabnip. No launch flags or remote debugging port are needed. Interactive tasks attach to the task tab for hover and some clicks, then detach immediately. Agents can choose browser mouse input for a single eligible click with `click TASK REF ID --cdp`. Chrome shows a warning in every window of that profile while attached. **Cancel** ends the debugging session.

1. Click **Export Extension** and choose a permanent location such as `~/Applications`. The app creates a new `Tabnip-extension` folder and preserves existing folders. You can also use the bundled `extension/` folder or verify the SHA-256 of the matching `Tabnip-<version>-chrome.zip` and extract it to a permanent location. Enable only one copy.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. Pin Tabnip, open its toolbar popup and click **Copy ID** to copy the 32-letter extension ID.
3. In the Mac app, paste the ID or select the matching extension folder to fill it in. Check it against the popup, then click **Register Extension**. If an extension is already registered, see [Update and uninstall](#update-and-uninstall).
4. Click **Connect** in the Tabnip popup in Chrome. For a new profile, click **Confirm pairing** within two minutes. Reconnect if the request expires. Paired profiles reconnect directly. The Mac app refreshes automatically. Use the 12-character profile ID to distinguish connections.
5. Once you see **Chrome connected**, you can start a task. Tabnip creates a window when needed. New profiles run HTTP and HTTPS tasks automatically. Upgrades keep your current choice. For ordinary tasks Chrome may briefly show an empty window before minimizing it.

**Pairing mismatch** — Only if the extension reports a mismatch, end tasks and disconnect the affected profile. Open **Settings → Reset Pairing** in the Mac app, enter the 12-character profile ID from the popup and confirm. This removes the local pairing and task credentials for that profile. Reconnect in Chrome and pair again. Changing the extension folder does not require a reset.

### Optional command line setup

Open Terminal in the extracted universal package. Replace `EXTENSION_ID` with the 32-letter ID from the popup and run `./tabnip install EXTENSION_ID`. Registration is per user and requires no `sudo` or changes to `PATH`. Save the returned `binary` path for your assistant along with the [agent guide](skills/tabnip/SKILL.md).

Click **Connect** in the Tabnip popup in Chrome. For a new profile, click **Confirm pairing** within two minutes. Reconnect if the request expires. Paired profiles reconnect directly. For multiple profiles, use `./tabnip profiles` and specify the same `--profile ID` on subsequent commands. Run `./tabnip doctor` and check for `ok: true` and matching `cliVersion`, `hostVersion` and `extensionVersion`. You can start a task even if an idle profile reports `prepared: false`.

In a sandbox, `access_denied` means access is restricted. Older versions may also report `offline` or `unpaired` in error. With permission, repeat only the read-only `./tabnip doctor` check for the same profile on the Mac outside the sandbox. If you cannot verify the connection, its status is unknown. Reconnect only if the check confirms the profile is offline.

### Verify a read-only task

Ask your assistant to [verify a sample read](AI_INSTALL.md#verify-one-read-and-clean-up), or run these commands yourself in the extracted universal package.

```sh
./tabnip start https://example.org/ "Read a public page"
```

Replace `TASK` with the `task` value in the response. On `approval`, run `./tabnip wait TASK` once. Review the site and read-only scope, then click **Allow** in the popup. Stop on `site_blocked`. Once `running`, execute the following commands one at a time. Check that `text` explains the purpose of the example domain. Finish the running task even if the text is unexpected.

```sh
./tabnip snapshot TASK text
./tabnip finish TASK
```

### Optional command shortcut

The Mac installer attempts to create `~/.local/bin/tabnip` while preserving existing commands. CLI users can select this with `./tabnip install EXTENSION_ID --link`.

If `$HOME/.local/bin` is on `PATH` and `command -v tabnip` finds no existing command, you can create a symbolic link. After uninstalling, remove only a link you created and verified.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$HOME/Library/Application Support/Tabnip/tabnip" "$HOME/.local/bin/tabnip"
tabnip --version
```

### Chat card

Use Node.js 22.14+ and a client that renders MCP Apps. Assistants following the [Tabnip guide](skills/tabnip/SKILL.md) show one card per conversation. Without a valid chat ID, each task gets a separate card. The card shows progress without receiving page images, URLs or form values. A standalone terminal cannot post to chat.

1. AI-assisted setup [configures this client](AI_INSTALL.md#configure-this-client). Your assistant can also do this step alone after a manual install. For manual configuration, add a local **stdio** server named `tabnip_card` in the client's **user-level** settings. Use the absolute path from `command -v node` and the argument `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`. Adjust the app path if needed.
2. Check `"$HOME/Library/Application Support/Tabnip/tabnip" doctor`. The card uses this path directly. The shortcut is optional. Restart the service and check that `tabnip_card_show` requires `task` and accepts `group`. Ask your assistant to perform the read-only check above. It passes the complete `progressCard.arguments` before waiting or reading. Call the tool once per `group` in this chat. Later tasks in the same group join automatically. If the card is missing, check the client’s tool list and continue with text updates on the same task.
3. The first call shows an inline card in supported Codex clients. Click a single task’s title to see recent actions. When the last task ends, the card collapses. Click the arrow to review it. Review any approval prompt in Chrome. Cards with multiple tasks expand automatically. Choose a task by number. Click the task count to collapse the list. It stays collapsed as progress updates. Click **Preview** to watch the tab in Chrome while the assistant keeps working. When the assistant requests help, click **Take over**. Check the site, complete the step and click **Return** in Tabnip in Chrome. The assistant continues once the original task returns to `running`.
4. The card refreshes once a second by default. Set the server environment variable `TABNIP_CARD_INTERVAL_MS` to an integer from 500 to 1500 milliseconds. Invalid values fall back to 1000.

### Settings and window recovery

During preview, the protected task page blocks manual clicks, typing and scrolling. Choose **Take over** in the popup or the bottom bar and wait for **You’re in control**. **Return** restores the guard. Installation only needs the read-only test above. No web terminal input or publication is required.

The gear in the popup opens **Settings** directly. Click **Tabnip** in the upper left to open the dashboard. Add any **Blocked sites** and save. This also covers subdomains. History stays local for seven days by default. Adjust, clear or disable it under **General**. Tasks expire after two hours by default. Choose 1–525,600 minutes or **No limit**. Only new tasks change unless you opt in existing tasks. Applying a shorter duration counts from each original start and stops overdue tasks without closing their tabs. Under **Advanced**, set separate limits for tasks and ordinary CLI connections. Enter a positive integer or `0` (no limit by default). Upgrades keep saved limits. Status and stop remain available when ordinary connections are full. You can also adjust writes, waits, history capacity and the refresh interval. [See what gets recorded](PRIVACY.md#english)

The extension declares site access for HTTP and HTTPS only. Leave file URL access off. Chrome may ask for confirmation during installation or updates. After pairing, new profiles default to **Run tasks automatically** for **HTTP + HTTPS**. In **Settings → General** you can select one protocol or switch to individual approval. Paired programs can start tasks on signed-in sites in that scope without a first-visit prompt. With `--interact` they can fill forms, upload files and publish. An upgrade keeps the previous automation scope. For an existing HTTPS-only profile, select both protocols and save. Avoid sensitive data over HTTP. Disabling automation stops tasks and keeps their pages. Chrome manages the underlying site permissions.

When the popup shows **No background tasks** and **Connected**, you can start a task. Tabnip creates a window if needed. To check the window, clear the search and filters under **Active tasks** on the dashboard. When there are no tasks, you’ll see **Prepare window now**, **Minimize** or **Close window**, depending on the window’s state. You can also click **Minimize** on the standby page.

The extension has two independent window options under **Settings → General**. Both are on by default.

- **Minimize the window on return** minimizes a window that Tabnip restored for a takeover. Turn it off and save to keep the window visible the next time you return control, even for a task you already control.
- **Close the window after tasks finish** closes the empty task window after the final successful `finish`. Turn it off and save to reuse the window. Pages kept with `stop` stay open.

**Tabnip uses one active task window per Chrome profile.** Parallel tasks use separate groups. If Tabnip can verify tabs kept by `stop`, new tasks reuse the window and leave those tabs untouched. A moved or duplicate standby page, unrelated tabs in a recognized window or tasks still using a lost window can block recovery. Check `tabnip status` and leave other tasks alone.

If an update removes the standby page but leaves its window open, start a task as usual. On start or approval, Tabnip can prepare a minimized replacement after checking the old window ID, the absence of a standby page and the absence of live task tabs twice. The old window and all its tabs stay untouched. Reconnecting, `doctor` and `status` do not trigger this replacement. With no remaining tasks, **Prepare window now → Prepare new window** on the dashboard is a manual fallback. Recovery leaves site permissions unchanged.

If an update replaced the standby page with a regular New Tab, you can restore the original window. Check that there are no active tasks or other standby windows and that the original window contains only one blank tab. Copy the dashboard address, change the final `options.html` to `idle.html`, open that address in the blank tab and click **Minimize**. Leave personal tabs alone.

### Update and uninstall

End all tasks first. `finish` closes the verified task page and `stop` keeps it open. In each connected Chrome profile, click **Disconnect** in **Settings**. Review the task and window counts. Confirming ends remaining tasks in this profile and closes all verified Tabnip windows by default. Uncheck the box to keep the pages open or click **Cancel** to stay connected. Ordinary windows, windows with personal tabs and other profiles stay untouched. Unexpected connection loss never triggers this cleanup. On older versions without a prompt, close the standby window on the dashboard first.

- **Same ID** — Verify the new package and replace the app in Applications. In the Mac app, open **Settings** and update the bridge, or run `./tabnip install EXTENSION_ID` from the new package with the original ID. Update the extension through its original channel. For an unpacked preview, replace files in the original directory and reload at `chrome://extensions`. Reconnect and check versions.
- **Change Extension** — Moving the folder can change the extension ID. For an intentional move, disable the old copy in Chrome and load the new one. Keep the old copy for now. In the Mac app, open **Connection → Chrome Extension → Change Extension**. Paste the new ID or select the matching folder. Compare the existing registration and the new ID shown by Chrome before confirming. The CLI equivalent is `./tabnip switch-extension OLD_ID NEW_ID`. Only the new ID can connect. Old pairings remain on disk. Pair the new extension and review site restrictions before starting tasks. Task history, blocked sites and automatic access stay with the previous extension.
- **Unexpected registration** — If the previous ID differs from what you expected or the registration is unfamiliar or damaged, leave it in place and inspect the installation. Ordinary `install` refuses to replace a different ID.
- **Assistant settings** — The Mac uninstaller leaves client settings intact. When uninstalling, you can ask your assistant to remove only the verified `tabnip_card` entry and daily instructions for this installation. Keep other preferences.
- **Uninstall** — Open Tabnip.app, select **Uninstall Tabnip** and confirm. This removes the local bridge, registration, pairings and matching command link. The app moves to the Trash from standard installation locations. If prompted, move it there manually. CLI users can run `./tabnip uninstall` from the package directory and then move the app to the Trash. Remove the extension separately at `chrome://extensions`. Chrome retains its own history and sessions.
