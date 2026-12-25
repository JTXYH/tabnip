# DriveMyTab 0.0.1

[English](#english) · [简体中文](#简体中文)

## 简体中文

这是 macOS 开发预览版。需要 Chrome 132 或更新版本。请保留整个解压目录，移动扩展目录可能导致开发版 ID 改变。通用程序包含 Apple Silicon 和 Intel 两种架构。

1. 先在存放发布包的目录核对随附的 SHA-256 校验值。建议从可信来源获取校验值，首次使用可从源码构建。开发包只做本机临时签名，未经过 Apple Developer ID 签名或公证。系统拒绝打开时，请从你已核对的源码构建，勿关闭 Gatekeeper。
2. 在 Chrome 里手动打开 `chrome://extensions`，启用开发者模式，点击「加载已解压的扩展程序」，选择解压目录中的 `extension` 文件夹。建议把 DriveMyTab 固定到工具栏。
3. 在解压目录打开终端。复制插件显示的扩展 ID，替换下方的 `EXTENSION_ID`。全程不需要 sudo。

```sh
./drivemytab install EXTENSION_ID
```

4. 点插件里的「连接本机」。运行下方配对命令，在终端输入插件显示的八位码并回车。输入时终端不会显示数字，配对码两分钟内有效。请勿把配对码发给 Agent。有多个在线配置时，使用插件显示的 `--profile` 参数。

```sh
./drivemytab pair
./drivemytab doctor
```

5. 点「准备任务窗口」。首次准备时 Chrome 可能短暂显示空窗口。之后后台任务只复用这一扇最小化窗口。通知默认关闭。没有待命窗口时，CLI 不会创建或恢复它。
6. 在终端试一次只读任务。`start` 返回任务号，在扩展里确认本次任务和网站访问权限。后面把 `TASK` 换成实际任务号。网站访问权可以从插件设置里单独撤销。

```sh
./drivemytab start https://example.org/ "查看示例页面"
./drivemytab wait TASK
./drivemytab snapshot TASK text
./drivemytab finish TASK
```

插件显示的命令默认程序在 PATH 里。你也可以一直使用 `./drivemytab` 或使用登记后返回的可执行文件绝对路径。命令行不会修改 shell 启动文件。让 Agent 使用时，将 `skills/drivemytab/SKILL.md` 作为操作指南，提供已安装程序路径，别把配对码、账号密码交给它。

**停止和卸载**　`finish` 只清理已核实的任务页，`stop` 会保留页面。先停止活动任务，再到插件设置中点「关闭待命窗口」和「断开连接」。关闭其他已连接的 Chrome 配置。运行 `./drivemytab uninstall`，最后在 Chrome 扩展管理页手动移除 DriveMyTab。浏览记录和登录状态仍由 Chrome 管理。

## English

This macOS developer preview requires Chrome 132 or newer. Keep the extracted directory in place. Moving an unpacked extension can change its ID. The universal binary includes both Apple Silicon and Intel slices.

1. Verify the archive against a checksum obtained from a trusted source using `shasum -a 256 -c SHA256SUMS`. The preview has a local ad hoc signature only. There is no Apple Developer ID signature or notarization. If macOS blocks the download, build from reviewed source. Keep Gatekeeper enabled.
2. Open `chrome://extensions` in the intended Chrome profile, enable Developer mode and choose **Load unpacked**. Select the extracted `extension` directory. Pin DriveMyTab to the toolbar.
3. In a terminal in this directory run `./drivemytab install EXTENSION_ID`, replacing the placeholder with the ID in the popup. No sudo is needed. Use `./drivemytab` in place of `drivemytab` in the displayed commands if the executable is not on PATH.
4. Click **Connect**, run `./drivemytab pair`, enter the 8 digits in the terminal and press Return within two minutes. The terminal hides your input. Never send this code to the agent. For multiple profiles use the displayed `--profile ID`. Run `./drivemytab doctor` to test both sides.
5. Click **Prepare task window** once. Chrome can briefly show this empty window during setup. Background tasks only reuse it while minimized. Notifications are off by default.
6. Run the read-only example below. Approve the task and site in the extension. Replace TASK with the returned ID. Revoke individual sites in settings.

```sh
./drivemytab start https://example.org/ "Inspect example"
./drivemytab wait TASK
./drivemytab snapshot TASK text
./drivemytab finish TASK
```

The install command reports the stable host path. It leaves shell configuration untouched. Give your agent that path and the guide in `skills/drivemytab/SKILL.md`. Never share credentials.

To uninstall, finish or stop outstanding work. Close standby from the extension settings and disconnect all paired profiles. Run `./drivemytab uninstall`, then remove the extension from Chrome. Stop preserves task pages. Chrome retains its own history and sessions.
