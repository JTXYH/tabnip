# 操作结果与稳定性回归

## 分阶段核对

同一个操作分别记录本机选择、编辑器中的附件、素材身份、处理提示、独立记录和提交结果。每次只合并同一任务、控制轮次、文档、编辑区域和素材的观察。图像像素相同、已有编号指向同一对象、可追溯的派生图和来源不明的不同图片分开处理。文件名、尺寸、保存提示或请求结束都不能单独确认处理完成。

独立核对使用原任务和另一个同源只读任务。缺少一次观察时从头计数。已建立本地附件保护后，同一资源的拒绝或身份冲突会保留，后续读到成功也不能抹掉。释放保护前再次核对页面是否变化。每次选文件和提交都只发送一次，复核只读。两个网页不能原子读取，核对之后发生的撤销、下架或访问策略变化需要重新确认。

| 场景 | 检查 |
| --- | --- |
| 未知进度、弹窗和背景编辑器并存、图片缩放、同编号公开记录 | [分阶段回放](../tests/evidence.test.mjs) |
| 原编辑器与只读页面之间切换账号、换稿、替换素材或断线 | [任务驱动](../tests/stability.test.mjs) |
| 本地模拟分片、独立处理失败、同尺寸错图、公开和非公开状态 | [隔离浏览器](../tests/evidence-browser.mjs) |
| 字数与播放器归属、旧引用只读回查、草稿控件标识、写入保护 | [配对命令行](../tests/indicator-browser.mjs) |

## 审计结论

从命令行、原生通信、扩展任务和页面脚本四层追踪同一个操作。以下问题均用隔离页面或模拟通信复现。

| 旧行为 | 后果 | 现在核对的证据 |
| --- | --- | --- |
| 控件列表按可访问名称定位，表单回读还依赖另一套固定标识 | 三个输入框都有引用，标题、描述、替代文本却显示未暴露 | 共用名称、可见性、当前文档、编辑区域和真实值。创建和编辑使用相同映射，单项与整表必须读到相同的文案 |
| 事件已发送、页面出现目标和写入成功共用一个成功标记 | 旧文字、下一步读取、输入回滚或别处的提示可能掩盖失败 | 逐步核对新条件。检查失焦后的控件、实际标签、活动账号、保存值和提交链接 |
| 中断时只知道任务仍在运行 | 重试可能重复提交，凭据丢失后无法定位原任务 | 写入前占用操作编号，保留进度和未确认标记。重连查原任务，恢复检查不重放动作 |
| 关闭复用读写前的页面加载检查 | 导航不结束时连续两次 `finish` 都返回 `loading`，任务仍为 `running` | 仅核验归属和控制权，按标签号移除，再确认已消失。重复请求只查已确认的关闭记录 |
| 按名称把 X 主页的 `Post` 链接当成最终发布按钮 | 等待编辑器超时后误报 `submission: "unknown"`，无法导航或关闭 | 普通同源链接可恢复。提交标记、明确核对提交的动作和同名发布按钮仍受保护 |
| 收到选文件成功回包后才保存核对条件 | 网站先清空文件框或连接中断时，上传处于未知状态，`--resume` 返回 `stale` | 选择前登记文档和本次操作。原页面单独记录实际选择，与当前文件、草稿及新证据比对 |
| 上传后文件框消失，完成提示、预览和实际素材混在一起 | 同尺寸的另一张图、旧提示或未完成的预览可能让任务误判 | 先检查同一账号和编辑区。对照原图完整像素，分别报告已附加、上传完成和明确失败 |
| 提交后弹窗遮住列表，列表还在展示旧草稿 | 已公开的稿件无法结束，重发又可能产生副本 | 原 Studio 列表在安全条件下最多刷新一次。只接受同一视频连续两次公开。失败与成功冲突时不解除保护 |
| 页面给出结论时连接、存储或控制权发生变化 | 结果未保存却已能重试或关闭 | 写操作前保存绑定，确认结果与解除保护一并保存。旧验证不能解除新操作的保护 |
| 按调用方指定的账号或保存提示判断外语表单的用途 | 用途不明的 POST 表单可能在核对账号时被提交 | 先辨认控件和表单实际提交方式。用途不明且检查不符时拒绝点击 |
| 没有稿件编号的页面保留原发布按钮 | 成功提示消失后换操作编号仍能点击同一按钮 | 原文档记录已确认的提交控件，再次派发前核对编辑区和控件特征。页面重建后这条记录失效 |
| 首次关闭与查询历史记录的条件不同 | 含超时、仍在运行或待确认标记的矛盾回包可能被当作已关闭 | 两条路径共用命令行回执校验。冲突时不报成功，不依据冲突回包丢弃任务凭据 |

## 结果判定

`state` 描述任务控制权。`outcome` 描述操作结果。`steps` 按顺序记录批次各步。[命令示例](cli.md#等待目标出现)列出具体输入格式。

动作派发、字段回读、附件身份、上传完成和提交成功各自有独立的判断条件。结果缺失或冲突时保留未确认状态。恢复不重放操作，结束任务仅处理已核实归属的标签。

## 通用恢复的验收条件

`npm run test:recovery` 用配对后的命令行访问隔离测试页，详见[独立浏览器验证](testing.md#optional-browser-fixture)。验证按对象身份和页面变化组织。控件延迟出现、遮挡消失、输入回滚、账号或草稿变化、同一张图最后一个像素不同，都有独立断言。提交测试要求同一确认和公开记录连续两次匹配，换端口、换账号、重复行、旧记录均不得通过。重复请求需要核对实际点击次数。已有保存或发布结果的生产站点仍需分别验收。

## 可复现用例

每发现一个真实问题，先用最小隔离页面或模拟通信复现，在修复前确认用例失败，保留失败条件和修复后的断言。每次合并后按[完整测试流程](testing.md)重跑。

| 场景 | 检查位置 |
| --- | --- |
| 交叉检查连续观测、文档切换、错误账号、冲突回执、任务替换、存储异常和取消，验证普通网站和自定义端口 | [组合测试](../tests/verification.test.mjs)、[任务状态](../tests/stability.test.mjs)、[隔离 Chrome](../tests/drafts.mjs) |
| 恢复 Studio 草稿、标题、描述、7 个标签、关联视频、公开选择、错视频、短暂回滚、丢回包、刷新、断线恢复和防重复发布 | [隔离 Chrome](../tests/drafts.mjs)、[页面证据](../tests/studio.test.mjs)、[原生桥](../tests/studio.integration.mjs)、[任务状态](../tests/stability.test.mjs) |
| X 聚合按钮拆分、同名账号、刷新后实际账号、假切换和侧边栏 Post 导航 | [隔离 Chrome](../tests/x-accounts.mjs)、[独立引用](../tests/x-accounts.test.mjs)、[原生桥](../tests/x-accounts.integration.mjs) |
| Pinterest 草稿字段、文档完成后迟到的预览、固有尺寸、素材标识、明确失败、重新加载、原生进程重连和防重复上传 | [隔离 Chrome](../tests/drafts.mjs)、[素材证据](../tests/pin-draft.test.mjs)、[原生桥](../tests/pin-draft.integration.mjs) |
| 创建页上传、三项文案、异步保存、折叠、展开、重开编辑、空链接与 披露选项。富文本复用评论输入组件时逐项比对 `field` 与 `pin`，排除独立评论列表 | [隔离 Chrome](../tests/stability.mjs)、[页面回归](../tests/stability.test.mjs)、[回执集成](../tests/receipts.integration.mjs) |
| 原生、受控输入、富文本、开放式 Shadow DOM、弹窗、重复控件、标签、失焦回滚 | [页面](../tests/page.test.mjs)、[稳定性用例](../tests/stability.test.mjs) |
| 图标按钮、悬停展开菜单、树项点击、自动切换和单次指定 CDP、每步断开调试连接 | [鼠标操作](../tests/pointer.mjs)、[完整 Chrome 流程](../tests/chrome.e2e.mjs) |
| 文件选择、分块传输、拒绝、回执超时及恢复 | [文件框](../tests/upload.test.mjs)、[上传桥接](../tests/upload.integration.mjs)、[任务](../tests/tasks.test.mjs) |
| 原图和背景图、字数统计和文件进度、弹窗与后台表单、首次分配草稿编号、迟到回执和转码后的图片 | [隔离浏览器](../tests/media-surfaces.mjs)、[进度与归属](../tests/stability.test.mjs)、[草稿与冲突](../tests/pin-draft.test.mjs) |
| X 主页链接等待 10 秒超时后读取、同源导航和关闭，空编辑器，确认发布，提交超时后禁止重发和关闭 | [稳定性用例](../tests/stability.test.mjs)、[隔离 Chrome](../tests/stability.mjs) |
| 原编辑器的 Studio 私享保存和检查结果、X 文件名与就绪状态、Pinterest 无编号预览的逐像素比对。冲突、处理中和仅保存草稿时保留待核验状态 | [三站隔离页面](../tests/drafts.mjs)、[视频回执](../tests/stability.test.mjs)、[单图回执](../tests/pin-draft.test.mjs) |
| Studio 迟到的上传完成提示和唯一新链接，明确失败，保留文件对象，或在文件框清空后核对原文件名和就绪状态，同时检查移除按钮和有效视频预览。单图核对控件和原文件像素，另一张同尺寸图片，旧链接、换文件、换文档、换草稿和多个候选继续保护 | [稳定性用例](../tests/stability.test.mjs)、[隔离 Chrome](../tests/stability.mjs) |
| 单页应用切换、账号列表误判、旧提示、其他表单的回执、晚到的回执与重复提交 | [批次](../tests/batch.test.mjs)、[任务驱动](../tests/driver.test.mjs)、[隔离页面](../tests/stability.mjs) |
| 原生进程断线、取消、重新连接、凭据回收、旧版回执不完整 | [本机集成](../tests/native.integration.mjs)、[任务恢复](../tests/tasks.test.mjs) |
| 首次导航没有响应、同源跳转、越界暂停、接管、关闭竞态、邻居标签和控制权 | [浏览器绑定](../tests/browser.test.mjs)、[完整 Chrome 流程](../tests/chrome.e2e.mjs) |
| 菜单栏直达管理窗口、退出、图标组合与连接管理 | [图标和窗口](../tests/icons.test.mjs)、[Mac 验收](testing.md#mac-app-visibility) |

## 2026-12-30 隔离复测

以下为旧版本的历史测量。当前版本只确认本地附件时仍保留上传保护。

本地通用包使用 Chrome for Testing 153.0.8010.12，中文浅色和英文深色各用独立配置并行运行。所有网页、账号、稿件和回包均来自本地测试。没有访问线上作品或发布测试内容。

| 项目 | 实测结果 |
| --- | --- |
| 连续任务 | 每组 10 轮、71 个常规任务、838 次记录到的调用，另有 10 个专项任务。两组合计 162 个任务完成关闭检查。每组另查 10 次重复关闭 |
| 超时与恢复 | 每组各恢复 10 次迟到的上传、附件和发布结果。核对前拒绝关闭或重发，核对后能继续或关闭。文件选择和提交事件均未重放 |
| Studio | 旧草稿行被「发布于 2026年12月30日」弹窗遮住。只点一次发布，列表请求为首次 GET 和一次刷新 GET。连续两次公开才确认。换视频、回滚或冲突均不能确认 |
| X 与普通编辑器 | 图片已附加与上传完成分别验证。1051 × 1079 的错图仅最后一个像素不同，仍被拒绝。换回原图后仅确认附加。删除发布提示再换编号，原提交按钮没有第二次点击 |
| Pinterest | 页面完成后延迟 1450 毫秒才插入图片，中文约 1580 毫秒、英文约 1569 毫秒读到素材编号和 16 × 16 预览，均为 `preview`。草稿保存没有被当成上传完成 |
| 组合与通信检查 | 579 项 JavaScript 测试、28 项 Rust 测试通过。57 项通信集成测试分别用调试程序和通用包通过。组合检查覆盖 343 种 Studio 观察顺序和 432 种上传条件 |

早期一次连续测试停在审批阶段，未进入目标网页。加入诊断后没有复现，原因未确定。测试已改为等上一张完成卡片移除，再核对点击位置属于当前任务，只点击一次。最终两组未再出现该停顿。

这些结果只覆盖可识别的操作和页面证据。原文档销毁后，如果没有稳定稿件标识或可用的原文件证据，不能依据相似的预览、页面文字或历史截图解除保护。保留原页面核对，禁止重发。

### 2026-12-30 单图回执补测

用同一版本的隔离 Chrome 和本地模拟页，分别运行中文浅色、英文深色。每组设置 `TABNIP_STABILITY_LOOPS=10`，记录 71 个常规任务和 16 个专项任务。两组共 174 个任务完成关闭检查，另有 20 次重复关闭。每组分别恢复 10 次迟到的上传、附件和提交结果。

| 复现场景 | 结果 |
| --- | --- |
| 同一张 32 × 32 PNG，选择一次后清空文件框 | A 组为普通预览和按钮，B 组的预览和两个按钮都带文件名，C 组仅预览带文件名。三组均为 `attached`。B 组中英文分别耗时 10.6 和 9.0 毫秒。发布次数为零 |
| 文件名冲突 | 移除按钮指向另一文件时，`expect --resume` 超时，原任务保留。改回正确标签后核验成功，未再次选图 |
| 单图草稿与设计弹窗 | 页面完成后 1450 毫秒才出现「为创建 Pin 图上传的图片」。两组均读到素材编号和 16 × 16 预览。弹窗有三个图层按钮，能单独读到 `preview`，缺少的字段仍为不可读。「更改已保存」不确认上传 |
| 刷新与重启 | 只保存首次识别的素材编号与任务、视图组合的摘要。换图、换稿或切换账号均不能用别处的成功或失败提示解除保护。原稿、原图和明确回执匹配后可以关闭 |

本次独立构建通过 597 项 JavaScript 测试、28 项 Rust 测试，调试版和通用包分别通过 57 项通信测试。额外的任务卡测试在与其他浏览器并行运行时出现过首个本地页面导航取消。原始用例单独运行时中英文均通过，取消原因尚未确定。以上用例没有向线上账号上传或发布内容。

## 性能基线

2026-12-29 的本地通用构建，Apple 芯片，Chrome for Testing 153.0.8010.12。中英文各 10 轮，均用临时 HOME、独立配置和本地模拟数据。以下为中文 10 轮的毫秒读数。百分位使用最近秩法。数据用于同环境比较，不能推算线上平台的保存或发布耗时。

| 测量项 | 中位数 | P95 | 起止点 |
| --- | ---: | ---: | --- |
| CLI 响应 | 5.09 | 9.64 | 启动 `status TASK` 到收到并解析结果 |
| 页面可用 | 129.80 | 135.10 | 导航起点到创建表单挂载完成 |
| 字段回读 | 9.23 | 10.77 | 启动 `pin TASK --timing` 到完整回包 |
| 扩展探测 | 4.00 | 6.00 | 上一行中扩展用于页面探测的时间 |
| 页面实际保存 | 131.70 | 132.00 | 最后一次输入到模拟站点实际写入本地存储，含 130 毫秒延迟 |
| 确认保存 | 349.55 | 361.85 | 三次填写开始到命令行收到提示和完整字段核对结果 |
| 慢加载结束 | 21.05 | 37.46 | 首次 `finish` 及标签移除核实 |
| 重复结束 | 4.66 | 8.93 | 再次 `finish` 查询已关闭的结果 |

上表的历史基线每轮 5 个任务，中文记录 550 次调用，英文记录 551 次，多出一次只读状态查询。

当前回归每轮 7 个任务，整组额外运行一次 10 秒的导航超时。10 轮应确认 71 次首次关闭和 10 次重复结束。预期负例为 `unknown` 60 次、`stale` 10 次、`upload_failed` 10 次、`unconfirmed` 10 次、`duplicate` 20 次和 `timeout` 11 次。每轮各确认一次迟到的上传和发布回执。格式 2 的成功样例在选入时提供独立的上传完成提示。已返回 `uploaded` 后再次尝试恢复，才应收到这里统计的 `stale`。缺少完成提示的样例另行检查，不能恢复写入。逐项比对文件选择次数、提交次数和其他页面身份。

[复测命令与汇总脚本](../perf/bench/README.md#operation-outcomes)会先断言失败分布和状态变化。原始计时文件仅写入测试副本。真实站点验收另行通过正常授权任务只读观察，禁止为了验证而发布作品。

### 补充复测与限制

- [工作流基准](../perf/bench/README.md#extension-workflow)单独测扩展弹窗。每组使用 10 个全新配置。首组就绪时间中位数 194 毫秒，最慢 27,636 毫秒。第二组中位数 88 毫秒，最慢 1,240 毫秒。两组均逐步核对了命令结果、每次查询的点击数和接管交还。首组长延迟原因未确认。
- 早期的进度卡片测试有两次等待本地页面超时。随后 56 次独立首次导航检查和最终包连续 4 轮中英文卡片测试均通过，未确认最初超时的原因。另在扩展弹窗关闭、任务窗口最小化后静置 120 秒，原任务可继续操作和回读。
- 安装后通过正常连接另开两个本机示例任务。一个页面始终没有返回响应头，首次结束耗时 50.42 毫秒，重复结束耗时 6.23 毫秒。另一个编辑器中的三项示例值在保存和重开后逐字一致，关闭慢页后仍能读到原值。最后任务数为 0。
- 真实站点只核对 X 和 YouTube Studio 的已登录入口、Pinterest 上传前的表单、已有作品详情和重开的编辑器。折叠时保留未确认状态，展开后逐项比对单字段和整表回执。上传、保存和提交的写入测试均使用隔离示例页，未向真实平台发布测试内容。


### Rendered editor scope

Opening a modal can suppress its background account marker in the accessibility tree. Only the same unique, previously observed account marker may carry its identity into the modal, and only while it is still rendered and unchanged in the original document. An absent, replaced, conflicting or actually hidden marker never grants a new account identity. A visible preview may contain a decorative raster hidden only from accessibility: read that raster only inside its own rendered, explicitly labelled preview. Pixel differences, hidden/duplicated images and another editor never confirm the selected file.

A progress indicator inside a shared composer wrapper is not automatically a file transfer. Require a stable, independently checkable text budget in its own semantic toolbar, or a unique native media player, an exact clock and a corresponding playback control. A workspace context label is not an upload status when it names a recognized non-file context and is structurally separate from file or live status controls. Unknown, changing, conflicting, and real transfer indicators remain blocking. These scoped observations do not establish server-side byte identity, restored-draft lineage, upload processing or public publication where the site does not expose those facts.

A named focused portal dialog can omit `aria-modal`. Scope to it only when it is rendered and hit-tested, its fixed portal covers the viewport, and a noninteractive blocking backdrop or a rendered but explicitly isolated background application corroborates the modal boundary. `display:contents` and `pointer-events:none` on portal wrappers do not by themselves hide the visible child. Native and explicitly declared modals take precedence; missing focus, explicit non-modal declarations, hidden or covered dialogs and ordinary floating panels cannot establish that boundary. Prior references still expire on scope or identity changes. No hidden controls become actionable and no upload or publication proof is relaxed.

During portal hydration, the already observed account marker may become accessibility-hidden before a new dialog can be independently detected. Keep its earlier identity (same rendered, connected, unique node and exact unchanged label) for at most 15 seconds, returning an unresolved account while no modal is verified. No action can dispatch during that gap. Recover only after the real foreground modal has been re-established; changed, duplicate, replaced, removed or genuinely hidden/inert markers invalidate the retained identity. A previously hidden account is never newly identified this way.
