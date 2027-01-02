# Tabnip CLI

[English reference](../skills/tabnip/SKILL.md) · [安装](../INSTALL.md#简体中文) · [权限与隐私](../README.zh-CN.md#权限与隐私)

命令名和 JSON 字段固定为英文。提示语跟随 macOS 首选语言，可以用 `TABNIP_LANG=en` 或 `TABNIP_LANG=zh` 单独切换当前进程。除帮助和版本外，命令向标准输出写一行 JSON，成功退出码为 0，失败为 1。请依据 `ok`、`code`、`state` 判断结果，不要解析本地化的 `message`。

## 连接

安装和登记可直接使用 [Mac 应用的「连接」页](../INSTALL.md#加载登记和配对)。扩展 ID 为 32 位小写字母 a–p，配置编号为 12 位十六进制字符。首次连接由本人在 Chrome 弹窗点「确认配对」，无需在终端输入密码。

| 命令 | 用途 |
| --- | --- |
| `tabnip installation` | 显示本机程序、扩展 ID、命令行链接状态和连接数量，不会建立连接。 |
| `tabnip install EXTENSION_ID [--link]` | 核对 32 位扩展 ID，把本机程序和 Native Messaging 登记文件安装在当前用户下。加 `--link` 时尝试在 `~/.local/bin` 建立指向本机程序的链接，遇到冲突会保留原文件并返回 `linked: false`。不会安装扩展或启动 Chrome。 |
| `tabnip switch-extension OLD_ID NEW_ID` | 更换已登记的扩展。先结束任务并断开所有配置。用 `installation` 核对原 ID，用 Chrome 弹窗核对新 ID。切换后仅新 ID 能连接，旧配对保留，首次使用新扩展需配对。 |
| `tabnip profiles` | 列出在线配置编号。有多个时，使用 `tabnip --profile ID doctor` 等形式。 |
| `tabnip doctor` | 检查主机、扩展、协议、版本和阶段。`automatic` 表示自动执行，`prepared` 表示任务窗口是否就绪（空闲时为 `false` 也可发起任务），`notifications` 表示提醒偏好。`taskCount` 是当前任务数，`maxTasks` 和 `maxClients` 分别是任务数和普通命令行连接数上限。 |
| `tabnip forget PROFILE` | 对应 Mac 应用「设置 → 重置配对」。断开对应配置后清除该配置的本机配对和任务凭据。更换扩展无需清除。 |
| `tabnip uninstall` | 先断开所有配置，移除已登记的本机程序及其已识别文件。 |

`access_denied` 表示当前环境无权检查连接。受限环境中的 `offline` 和 `unpaired` 也可能与访问权限有关。

原 ID 更新使用 `install`。若返回 `registration`，核对已有登记和 Chrome 实际加载的扩展。普通安装不会覆盖其他 ID 或异常登记。只有确认是自己更换扩展且原登记有效时，才使用 `switch-extension`。扩展的历史记录、禁止名单和自动执行授权不会随 ID 迁移。

## 申请和交还

`tabnip start URL SUMMARY [--interact] [--name NAME] [--agent NAME]` 成功时返回 12 位任务号 `task`。下文用 `TASK` 表示。任务默认只读，默认有效期 2 小时。`--interact` 用于允许网页交互。

启动成功的返回值里还包含[会话卡片](tabnip-card.md#简体中文)的参数 `progressCard`。同组第二个任务的示例如下。

```json
{
  "name": "tabnip_card_show",
  "index": 2,
  "reuse": true,
  "arguments": {
    "task": "012345abcdef",
    "profile": "abcdef012345",
    "group": "0123456789abcdef0123456789abcdef"
  }
}
```

- `arguments` 是卡片参数。`group` 可选。`index` 是组内序号，`reuse` 表示可以沿用已有卡片。
- `--name` 指定短标题，省略时弹窗显示摘要。标签组名称依次取短标题、`--agent` 提供的来源名称、网站域名。名称只用于显示。
- 摘要最多 96 个 UTF-16 单元。两个名称各限 1–32 个单元，首尾须为字母、汉字或数字，中间还允许半角空格、`.`、`_` 和 `-`。
- 并行任务各有独立标签组，同一 Chrome 配置共用登录状态。`busy` 和 `shared_session` 表示有交互任务正在使用该登录会话。
- `status` 和 `doctor` 返回当前配置的两项并发上限。用户可在「高级设置」里分别填正整数或 `0`（不限制，默认值）。升级保留已保存的任务上限。调低上限只影响新任务或新连接。
  - `maxTasks` 限制同时保留的任务数，等待、暂停和人工接管中的任务都计入 `taskCount`。满额时 `start` 返回 `busy`。
  - `maxClients` 限制同时执行的普通命令行连接数。`wait` 等待期间会占用一个连接。满额时新的普通命令返回 `client_limit`，仍可用 `doctor`、`status`、`cancel`、`stop` 和 `finish`。在系统资源允许时，同一任务的 `expect` 还允许一个额外的只读检查。旧版本机程序需更新后才能应用该设置并显示 `maxClients`。
- 自动执行、提醒和禁止名单只能由用户在插件设置里修改。CLI 不能修改这些设置或读取禁止名单。对已禁止的域名和子域名，`start` 会返回 `site_blocked`，不得重试。
- `status` 返回 `tasks` 数组，每项包含 `task`、`state`、`round`、`maxActions`、`expiresAt` 和可选的 `reason`。`expiresAt` 是到期时间戳（Unix 毫秒），`null` 表示没有时间上限。`status` 和 `doctor` 的 `taskMinutes` 是新任务的有效分钟数，0 表示不限制。顶层 `state` 优先显示需要处理的一项，空闲时为 `idle`。请用 `status TASK` 确认具体任务。`handoffScope: "task"` 表示按任务接管。`pauseOnTabSwitch: false` 表示查看和切换标签不影响自动操作。窗口展开时，`windowVisible` 和 `prepared` 可以同时为 `true`。
- `wait TASK [SECONDS]` 等待批准或交还。`handoff TASK REASON [SECONDS]` 暂停指定任务并等待接管，原因可选 `login`、`confirm`、`blocked`、`other`。范围 1–1,000 秒，默认 1,000 秒。每项任务同时只保留一次等待。
- 关闭终端会中断等待。人工接管仍然有效，交还并完成核对后才恢复读写。
- `cancel TASK` 只在 `verify` 时取消本次等待和后续步骤，保留任务、已用的动作编号和页面。原请求返回 `cancelled`。未在等待时返回 `not_verifying`。
- `finish TASK` 先取消任务分组，再关闭核实过的任务页。`kept: false` 表示页面已关闭。上传或提交结果不明时默认保留页面。
- `finish TASK --close-unconfirmed` 仅用于明确要求关闭的情况。未决操作会记录在 `unresolved` 中，关闭后原任务无法恢复核验。
- `stop TASK` 终止访问，取消任务分组并保留网页。

### 任务动效

下列命令改变进度动画，不读写网页。

| 命令 | 适用情况 |
| --- | --- |
| `tabnip activity TASK find` | 正在已有结果中查找目标 |
| `tabnip activity TASK think` | 正在分析已读内容或规划下一步 |
| `tabnip activity TASK idle` | 暂时没有下一步动作 |

只接受这三个值。任务须处于 `running`，提示不读写网页、不申请权限、不改变控制权。后续操作或交接自动替换提示。需要用户处理时仍用 `handoff`。弹窗和网页底部的「停止」都要二次确认，命令行 `stop TASK` 仍直接执行。

## 网址规则

`tabnip doctor` 和 `tabnip status` 在开启自动执行时返回 `automaticScope`（`https`、`http` 或 `both`）。全新配置配对后默认开启自动执行，默认范围为两种协议。范围内的任务无需首次授权。已有配置保留原范围，范围外逐次审批。更换协议、主机或端口时要另开任务。

`start`、`open` 和批量 `open` 使用完整 HTTP 或 HTTPS 地址，支持主机名、IPv4、带方括号的 IPv6 和自定义端口，例如 `http://localhost:3000`、`http://[::1]:8080`、`https://example.org:8443`。插件按协议、主机和有效端口判断是否同源。点击同源链接前还会检查链接目标是否改变。

带有 `&` 或 `#` 的网址在终端中需要加引号，如 `tabnip start 'https://example.org/search?q=book&lang=en' "查询图书"`。

## 精简输出

已知目标名称时，优先用 `tabnip --brief batch TASK ID` 把填写、点击、核对放在同一批。只需一个引用时，用 `tabnip --brief refs TASK FILTER`。只找文字时用 `tabnip find TASK FILTER`。`--brief` 放在 `--profile` 前面。不加该参数，现有调用方仍按原格式读取 JSON。

核验通过后，精简模式把 `read` 和 `refs` 的控件写成 `[role,label,ref,extras?]`，把批次步骤写成 `[op,phase,extras?]`。可选的末项保留 `inDialog`、`checked`、`inputMode` 等附加信息。分页、截断和结果字段保留。任务申请、错误、操作结果不明、待核对的上传和提交保留原格式。紧凑输出可能省略重复的 `code`，以 `outcome` 判断核验结果。

## 批量命令

`tabnip batch TASK ID` 从标准输入读取一组 JSON 步骤。涉及写入时需要 `--interact`。以下示例使用测试页的控件。

```sh
tabnip batch TASK search_1 <<'JSON'
[
  ["fill", "Search", "Alpha"],
  ["select", "Filter", "Popular"],
  ["click", "Query"],
  ["expect", "New results", 8],
  ["read", "text", "New results"]
]
JSON
```

```json
{"code":"ready","outcome":"ready","done":5,"ok":true,"text":"New results","steps":[{"op":"fill","phase":"committed"},{"op":"select","phase":"committed"},{"op":"click","phase":"dispatched","inputMode":"dom"},{"op":"expect","phase":"ready"},{"op":"read","phase":"ready"}]}
```

| 步骤 | 处理方式 |
| --- | --- |
| `["fill", LABEL, VALUE]` | 填写输入框、`textarea` 或可编辑区域。多行内容在 JSON 字符串里用 `\n` 换行。 |
| `["fill", LABEL, VALUE, "comma"]` | 对标签控件逐项提交并检查已生成的标签。也可指定 `"enter"`。 |
| `["select", LABEL, OPTION]` | 原生下拉框按选项文字选择。原生复选框指定 `checked` 或 `unchecked`，单选按钮指定 `checked`。 |
| `["hover", LABEL]` | 把鼠标移到按钮或同源链接上，不点击。需要 `--interact`，计一次写操作。可紧跟 `expect` 等待新文字或新控件。 |
| `["click", LABEL]` | 点击按钮、菜单项、选项卡、网页弹窗内的控件或同源链接。提交表单、保存、发送、发布和确认都用相同的命令。 |
| `["click", LABEL, "cdp"]` | 仅这次点击指定浏览器鼠标输入。下一次普通点击仍自动选择方式。 |
| `["open", URL]` | 导航到同源地址。 |
| `["expect", TEXT, SECONDS]` | 等待新出现的可见文字。按子串匹配，区分大小写。 |
| `["expect", {"control":LABEL,"role":ROLE}, SECONDS]` | 等待视口内出现唯一一个可见、已启用且名称完全匹配的新控件。控件中心被遮挡时继续等。`role` 可省略。 |
| `["expect", {"account":"@studio"}, SECONDS]` | 检查切换后的活动账号。 |
| `["expect", {"saved":"更改已保存","fields":[{"control":"标题","value":"纸船"}]}, SECONDS]` | 紧跟填写、选择或保存按钮。出现新的保存提示且同一表单的全部指定值逐一吻合。 |
| `["expect", {"submitted":"发布成功"}, SECONDS]` | 核对本次提交对应的新回执。 |
| `["scroll", "down"]` | 方向为 up 或 down。滚动目标区域可见高度的约 80%。 |
| `["read", MODE, FILTER]` | 只放最后。默认 both，可用 text 或 controls。可选过滤词按行或控件名匹配，忽略大小写。 |

每个批次使用一个独立编号。扩展逐步查找与名称完全一致的控件。遇到重名时，先用 `refs TASK 名称` 查看匹配项。必要时用 `read TASK` 核对上下文，确认具体控件后再逐条操作。`snapshot TASK [MODE] [FILTER]` 等价于只有一次 `read` 的批次。返回 `more` 表示快照有截断。

扩展先检查整个计划的语法和权限，执行时每一步单独生效。多步批次在弹窗显示当前步骤和总步数。每个任务启动时按「高级设置」确定写操作上限，范围为 1–1,000 次，默认 1,000 次。每次写入在派发前计数。回复中的 `at` 是失败步骤（从 1 开始），`done` 是已完成步骤数。

### 等待目标出现

`expect` 紧跟在要核对的动作之后。每个条件单独计时，可设 1–1,000 秒，默认 10 秒。等待期间 `status TASK` 返回 `expectUntil`（Unix 毫秒）。超时或取消会停止后续步骤，已经发出的操作仍可能生效。

## 结果字段

| 字段 | 含义 |
| --- | --- |
| `state` | 任务状态和控制权 |
| `outcome` | 本次操作的结果 |
| `steps` | 批次中各步的结果 |
| `dispatched` | 动作已发出，效果尚未确认 |
| `pointerPhase` | 鼠标最后尝试的阶段，可能是 `move`、`press` 或 `release` |
| `lastOperation` | 最近一次操作的记录 |

## 通用验证与恢复

`status TASK` 可查看原操作。`expect TASK --resume [SECONDS]` 只复核待确认的结果，不重复写入或执行剩余批次。超时和 `unknown` 都不能证明原操作失败。请勿重新选文件或重复提交。

返回 `publication_receipt_missing` 时，原页还没有与本次操作匹配的提交回执。`public_row_missing` 表示已有回执，尚未核实公开状态。日期或分享链接本身不能证明已公开。

`expect TASK --resume --from READ_TASK [SECONDS]` 从另一个已授权的只读任务核对结果。两个任务须在同一浏览器配置中运行，使用相同的协议、主机和有效端口，并保有原来的控制权。核对期间保留原编辑页和结果列表。结果任务须由不带 `--interact` 的 `start` 创建；启用了交互权限的任务会返回 `source_readonly_required`，即使只在它上面进行了导航也不能充当独立只读结果源。另启同源只读列表后复核，不重复原操作。

- 核对单个附件时，原页须能把那次选择与一个新增素材明确关联。只读列表须在相同账号或工作区、相同草稿下显示该素材处理完成。指定了 `--expect` 时仍需满足原条件。启用这项核对后，缺少列表回执时不能改用原页提示结束核验。
- 核对提交时，原页须有匹配回执，列表须显示同一条目公开。公开记录只说明列表中的可见性，无法证明匿名访客可以访问。

两边的结果须连续一致。列表页换了文档、被接管或失去授权时，本次核对终止。原操作仍待确认时，可在核实页面后重新发起只读核对。

部分操作返回 `evidence`，分别说明已观察到的事实。`reportedReady` 是编辑器的提示，`processed` 表示已从独立来源核实处理结果，`readyToSubmit` 还要求有可用的提交控件。它不会自动提交。`writeBlock` 出现时，`upload` 或 `submission` 表示哪一项还在阻止写入。查看任务时以 `status` 为准。`acknowledgement` 和 `publicRecord` 分别表示提交回执和公开记录。各阶段用 `confirmed`、`pending`、`unknown`、`conflict`、`rejected` 区分已确认、进行中、缺少证据、证据冲突和明确拒绝。本版本不监听网络请求，`transport` 保持 `unknown`。

## 逐条操作

以下命令省略 `tabnip` 前缀。`read` 的 `page.view`、`page.controls[].ref` 和 `refs` 的 `controls[].ref` 是临时标识。`read`、`find`、`refs`、`snapshot` 重新观察页面，旧引用随即失效。写入或交接后也要重新获取。每次写入前重新读取，给每个动作分配独立的 ID，例如 `save1`。

| 命令 | 说明 |
| --- | --- |
| `find TASK FILTER` | 搜索当前可读范围内已渲染的文字，含视口外内容。仅返回匹配段落或附近的短文，不含控件。 |
| `refs TASK [FILTER] [--offset N]` | 按名称、角色或字段筛选控件。弹窗内的控件带有 `inDialog: true`。 |
| `read TASK [OFFSET]` | 查看当前视口之外的文档摘要和控件。用返回的 `next` 作为下一次读取的偏移量。 |
| `fill TASK REF ID [enter\|comma]` / `select TASK REF ID` | 从标准输入读取内容。控件和值的用法与批量命令相同。 |
| `field TASK REF` | 用最近一次 `refs` 或 `read` 返回的引用回读当前控件。同一文档、账号和草稿内，带唯一标签的文本框被重新创建时，可尝试连续核对两次并返回一次读数。旧引用随后失效，写入前须重新读取。可核对文本、开关、已生成的标签和文件数量。`empty` 仅表示读到了空控件。`unavailable` 或引用失效时不能推断为空。 |
| `upload TASK REF ID [--expect TEXT] FILE [FILE ...]` | 传入本机文件路径，选择一个或多个文件。详见[上传文件](#上传文件)。 |
| `scroll TASK VIEW ID up` | 方向可换为 down。返回值见下方滚动结果。 |
| `hover TASK REF ID` / `click TASK REF ID [--cdp]` / `open TASK VIEW ID URL` | 先看 `outcome` 和 `effect`。仅有 `dispatched` 时只能确认动作已发出。 |
| `expect TASK TEXT [SECONDS]` | 单步命令只等新文字，出现后返回 `ready`。可设为 1–1,000 秒，省略时使用「等待操作结果」的设置，默认 10 秒。文档发生变化时可匹配新页面视口外的可见文字。未等到时返回 `timeout`，可以留在原任务核对结果。等待控件请用[批量命令](#等待目标出现)。 |
| `expect TASK --resume [--from READ_TASK] [SECONDS]` | [只读复核待确认的结果](#通用验证与恢复)。 |

筛选词不区分大小写，最多 96 个 UTF-16 单元。先筛选，再截取摘要或分页。每页最多 40 个控件。若 `refs` 返回 `next`，沿用原筛选词并传入 `--offset`。例如 `tabnip refs TASK 搜索 --offset 40`。返回 `more` 说明有截断或后续匹配，不能据此认定已列出全部结果。找不到已渲染的匹配时返回空文字或空数组。虚拟列表尚未加载的内容需要先滚动。旧版扩展只支持 CLI 对当前返回的一页做筛选，更新扩展后才能在分页前搜索。

单步 `expect TASK TEXT` 依赖操作前的正文。需要单独核对新文字时，用完整的 `read` 获取悬停或点击的引用。`refs` 省略了正文，不能提供新旧文字的比较依据。若当时正文被截断，无法判断文字是否新出现，会返回 `stale`。先读取页面核对结果，避免重做操作。已知目标时，建议把动作和 `expect` 放进同一批次，扩展会在操作前单独检查目标。

### 网页弹窗和内嵌页面

网页打开模态弹窗后，`read`、`snapshot`、`refs` 和 `find` 优先查看当前弹窗。用 `refs TASK textbox` 找输入区，用 `refs TASK button` 找按钮。普通非模态对话框可能与背景控件同时出现，遇到重名请核对 `inDialog`。开关弹窗、跳转或重新加载内嵌页面后，重新获取引用再执行 `field`、`fill` 或 `click`。

可见的同源内嵌页面（iframe）未启用沙箱时，可以读取正文、填写表单、编辑富文本并普通点击。正文旁有不可编辑的空组件时，可向唯一可用的空段落插入文字。若已有受保护的混合内容，`fill` 会停止，避免覆盖组件。编辑器里的草稿不会出现在普通读页结果中。填写后先重新获取引用，再用 `field TASK REF` 核对允许回读的值和换行。内嵌页面不支持文件上传、网页终端、悬停、`--cdp` 点击或特定网站的发布核验。

编辑器中的输入值和渲染后的预览是两项独立结果。

## 表达式框和代码编辑器

先用 `tabnip refs TASK textbox` 找到当前表达式框。普通文本域、可编辑文本和支持的 CodeMirror、Monaco、Ace 控件都用 `fill`，无需指定网站。示例只写本地测试页的文本，不点保存。

```sh
printf '%s' '(http.request.method eq "GET")' | tabnip fill TASK REF edit1
tabnip refs TASK textbox
tabnip field TASK NEW_REF
```

内联提示挡住中心时，Tabnip 会寻找同一编辑器内仍可操作的位置。对于用独立键盘输入框的组件，Tabnip 先让编辑器接收全选，再粘贴一次纯文本，清空时改用退格。不会把键盘输入框的瞬时值当成整个表达式。`committed` 只核对当前控件。虚拟滚动、折叠、遮挡或应用回滚都可能导致无法确认。先核对当前页面，避免重复写入。保存或发布另看网站的回执。

## 网页终端

- `tabnip terminal TASK` 读取当前唯一可识别的 xterm.js 终端。成功时返回 `terminal`，运行中另有新 `ref`。多个终端时先用 `tabnip refs TASK terminal` 确认会话，再用 `tabnip terminal TASK REF`。同名无法区分时先接管核对。
- `terminal.source` 的 `rows` 表示网页文字行，`accessibility` 表示终端给读屏软件的文字，`ocr` 表示本机对终端画布的识字结果。`truncated` 表示截断。识字适合清晰的英文和数字，可能漏字或读错中文、符号和大小写。读不到时返回 `terminal_unavailable`。不靠追加按键刷新画布。
- 已获交互授权时，可以把单行文本从标准输入交给 `tabnip fill TASK REF ID`。用新引用核对同一终端回显。只有确定要执行并核对了输入后，才单独发一次 `tabnip enter TASK NEW_REF NEW_ID`。两步都不能用批量命令，也不能用标签编辑的 `fill … enter` 后缀代替回车。
- 输入和回车都返回 `ok: false`、`code: "dispatched"` 和 `outcome: "unknown"`。这表示已发送事件。输入框清空、再次出现提示符或图片识字都不能单独证明执行成功。只读核验同一终端的结果，不重发。无法核实时需要人工接管。普通读页省略终端内容，显式读取的输出仍可能含敏感信息。

## 标签和媒体

标签字段的 `fill` 可指定 `enter` 或 `comma`。结果中的 `committed`、`unconfirmed`、`uncommitted` 分别列出已确认、未确认和未提交的标签。

| 命令 | 返回内容 |
| --- | --- |
| `links TASK` | 页面中受支持的作品链接 `urls` 和可用时的 `currentUrl`。 |
| `media TASK` | 可见播放器的进度、时长、播放状态和视频尺寸。时间单位为秒，不含媒体源地址。 |
| `pin TASK [--timing]` | 当前 Pin 的可见字段、素材信息和可选的耗时。`empty` 表示确认空值，`unavailable` 表示字段不可读。 |
| `attachments TASK [--match IMAGE]` | 当前编辑器的附件预览。可选的本机图片仅供像素比对，不会传给网页。 |

只有 `pixels: "match"` 表示预览与原图像素一致。即使像素相同，`status: "busy"` 仍表示传输或处理尚未核实。此时命令返回失败，保留原任务的上传状态。

有选文件记录、进度未结束或无法确定唯一预览时，`attachments` 还会返回 `attachmentCheck`。其中 `scope` 和 `selection` 说明当前编辑区域和文件框变化，`conflict` 标出冲突位置。`meter` 和 `otherMeters` 合计最多列出八条有阻塞的进度信息，`blocked` 包含所有阻塞项，`activity` 说明活动提示的来源。只有文件名匹配的按钮而没有可读图片时，`namedControls` 和 `previews` 会分开计数。`playback` 和 `quotas` 分别统计能确认归属的播放进度和文字计数。`unbound` 表示仍无法确定归属。`range`、`position`、`boundary` 和 `nearby` 提供有界、非敏感的结构分类：百分比/数值范围、最小/部分/最大、明确附件/普通组/工具栏/编辑器边界，以及附近的文字/媒体类型。它们不会返回原始数值、正文、ID 或网址；普通组和零值不能证明其是文字计数或播放进度。诊断只描述这次读取，不会解除上传保护。

`indicators` 最多列出当前编辑区的八个可见指示器。每项分别列出可能的用途 `owner`、依据 `basis`、所在区域 `scope`、选择前是否存在 `history` 以及核对结果 `confidence`。例如，一个标有字符数的进度条可以和同一文本框交叉核对。只读到数值时，不能推断用途。即使显示 `supported`，也不会改变原有的阻塞判断。

`draftControl` 描述列表控件和当前编辑区的关联。原文档中的关联保持不变时显示 `continuous`，新出现、改变或无法唯一确定时分别显示 `candidate`、`changed` 或 `ambiguous`。控件编号只用于跟踪当前界面，不能用来认领素材或核对发布。

## 读取结果

首屏为空时，`read`、`find`、`refs` 和 `snapshot` 会等待页面渲染。旧页面还有内容时，读取可能立即返回。需要确认页面变化时，请[等待目标出现](#等待目标出现)。以下结果都保留 `running` 状态。继续使用原任务号，只重试读取，避免重复上传或发布。

| 返回码 | 说明与处理 |
| --- | --- |
| `loading` | 文档尚未就绪，稍后再读。 |
| `page_unavailable` | Chrome 未能执行页面读取。检查加载是否失败或访问是否被拒绝，不要重复提交。 |
| `issues` 中的 `preview_in_use`、`handoff_in_use`、`foreground_busy` | 分别表示其他标签正在显示、用户正在接管、标签选择正在使用或已改变。保留原任务和窗口，空闲后先重新读取。不得重放结果不明的操作。 |
| `hidden_page` | 文档已就绪，但网页处于隐藏状态，没读到正文或控件。插件会在安全时短暂选中持续空白的后台页并复读一次。部分网站仍要等页面可见才显示内容。等任务窗口没有其他预览或接管时，点该任务的「预览」，再运行 `tabnip read TASK`。 |
| `empty_page` | 文档已就绪，当前视图没有可读正文或控件。若使用了 `snapshot`，可用 `tabnip read TASK` 检查视口外的内容。 |
| `unreadable_dialog` | 当前弹窗没有可读正文或可用控件。若仍在加载，稍后只重试读取，别重复点击打开弹窗的按钮。 |
| `restricted_frame` | 只有受限的内嵌内容，例如跨域或启用了沙箱的页面。此类页面需要人工操作。 |
| `hidden_content` | 编辑器或弹窗被页面标为隐藏，未读到有效内容。请确认页面状态，再重新读取。 |

部分读取和填写失败会带上 `issues`，只包含固定的状态名。例如 `editor_exposed` 和 `editor_parent_hidden` 同时出现，说明浏览器能定位到编辑框，但它的上级容器标为隐藏。`covered` 表示有遮挡，`focus_moved` 表示焦点已转移，`protected_region` 表示编辑器内有不可替换的区域。`editor_exposed` 与 `overlay_backdrop` 表示当前输入框能被点到且弹窗有独立遮罩。请重新核对实际可读的控件，诊断标记本身不能用于操作。这些信息不含网页文字和输入值，也不能用来点击或重放操作。

## 上传文件

`upload TASK REF ID [--expect TEXT] FILE [FILE ...]` 需要交互权限和文件控件的有效引用。命令计一次写操作。网页收到文件名、修改时间和内容，可能立即启动传输。`--expect` 指定本次上传的完成提示。

`selected` 表示本地文件已选中，`uploaded` 表示已取得上传回执。两者都不能证明稿件已发布。

如果只确认了本地附件，`evidence.attachment` 可以是 `confirmed`，同时 `upload` 仍是 `unknown`。此时任务保持只读保护。保留原页，使用 [独立结果列表](#通用验证与恢复) 核对同一份素材。缺少对应记录时保留待核验状态，不重新选择文件。

| 回执中的标记 | 含义 |
| --- | --- |
| `upload_picker_cleared`、`upload_picker_removed` | 网站在收到选择事件后清空或移除了文件框。上传可能已经开始，不能据此判定成功或失败。 |
| `upload_record_missing`、`upload_context_changed`、`upload_file_changed` | 原选择记录缺失、编辑环境变化或文件对象被替换。 |
| `upload_busy`、`video_processing` | 编辑器仍忙，或上传、处理、检查尚在进行。 |
| `progress_unbound` | 无法判断进度条属于哪个操作，暂不确认结果。 |
| `resource_missing`、`resource_row_missing` | 缺少能绑定到本次选择的素材编号，或独立列表中尚未找到对应记录。 |
| `resource_pending`、`resource_rejected` | 尚未连续核实处理完成，或独立记录明确显示失败。 |
| `resource_conflict`、`source_changed` | 身份或结果冲突，或核对期间页面发生变化。请保留原任务核实。 |
| `source_readonly_required` | 结果任务具有交互权限；另启同源只读列表后继续核验，不重复提交。 |
| `attachment_mismatch` | 附件身份发生变化，或原选择与当前回执相互冲突。 |
| `video_mismatch` | 视频文件名、编号或数量无法与原选择对应。 |
| `pin_media_ambiguous`、`pin_preview_missing`、`pin_preview_unreadable` | 素材有歧义、未找到预览或只有控件而没有可解码的图片。 |
| `pin_pixels_differ`、`pin_pixels_unavailable` | 原图和预览不同，或浏览器无法读取完整像素。 |
| `pin_pixels_match`、`upload_unconfirmed` | 像素比对通过仍需独立的上传完成证据。`upload_unconfirmed` 也可能单独出现，表示证据不足。 |

文件框消失后，`expect TASK --resume` 可在原页面复核这次选择。弹窗只使用自己的附件和回执。空白编辑器生成草稿时，Tabnip 核对原账号、草稿、文件身份和上传完成提示。转码后的预览必须能通过同一个素材编号追溯到此前两次像素一致的原图。仅有「已保存」、文件名、尺寸或 100% 进度时，上传仍待确认。

## 滚动结果

单次滚动和批次中的最后一次滚动会返回 `scroll`。`page`、`region` 和 `frame` 分别表示已滚动整页、主内容区和同源内嵌区域。滚动后重新读取，核对当前位置和控件。

`top` 和 `bottom` 表示已到边界，`none` 表示没有可滚动区域，`ambiguous` 表示有多个可能的目标，`unavailable` 表示目标不可用。这些情况不会要求人工接管，可以继续读取。若位置没变且批次下一步要点击、填写、选择或导航，批次会在该步前返回 `scroll_unchanged`。请先查看当前控件再重新安排操作。

## 状态与恢复

| 状态 | 下一步 |
| --- | --- |
| `approval` | 在工具栏弹窗核对网站和操作范围。若提示窗口异常，再按[窗口恢复](../INSTALL.md#设置与窗口恢复)处理。 |
| `site_blocked` | 站点在禁止访问的范围内，停止任务。 |
| `running` | 可以执行已批准的操作。页面尚未就绪或内容为空时，见[读取结果](#读取结果)。 |
| `verify` | 正在核对 `expect`。可只读检查，或用 `cancel` 取消。`finish` 受上传、提交和接管保护。`stop` 停止并留下页面。 |
| `manual` / `paused` | 已暂停。`reason` 表示原因，需要手动操作时可在 Chrome 里接管。 |
| `human` | 人工操作中，自动读写暂停。 |
| `returned` | 已交还，正在核对任务和标签页。 |
| `idle` | 没有活动任务。 |

`blocked` 可能表示目标被遮挡，可以重读页面，处理遮挡后继续。`stale` 提示凭证、控件或预期结果已失效。`ambiguous` 表示不能唯一定位，`not_found` 表示没有找到匹配控件。`duplicate` 表示编号已用，或该任务已核实同一视频公开或同一稿件已提交。`wait_busy` 表示该任务已有等待者。遇到 `timeout`、`unknown` 或 `disconnected`，先核对当前任务状态和页面结果。
