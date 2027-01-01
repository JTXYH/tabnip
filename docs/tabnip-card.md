# Tabnip 进度卡片 · Progress card

[简体中文](#简体中文) · [English](#english)

## 简体中文

同组任务在会话里共用一张卡片。单个任务可展开最近五组操作。多项任务按编号排列，各自有独立的按钮。任务全部结束后，卡片自动收起，点箭头可以回看。

### 连接客户端

1. [安装并配对](../INSTALL.md#简体中文)后，确认 Mac 应用显示「Chrome 已连接」。
2. 准备 Node.js 22.14 或更高版本。在支持 MCP Apps 的客户端中添加本机 `stdio` 服务 `tabnip_card`。命令为 `command -v node` 返回的绝对路径，参数为 `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`。应用装在其他位置时，调整参数中的路径。
3. 重新加载服务。卡片显示在会话中。只有终端命令时不会出现卡片。

### 查看进度和接管

**预览**会带你到对应的 Chrome 标签页，任务继续运行。需要登录或确认时，选择**接管**。该页的自动读写会暂停。操作完成后在 Chrome 点击**交还**。其他任务可继续运行。

卡片只显示任务编号、状态、动作和步数，不含网址、网页正文或表单内容。客户端可能单独显示工具调用记录。[隐私说明](../PRIVACY.md#对话进度卡片)

### 刷新和恢复

- 没有卡片时，检查服务路径、客户端的 `inline` 支持和[本机连接](cli.md#连接)。更新服务后，已有会话可能仍使用旧的工具列表。
- 卡片默认每秒刷新。`TABNIP_CARD_INTERVAL_MS` 接受 500 至 1500 之间的整数毫秒数，默认 1000。隐藏时暂停刷新。
- 卡片断开时，可在 Chrome 工具栏查看原任务。卡片不能代替网站审批或首次配对。

## English

Tasks in a group share one card in the conversation. Expand a single task to see its five most recent groups of actions. Multiple tasks have separate numbers and controls. The card collapses when they all end. Click the arrow to see the details again.

### Connect the client

1. After [installation and pairing](../INSTALL.md#english), check for **Chrome connected** in the Mac app.
2. Use Node.js 22.14 or later. In a client that supports MCP Apps, add a local `stdio` service named `tabnip_card`. Use the absolute path from `command -v node` as its command. Set its argument to `/Applications/Tabnip.app/Contents/Resources/card/mcp.mjs`, adjusting the path if you moved the app.
3. Reload the service. Cards appear inline in chat. Terminal commands alone do not display them.

### View progress and take over

**Preview** opens the corresponding tab in Chrome while the task continues. **Take over** pauses automated reads and actions on that tab so you can sign in or confirm a step. Click **Return** in Chrome to resume. Other tasks can continue.

The card shows task numbers, status, actions and step counts. It receives no URLs, page text or form values. The client may display tool activity separately. [Privacy](../PRIVACY.md#task-progress-in-chat)

### Refresh and recovery

- If a card is missing, check the service path, the client’s `inline` support and the [local connection](../skills/tabnip/troubleshooting.md#connection-and-return). An existing conversation can retain an older tool list after an update.
- The card refreshes once a second while visible. `TABNIP_CARD_INTERVAL_MS` accepts integer values from 500 to 1500 milliseconds and defaults to 1000.
- If a card disconnects, the original task is still listed in Chrome while active. Approval and pairing happen in Chrome.

## MCP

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

| 字段 · Field | 用途 · Purpose |
| --- | --- |
| `progressCard.arguments` | `tabnip_card_show` 的完整参数 · Complete input to `tabnip_card_show` |
| `progressCard.index` | 任务序号 · Task number |
| `progressCard.reuse` | 沿用已有卡片 · Reuse an existing card |

每个会话中的分组仅初始化一次，无分组时按任务初始化。首次初始化在等待或读取前完成。`index` 和 `reuse` 不属于工具参数。

Initialization happens before the first wait or read, once per conversation group or once per ungrouped task. `index` and `reuse` stay outside the tool arguments.
