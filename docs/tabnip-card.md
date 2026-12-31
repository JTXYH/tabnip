# Tabnip 会话进度卡 · Task progress in chat

[简体中文](#简体中文) · [English](#english)

## 简体中文

在支持 MCP Apps 的 Codex 中[连接服务](#连接客户端)后，助手首次调用 `tabnip_card_show` 会在会话中显示一张进度卡。**同一对话的同组任务共用一张卡。** 卡片不会打开右侧面板。工具调用记录由客户端管理。单独运行命令行只返回参数。你也可以要求助手只用文字汇报。

只有一项任务时，卡片直接显示助手的动作和已执行的步数。执行一批已知步骤时，会显示「第 2 步，共 3 步」这样的进度。点标题旁的箭头可回看最近五组实际操作，连续重复的动作会合并。第二项任务加入同一张卡片时，列表自动展开，按固定编号显示各项进度。最后一项任务结束时，列表或操作记录自动收起一次，点击箭头可以回看。自动收起后，新任务加入会展开列表。手动收起后，刷新和新任务都会保留你的选择。长列表保留全部进行中的任务和最近 256 个编号内已结束的任务，更早结束的任务计入汇总。任务结束只表示它已停止运行，实际结果由助手另行核对。

卡片随会话宽度排列。任务页可查看时，点标题旁的「预览」就能切到对应的 Chrome 标签页。助手会继续执行，无需交还。需要你操作时，同一位置显示「接管」。有多项任务时，按编号选择对应行的按钮。任务结束后按钮消失，卡片保留最后收到的步数。

小猫位于标题左侧。它会根据任务动作翻书、举起放大镜或敲键盘，在等待接管时挥爪，交给你操作后打盹。画面跟随客户端的深浅色和减少动态效果设置。

### 连接客户端

使用 [AI 安装提示词](../README.zh-CN.md#让-ai-帮你安装)时，助手会把卡片服务和日常指令一起保存到当前客户端的用户级配置。已经安装但换个项目就没有卡片时，可以直接请助手[补齐用户级配置](../AI_INSTALL.zh-CN.md#配置当前客户端)，无需重新安装或配对。以下步骤供手动配置时参考。

1. 在 Mac 上安装 Tabnip 并连接 Chrome。用 `"$HOME/Library/Application Support/Tabnip/tabnip" doctor` 核对连接。卡片直接使用这个程序，不依赖 `~/.local/bin` 下的快捷方式。沙箱内报 `access_denied` 或 `offline` 时，先按[连接诊断](cli.md#连接)复核。
2. 使用 Node.js 22.14 或更新版本。在支持会话内 MCP Apps 的客户端里添加本机标准输入输出服务。命令填 `node`，参数填 `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`。如果客户端找不到 Node，用 `command -v node` 返回的完整路径。如果应用装在其他位置，请用实际的绝对路径。使用源码时，参数改用仓库内 `scripts/tabnip-card/mcp.mjs` 的绝对路径。
3. 选择用户级设置。Codex 使用 `CODEX_HOME` 下的 `config.toml`（默认 `~/.codex/config.toml`）。如果客户端使用 JSON，把下面的 `tabnip_card` 条目合并到原有列表。检查 `tabnip_card_show` 的 `task` 是否必填、`group` 是否可选。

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

试着对助手说「用 Tabnip 分别只读查看 https://example.org/ 和 https://example.com/，比较两个页面，读完结束任务」。无需提到卡片。

Codex 向命令行提供有效的 `CODEX_THREAD_ID` 时，Tabnip 会自动分组。其他客户端可为每个对话生成独有的 32 位小写十六进制随机值，通过环境变量 `TABNIP_CARD_CHAT` 传给该对话的每次 `start`。命令行优先使用显式传入的 `TABNIP_CARD_CHAT`。**不要把这个值写进全局或项目配置**，否则不同对话会共用一组。没有有效的对话标识时，每个任务单独显示。

1. 助手为每个独立目标运行一次 `tabnip start 'URL' 'SUMMARY' --name 'NAME'`，需要网页交互时才加 `--interact`。启动失败就按实际原因处理，已有任务沿用原任务号。
2. 启动成功后，助手检查 `progressCard.arguments`。当前对话首次遇到这个 `group` 时，在 `wait` 或读取前调用一次 `tabnip_card_show`，只传完整的 `progressCard.arguments`。后续同组任务自动加入，重试、接管和交还都沿用原卡。`progressCard.reuse: true` 提示优先复用，当前对话还没有同组卡片时仍应显示一次。没有 `group` 时每个任务调用一次。若需要审批，请在 Chrome 核对网站和权限。
3. 需要你登录或确认时，助手说明原因和卡片上的任务编号（`progressCard.index`，从 1 开始），运行 `tabnip handoff TASK login` 或 `tabnip handoff TASK confirm`。点对应任务的「接管」。如果列表已收起，先展开。Chrome 会打开该任务的标签页。请核对网站并在 Chrome 内操作，其他任务可以继续。
4. 在 Chrome 的 Tabnip 里点「交还」。助手等原任务恢复 `running`，核对结果后继续。完成后助手运行 `tabnip finish TASK`，最后一项任务完成时默认自动关闭空任务窗口。

想在交还后继续看页面，可以在插件的「设置 → 常用设置」关闭默认开启的「交还后最小化窗口」。保存后从当前 Chrome 配置的下一次交还生效，包括已经接管的任务。任务完成后是否自动关闭空窗口由另一个开关控制。

### 刷新和恢复

- **只在某个项目能看到卡片。** 在该项目和项目外各运行一次 `codex mcp get tabnip_card`。若只有项目内能找到，检查用户级配置。两边都有时，再核对当前对话的工具列表。配置写入成功后，已打开的对话可能仍沿用旧列表。
- **没出现卡片。** 先看当前对话的工具列表是否提供 `tabnip_card_show`，再确认客户端支持 MCP Apps 的 `inline` 模式。更新后仍显示旧版时，请重新加载 `tabnip_card` 服务并使用新对话验证。服务开关已打开也可能尚未加载到当前对话。检查 Node 和脚本的绝对路径，重启 `tabnip_card` 服务。工具仍不可用时，助手用文字报告原任务进度，无需重复启动或改动配对。
- **同一对话出现多张卡片。** 检查每次启动返回的 `progressCard.arguments.group` 是否相同，以及客户端是否还保留旧的「每个任务显示一次」指令。分组编号由本机命令行生成，不能用对话标识、任务编号或网页文字代替。旧版工具缺少 `group` 参数时，更新后重新加载卡片服务。
- 工具参数包含任务号、配置编号和可选的分组编号。卡片界面接收组内序号、状态、动作类型、计数和预览或接管按钮的临时标识。网页画面、网址、网页文字、表单内容和控件都不会发给卡片。操作全部留在 Chrome。详见[隐私说明](../PRIVACY.md#简体中文)。
- 卡片可见时默认每秒查询一次。在服务的环境变量 `TABNIP_CARD_INTERVAL_MS` 中可设置 500 至 1500 的整数毫秒数，越界或无效时使用 1000。隐藏时暂停，重新显示时立即刷新。
- 显示「正在重新连接」时，先用 `tabnip status TASK` 核对原任务。手动收起时，直接点箭头展开。若服务已重启且用户希望恢复，用当前对话中该组仍在进行的一项任务的原始 `progressCard.arguments` 重新显示一次。不要重建任务。已接管时直接在 Chrome 交还。
- 已暂停且没有等待进程时，助手可以运行一次 `tabnip wait TASK`。同一任务只保留一个等待进程。未获批准、超出授权范围和已结束的任务都不能通过卡片接管。

## English

After [setup](#connect-the-client), the first `tabnip_card_show` call displays a progress card in the conversation. **Tasks in the same conversation group share one card.** The card never requests a side panel. The client controls the tool log. A terminal command alone returns arguments. You can ask for text updates at any time.

For one task the card shows the current action and the recorded step count. During a batch it shows the current step and total. Use the arrow beside the title to review up to five recent groups of actions. Repetitions share one row. When a second task joins the card, the numbered list expands automatically. When the last task ends, the list or activity log collapses once. Use the arrow to review it. A new live task opens an automatically folded list. A list you close yourself stays closed across updates and new starts. Long lists keep every active task and ended tasks among the latest 256 numbers. Earlier ended tasks still count in the summary. An ended task may still need a separate check to verify its outcome.

The layout adapts to the conversation width. When the page is available, click **Preview** beside the title to bring its Chrome tab forward. The assistant keeps working and you can watch without having to return control. When the assistant requests your help, **Take over** appears in the same place. For multiple tasks, use the button in the matching row. When a task ends, its button disappears and the card keeps the last recorded step count if available.

The cat sits to the left of the heading. It turns pages, looks through a magnifying glass or types as the task changes. It waves when a handoff is pending and naps while you have control. The card respects the client’s color scheme and reduced motion preference.

### Connect the client

The [AI setup prompt](../README.md#install-with-an-ai-assistant) saves the card service and daily instructions in this client's user-level settings. If cards only work in one project, ask your assistant to [complete client setup](../AI_INSTALL.md#configure-this-client). Keep the existing installation and pairing. The steps below are for manual setup.

1. Install Tabnip on your Mac, connect Chrome and check `"$HOME/Library/Application Support/Tabnip/tabnip" doctor`. The card uses this binary directly, even without a command shortcut in `~/.local/bin`. If a sandbox reports `access_denied` or `offline`, [verify the connection](../skills/tabnip/troubleshooting.md#connection-and-return) first.
2. Use Node.js 22.14 or later and a client that supports MCP Apps. Add a local stdio server with command `node` and argument `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`. If needed, use the full path from `command -v node`. Adjust the absolute path for other installation locations. For a source checkout, use the absolute path to `scripts/tabnip-card/mcp.mjs`.
3. Select user-level settings. Codex uses `config.toml` in `CODEX_HOME` (default `~/.codex/config.toml`). For a JSON client, merge the `tabnip_card` entry above into the existing list. Check that `tabnip_card_show` requires `task` and accepts an optional `group`.

### View progress and take over

Try asking your assistant to “Use Tabnip to compare https://example.org/ and https://example.com/ in separate read-only tasks. Finish both tasks when done.” You can leave the card out of your request.

Grouping is automatic when Codex supplies a valid `CODEX_THREAD_ID` to the CLI. Other clients can generate a unique random value of 32 lowercase hexadecimal characters for each conversation and pass it to every `start` in that conversation as `TABNIP_CARD_CHAT`. The CLI gives an explicit `TABNIP_CARD_CHAT` priority. **Never set a shared value in user or project settings.** It would put unrelated conversations in the same group. Without a valid conversation ID each task gets a separate card.

1. The assistant runs `tabnip start 'URL' 'SUMMARY' --name 'NAME'` once per independent goal, adding `--interact` only when needed. Handle a failed start according to its error. For a task already in progress, keep its original ID.
2. After a successful start, the assistant checks `progressCard.arguments`. The first time a `group` appears in this chat, call `tabnip_card_show` once before `wait` or the first read. Pass exactly `progressCard.arguments`. Later tasks in that group join automatically. Keep the card through retries, handoff and return. Even with `progressCard.reuse: true`, show the card once if this chat has none for that group. Without `group`, show one card per task. Review any approval prompt in Chrome.
3. For a sign-in or confirmation, the assistant explains the step, gives the task number (`progressCard.index`, starting at 1) and runs `tabnip handoff TASK login` or `tabnip handoff TASK confirm`. Expand the list if needed and click **Take over** in the matching row. Chrome brings that tab forward. Check the site and complete the step there. Other tasks can continue.
4. Click **Return** in Tabnip in Chrome. The assistant waits for the original task to reach `running` and verifies the result before continuing. At completion the assistant runs `tabnip finish TASK`. The last successful finish closes the empty task window by default.

To keep watching the page after returning control, turn off **Minimize the window on return** in the extension under **Settings → General**. The switch is on by default. Once saved, the change applies to the next return in this Chrome profile, including a task you already control. A separate switch controls whether the empty window closes when tasks finish.

### Refresh and recovery

- **Cards only appear in one project.** Run `codex mcp get tabnip_card` in the project and outside it. If only the project finds the service, check the user-level settings. If both find it, check the current chat's tools. An open conversation can retain its previous tool list.
- **Missing card.** Check that this conversation offers `tabnip_card_show` and the client supports the MCP Apps `inline` mode. If an older version still appears, reload the `tabnip_card` service and verify in a new conversation. Enabling the server may leave an existing conversation’s tool list unchanged. Verify the absolute paths to Node and the server script. Restart `tabnip_card`. If the tool is still unavailable, continue with text updates on the same task. Keep existing pairing.
- **Several cards in one chat.** Check that each start returns the same `progressCard.arguments.group`. Look for older instructions that still require one call per task. Use only the group returned by the CLI. Never substitute a chat ID, task number or page text. If the tool lacks the `group` parameter, reload the card service after updating.
- Tool arguments include the task and profile IDs and optional group ID. The widget receives row numbers, status, action types, counts and temporary identifiers for preview and takeover buttons. Page images, URLs, text, form values and controls stay out of the card. See [privacy](../PRIVACY.md#english).
- The card polls once a second while visible. Set `TABNIP_CARD_INTERVAL_MS` in the server environment to an integer from 500 to 1500 milliseconds. Invalid values fall back to 1000. Polling pauses when hidden and resumes immediately on return.
- When the card says **Reconnecting**, check `tabnip status TASK`. Use the arrow to expand a collapsed list. If the service restarted and the user requests recovery, restore it once using the original `progressCard.arguments` of an active task in this group and chat. Never recreate the task. If you already have control, return it in Chrome.
- For a paused task with no outstanding wait, the assistant can run `tabnip wait TASK` once. Keep one waiter per task. The card cannot take over an unapproved, out-of-scope or ended task.
