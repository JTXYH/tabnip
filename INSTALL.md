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

5. 点插件右上角「设置」。先把不允许 Agent 访问的域名加到「禁止访问的网站」，子域名也会一起禁止。想免去日常确认时，开启「自动执行任务」，亲自确认 Chrome 的全部 HTTPS 网站权限。此后已配对的 Agent 可以读取已登录页面，带 `--interact` 的任务还可以操作网页。仅对可信的本机环境和 Agent 开启。保留手动审批时，直接点「准备窗口」。
6. 首次启用自动执行会准备一个最小化窗口，Chrome 可能短暂显示空窗。若窗口关闭，需手动再准备。通知默认开启，仅在需要你处理时提醒。设置页显示任务和本机通信进程的占用。关闭自动执行会停止当前任务、保留页面并请求撤销整批网站权限。可在 Chrome 的扩展详情里管理网站访问权。
7. 在终端试一次只读任务。将 `TASK` 换成返回的任务号。`start` 返回 `running` 时直接读取，返回 `approval` 时运行一次 `wait`，在插件里完成必要的确认。`site_blocked` 表示网站已被禁止，请停止。

```sh
./drivemytab start https://example.org/ "查看示例页面"
./drivemytab wait TASK
./drivemytab snapshot TASK text
./drivemytab finish TASK
```

插件显示的命令默认程序在 PATH 里。你也可以一直使用 `./drivemytab` 或使用登记后返回的可执行文件绝对路径。命令行不会修改 shell 启动文件。让 Agent 使用时，将 `skills/drivemytab/SKILL.md` 作为操作指南，提供已安装程序路径，别把配对码、账号密码交给它。

**复用原窗口**　如果待命窗口已展开，点「收起并待命」或手动最小化。若重新加载后 Chrome 把它换成了普通新标签页，在插件里展开「已经有空窗口了？」，将给出的地址复制到原来那扇空窗的唯一标签里打开，再点「收起并待命」。

**更新和卸载**　`finish` 只清理已核实的任务页，`stop` 会保留页面。先停止活动任务，再到插件设置中点「关闭窗口」和「断开连接」。断开其他已连接的配置。更新时核对新包，保持原扩展目录和 ID，替换文件并重新登记本机程序，在扩展管理页点「重新加载」后重新连接。卸载时运行 `./drivemytab uninstall`，最后在 Chrome 扩展管理页手动移除 DriveMyTab。浏览记录和登录状态仍由 Chrome 管理。

## English

This macOS developer preview requires Chrome 132 or newer. Keep the extracted directory in place. Moving an unpacked extension can change its ID. The universal binary includes both Apple Silicon and Intel slices.

1. Verify the archive against a checksum obtained from a trusted source using `shasum -a 256 -c SHA256SUMS`. The preview has a local ad hoc signature only. There is no Apple Developer ID signature or notarization. If macOS blocks the download, build from reviewed source. Keep Gatekeeper enabled.
2. Open `chrome://extensions` in the intended Chrome profile, enable Developer mode and choose **Load unpacked**. Select the extracted `extension` directory. Pin DriveMyTab to the toolbar.
3. In a terminal in this directory run `./drivemytab install EXTENSION_ID`, replacing the placeholder with the ID in the popup. No sudo is needed. Use `./drivemytab` in place of `drivemytab` in the displayed commands if the executable is not on PATH.
4. Click **Connect**, run `./drivemytab pair`, enter the 8 digits in the terminal and press Return within two minutes. The terminal hides your input. Never send this code to the agent. For multiple profiles use the displayed `--profile ID`. Run `./drivemytab doctor` to test both sides.
5. Click **Settings** in the top-right corner of the popup. Add domains under **Blocked sites** first. This covers subdomains. To skip routine approvals, turn on **Run tasks automatically** and confirm Chrome’s one-time request for all HTTPS sites yourself. This allows the paired agent to read signed-in pages and use supported controls with `--interact`. Enable it only if you trust the local account and agent. For individual task approval, leave it off and click **Prepare window**.
6. Enabling automatic tasks first prepares a minimized window if needed. Chrome may briefly show it during setup. Prepare it again if it closes. Reminders are on by default for tasks needing your help. Settings shows task activity and local host resource use. Turning automatic tasks off stops the task, keeps its page and requests removal of the broad access grant. Manage remaining grants in Chrome’s extension details.
7. Try the read-only example below, replacing TASK with the returned ID. Skip `wait` if `start` returns `running`. For `approval`, run one `wait` and review the request in the popup. Stop on `site_blocked`.

```sh
./drivemytab start https://example.org/ "Inspect example"
./drivemytab wait TASK
./drivemytab snapshot TASK text
./drivemytab finish TASK
```

The install command reports the stable host path. It leaves shell configuration untouched. Give your agent that path and the guide in `skills/drivemytab/SKILL.md`. Never share credentials.

If the standby window is visible, minimize it or click **Minimize & resume**. If an extension update left a regular New Tab in its place, expand **Already have an empty window?** in the popup. Open the address shown there in the only tab of that empty window and click **Minimize & resume**.

To update or uninstall, finish or stop outstanding work. Close the standby window from Settings and disconnect all profiles. For an update, verify the new package, replace the files in the same location, register the host again with the same ID, reload the extension and reconnect. To uninstall, run `./drivemytab uninstall`, then remove the extension from Chrome. Stop preserves task pages. Chrome retains its own history and sessions.
