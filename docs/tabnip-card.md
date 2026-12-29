# Tabnip 对话进度卡片 · Task progress in chat

[简体中文](#简体中文) · [English](#english)

## 简体中文

在支持 MCP Apps 的客户端里连接一次服务，使用 [Tabnip 操作指南](../skills/tabnip/SKILL.md)的助手就会为每个新任务自动显示一张卡片。终端执行 `start` 时会返回卡片参数，显示卡片需要助手在对话中调用工具。可以随时要求助手只用文字汇报。

你能看到助手正在做什么、已执行几步。执行一批已知步骤时，卡片会显示「第 2 步，共 3 步」这样的进度。没有总步数时只显示已执行的步数。

小猫固定在右侧草地上。它会根据任务动作翻书、举起放大镜或敲键盘，在等待接管时挥爪，交给你操作后打盹。画面跟随客户端的深浅色和减少动态效果设置。任务结束后，如果卡片收到过步数，会保留最后一次记录。

### 连接客户端

使用 [AI 安装提示词](../README.zh-CN.md#让-ai-帮你安装)时，助手会把卡片服务和日常指令一起保存到当前客户端的用户级配置。已经安装但换个项目就没有卡片时，可以直接请助手[补齐用户级配置](../AI_INSTALL.zh-CN.md#配置当前客户端)，无需重新安装或配对。以下步骤供手动配置时参考。

1. 在 Mac 上安装 Tabnip 并连接 Chrome。用 `"$HOME/Library/Application Support/Tabnip/tabnip" doctor` 核对连接。卡片直接使用这个程序，不依赖 `~/.local/bin` 下的快捷方式。
2. 使用 Node.js 22.14 或更新版本。在支持 MCP Apps（对话内交互组件）的客户端里添加本机标准输入输出服务。命令填 `node`，参数填 `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`。如果客户端找不到 Node，用 `command -v node` 返回的完整路径。如果应用装在其他位置，请用实际的绝对路径。使用源码时，参数改用仓库内 `scripts/tabnip-card/mcp.mjs` 的绝对路径。
3. 选择用户级设置。Codex 使用 `CODEX_HOME` 下的 `config.toml`（默认 `~/.codex/config.toml`）。如果客户端使用 JSON，把下面的 `tabnip_card` 条目合并到原有列表。检查 `tabnip_card_show` 是否要求传入 `task`。

```json
{
  "mcpServers": {
    "tabnip_card": {
      "command": "node",
      "args": ["/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs"]
    }
  }
}
```

### 查看进度和接管

试着对助手说「用 Tabnip 只读查看 https://example.org/ 的用途，读完结束任务」。无需提到卡片。

1. 助手运行一次 `tabnip start 'URL' 'SUMMARY' --name 'NAME'`，需要网页交互时才加 `--interact`。启动失败就按实际原因处理，已有任务沿用原任务号。
2. 启动成功后，助手在 `wait` 或首次读取前调用一次 `tabnip_card_show`，只传 `progressCard.arguments`，例如 `{"task":"012345abcdef","profile":"abcdef012345"}`。旧版命令行可用返回的任务号和已核实的配置编号。若需要审批，请在 Chrome 核对网站和权限。并行任务各有一张卡片，同一任务的后续操作、重试和交接都沿用原卡。
3. 需要你登录或确认时，助手说明原因并运行 `tabnip handoff TASK login` 或 `tabnip handoff TASK confirm`。在等待交接时，点卡片上的「接管」，Chrome 会打开对应任务标签页。请核对网站并在 Chrome 内操作。
4. 在 Chrome 的 Tabnip 里点「交还」。助手等原任务恢复 `running`，核对结果后继续。完成后助手运行 `tabnip finish TASK`，最后一项任务完成时默认自动关闭空任务窗口。

### 刷新和恢复

- **只在某个项目能看到卡片。** 在该项目和项目外各运行一次 `codex mcp get tabnip_card`。若只有项目内能找到，检查用户级配置。两边都有时，再核对当前对话的工具列表。配置写入成功后，已打开的对话可能仍沿用旧列表。
- **没出现卡片。** 先看当前对话的工具列表是否提供 `tabnip_card_show`，再确认客户端能渲染 MCP Apps。服务开关已打开也可能尚未加载到当前对话。检查 Node 和脚本的绝对路径，重启 `tabnip_card` 服务。工具仍不可用时，助手用文字报告原任务进度，无需重复启动或改动配对。
- 工具参数包含任务号和配置编号。卡片接收状态、动作类型、计数和用于区分本次交接的临时标识。网页画面、网址、网页文字、表单内容和控件都不会发给卡片。操作全部留在 Chrome。详见[隐私说明](../PRIVACY.md#简体中文)。
- 卡片可见时默认每秒查询一次。在服务的环境变量 `TABNIP_CARD_INTERVAL_MS` 中可设置 500 至 1500 的整数毫秒数，越界或无效时使用 1000。隐藏时暂停，重新显示时立即刷新。
- 显示「正在重新连接」时，先用 `tabnip status TASK` 核对原任务。若服务已重启，请用原任务号重新显示卡片。不要重建任务。已接管时直接在 Chrome 交还。
- 已暂停且没有等待进程时，助手可以运行一次 `tabnip wait TASK`。同一任务只保留一个等待进程。未获批准、超出授权范围和已结束的任务都不能通过卡片接管。

## English

After one-time setup in a compatible MCP Apps client, an assistant following the [Tabnip guide](../skills/tabnip/SKILL.md) automatically shows one card for every new task. A terminal returns the card arguments. The assistant makes the tool call in the conversation. You can request text-only updates at any time.

The card shows the current action and the recorded step count. During a batch it shows the current step and the batch total. It leaves the progress bar out when the total is unknown.

The cat stays on the right. It turns pages, looks through a magnifying glass or types as the task changes. It waves when a handoff is pending and naps while you have control. The card respects the client’s color scheme and reduced motion preference. When the task ends, it keeps the last recorded step count if available.

### Connect the client

The [AI setup prompt](../README.md#install-with-an-ai-assistant) saves the card service and daily instructions in this client's user-level settings. If cards only work in one project, ask your assistant to [complete client setup](../AI_INSTALL.md#configure-this-client). Keep the existing installation and pairing. The steps below are for manual setup.

1. Install Tabnip on your Mac, connect Chrome and check `"$HOME/Library/Application Support/Tabnip/tabnip" doctor`. The card uses this binary directly, even without a command shortcut in `~/.local/bin`.
2. Use Node.js 22.14 or later and a client that supports MCP Apps. Add a local stdio server with command `node` and argument `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`. If needed, use the full path from `command -v node`. Adjust the absolute path for other installation locations. For a source checkout, use the absolute path to `scripts/tabnip-card/mcp.mjs`.
3. Select user-level settings. Codex uses `config.toml` in `CODEX_HOME` (default `~/.codex/config.toml`). For a JSON client, merge the `tabnip_card` entry above into the existing list. Check that `tabnip_card_show` requires `task`.

### View progress and take over

Try asking your assistant to “Use Tabnip to read https://example.org/ in read-only mode, explain its purpose and finish the task.” You can leave the card out of your request.

1. The assistant runs `tabnip start 'URL' 'SUMMARY' --name 'NAME'` once, adding `--interact` only when needed. Handle a failed start according to its error. For a task already in progress, keep its original ID.
2. Immediately after a successful start, the assistant calls `tabnip_card_show` once, before `wait` or the first read. Pass only `progressCard.arguments`, for example `{"task":"012345abcdef","profile":"abcdef012345"}`. For older CLIs, use the returned task ID and verified profile. Review any approval prompt in Chrome. Parallel tasks get separate cards. Keep each card through retries, handoff and return.
3. For a sign-in or confirmation, the assistant explains the step and runs `tabnip handoff TASK login` or `tabnip handoff TASK confirm`. While the handoff is pending, click **Take over** on the card. Chrome brings the task tab forward. Check the site and complete the step there.
4. Click **Return** in Tabnip in Chrome. The assistant waits for the original task to reach `running` and verifies the result before continuing. At completion the assistant runs `tabnip finish TASK`. The last successful finish closes the empty task window by default.

### Refresh and recovery

- **Cards only appear in one project.** Run `codex mcp get tabnip_card` in the project and outside it. If only the project finds the service, check the user-level settings. If both find it, check the current chat's tools. An open conversation can retain its previous tool list.
- **Missing card.** Check that this conversation offers `tabnip_card_show` and the client renders MCP Apps. Enabling the server may leave an existing conversation’s tool list unchanged. Verify the absolute paths to Node and the server script. Restart `tabnip_card`. If the tool is still unavailable, continue with text updates on the same task. Keep existing pairing.
- Tool arguments include the task and profile IDs. The card receives status, action types, counts and temporary identifiers for that task and handoff. Page images, URLs, text, form values and controls stay out of the card. See [privacy](../PRIVACY.md#english).
- The card polls once a second while visible. Set `TABNIP_CARD_INTERVAL_MS` in the server environment to an integer from 500 to 1500 milliseconds. Invalid values fall back to 1000. Polling pauses when hidden and resumes immediately on return.
- When the card says **Reconnecting**, check `tabnip status TASK`. If the service restarted, display the same task ID again. Never recreate the task. If you already have control, return it in Chrome.
- For a paused task with no outstanding wait, the assistant can run `tabnip wait TASK` once. Keep one waiter per task. The card cannot take over an unapproved, out-of-scope or ended task.
