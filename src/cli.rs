use crate::{PROTOCOL, Result, VERSION, error, files, host, language, wire};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::{self, BufRead, IsTerminal, Read},
    os::unix::net::UnixStream,
    path::Path,
    process::ExitCode,
    time::{Duration, Instant},
};

fn help() {
    let zh = language() == "zh";
    println!("Tabnip {VERSION}   •   macOS / Chrome");
    println!(
        "{}",
        if zh {
            "用法   tabnip [--brief] [--profile ID] 命令"
        } else {
            "Usage   tabnip [--brief] [--profile ID] COMMAND"
        }
    );
    for (usage, en, cn) in [
        (
            "--brief",
            "Shorter successful page replies. Keep errors, uncertainty and receipts.",
            "精简成功的页面回执，保留错误、待核验状态和操作证据。",
        ),
        (
            "install EXTENSION_ID [--link]",
            "Register the local host",
            "登记本机通信程序",
        ),
        (
            "switch-extension OLD_ID NEW_ID",
            "Switch the registered extension after disconnecting all profiles",
            "断开全部配置后，将已登记的扩展 ID 换成新 ID",
        ),
        (
            "installation | profiles | doctor",
            "Inspect the install, list profiles or test the bridge",
            "查看安装状态、在线配置或检查连接",
        ),
        (
            "start URL SUMMARY [--interact] [--agent NAME] [--name NAME]",
            "Start a read-only task by default. Set the tab group name with --name.",
            "任务默认只读。用 --name 指定标签组名。",
        ),
        (
            "status [TASK]",
            "List tasks or check one task",
            "列出全部任务或查看指定任务状态",
        ),
        (
            "activity TASK find|think|idle",
            "Show a search, analysis or idle animation between page actions",
            "在网页操作之间显示查找、分析或待命动画",
        ),
        (
            "snapshot TASK [MODE] [FILTER]",
            "Compact text, controls or both",
            "精简快照，模式为 text、controls 或 both",
        ),
        (
            "batch TASK ID",
            "JSON steps on stdin. Optional mouse input with [\"click\",\"Label\",\"cdp\"].",
            "从标准输入读取 JSON 步骤。[\"click\",\"控件名\",\"cdp\"] 可指定鼠标点击。",
        ),
        (
            "wait TASK [SECONDS]",
            "Wait for approval or return (profile default)",
            "等待授权或交还（默认时间见设置）",
        ),
        (
            "find TASK FILTER",
            "Search document text, including offscreen matches",
            "在整篇文档里查找文字，含屏幕外的内容",
        ),
        (
            "refs TASK [FILTER] [--offset N]",
            "Get fresh controls by label or role, without page text",
            "按名称或角色查控件编号，省略正文",
        ),
        (
            "read TASK [OFFSET]",
            "Read visible text and get fresh controls",
            "读取可见原文和新的控件编号",
        ),
        (
            "links TASK | media TASK",
            "Read public post links or media playback details on the task page",
            "读取任务页的公开作品链接或媒体播放信息",
        ),
        (
            "attachments TASK [--match IMAGE]",
            "Inspect the current preview or compare local image pixels without selecting a file",
            "只读检查附件预览，或与本地原图逐像素比对，不操作网页文件框",
        ),
        (
            "field TASK REF",
            "Read one fresh field, switch, tag list or file count",
            "用新引用回读单个字段、开关、标签列表或已选文件数",
        ),
        (
            "terminal TASK [REF]",
            "Read visible terminal output. Canvas text may contain recognition errors.",
            "读取终端可见内容。画布识别可能有误。",
        ),
        (
            "enter TASK REF ID",
            "Send Enter once to a verified terminal. Inspect output before any further action.",
            "向核对过的终端发送一次回车。先核对输出，再决定下一步。",
        ),
        (
            "pin TASK [--timing]",
            "Inspect a Pin without saving. Add --timing for page and extension timings",
            "只读核对 Pin。加 --timing 查看页面加载和扩展耗时",
        ),
        (
            "open TASK VIEW ID URL",
            "Navigate within the approved origin",
            "访问已授权的同源地址",
        ),
        (
            "click TASK REF ID [--cdp]",
            "Choose the click method automatically or use --cdp for one Chrome mouse click.",
            "默认自动选择点击方式。--cdp 仅用于本次 Chrome 鼠标点击。",
        ),
        (
            "hover TASK REF ID",
            "Hover over a button or link without clicking",
            "将鼠标移到按钮或链接上，不点击",
        ),
        (
            "fill TASK REF ID [enter|comma]",
            "Fill from stdin. Use enter or comma to commit and verify tags.",
            "从标准输入填写文字。用 enter 或 comma 逐个提交并核对标签。",
        ),
        (
            "upload TASK REF ID [--expect TEXT] FILE [FILE ...]",
            "Verify file selection and optionally wait for a new upload status",
            "核对已选文件，可加 --expect 等待新的上传完成提示",
        ),
        (
            "select TASK REF ID",
            "Read an option label, checked or unchecked from stdin",
            "从标准输入读取选项名称或 checked、unchecked",
        ),
        (
            "scroll TASK VIEW ID up|down",
            "Move one viewport",
            "滚动一屏",
        ),
        (
            "expect TASK --resume [--from READ_TASK] [SECONDS]",
            "Recheck a pending upload, submission or previous condition without resending",
            "复核待确认的上传、提交或上次的等待条件，不重发",
        ),
        (
            "expect TASK TEXT [SECONDS]",
            "Verify new text (profile default)",
            "核对新出现的文字（默认时间见设置）",
        ),
        (
            "cancel TASK",
            "Cancel a pending expectation and keep the task open",
            "取消正在等待的核对，保留任务和页面",
        ),
        (
            "handoff TASK REASON [SECONDS]",
            "login / confirm / blocked / other",
            "login / confirm / blocked / other",
        ),
        (
            "finish TASK [--close-unconfirmed] | stop TASK",
            "Finish closes the task tab. Stop keeps it. Closing an unconfirmed task requires explicit consent.",
            "finish 关闭任务页，stop 保留页面。关闭结果未确认的任务需明确同意。",
        ),
        (
            "forget PROFILE | uninstall",
            "Disconnect the extension first",
            "先在插件里断开连接，再清除配对或卸载",
        ),
    ] {
        println!("  {usage:36}  {}", if zh { cn } else { en });
    }
}

fn message(code: &str, locale: &str) -> &'static str {
    let (en, cn) = match code {
        "usage" => ("Check the command with --help.", "请用 --help 核对命令。"),
        "batch" => ("Check the JSON steps.", "请检查 JSON 步骤。"),
        "terminal_unavailable" => (
            "No readable terminal output. Take over to check the screen. Do not resend input.",
            "当前终端没有可读输出。请接管核对画面，勿重复输入或回车。",
        ),
        "terminal_dispatch" => (
            "Input sent. Check terminal output with a fresh reference. Do not resend.",
            "已发出输入。请用新引用核对终端输出，勿重复输入或回车。",
        ),
        "upload_picker_changed" => (
            "The file picker changed. Upload unconfirmed. Check with expect TASK --resume. Do not select the file again.",
            "文件框已变化，上传结果待确认。用 expect TASK --resume 核对，勿重选文件。",
        ),
        "resource_missing" => (
            "The original selection has no verified resource binding. Do not select the file again.",
            "原选择与素材编号还没对应上。请勿重新选文件。",
        ),
        "resource_conflict" => (
            "The account, draft or resource does not match. Keep the pending operation.",
            "账号、草稿或素材存在冲突。原操作仍待确认。",
        ),
        "resource_rejected" => (
            "The matching record reports an error. Check the original operation without retrying.",
            "对应的处理记录报错。请核对原操作，勿重传。",
        ),
        "resource_pending" => (
            "Processing or stable confirmation is pending. Do not upload again.",
            "仍在处理或等待稳定读回。请勿重传。",
        ),
        "resource_row_missing" => (
            "No independent processing record for this selection. Do not upload again.",
            "未找到与本次选择对应的独立处理记录。请勿重传。",
        ),
        "source_changed" => (
            "The authorised result task changed or is not available. The original operation remains unconfirmed.",
            "已授权的结果页有变化或不可用。原操作仍待确认。",
        ),
        "source_readonly_required" => (
            "The result task was started with interaction permission. Start a separate read-only task on the same-origin result list (without --interact), then resume. Do not repeat the original operation.",
            "结果任务启用了交互权限。请在同源结果列表另启只读任务（不加 --interact）再核对，勿重复原操作。",
        ),
        "public_row_missing" => (
            "Confirmation found. Verify the public record with expect TASK --resume --from READ_TASK using an authorized read-only list. Do not submit again.",
            "已找到提交回执。可用 expect TASK --resume --from READ_TASK 核对已授权只读任务中的公开记录，勿重复提交。",
        ),
        "publication_receipt_missing" => (
            "No matching confirmation yet. Check the original task with expect TASK --resume. Do not submit again.",
            "尚未找到匹配的提交回执。用 expect TASK --resume 继续核对原任务，勿重复提交。",
        ),
        "value_unstable" => (
            "The page did not retain the requested value. Read the same field again before continuing.",
            "网页没有稳定保留填入的值，请先回读该字段。",
        ),
        "target_busy" | "target_moving" => (
            "The control stayed busy or moving. No input was sent. Read it again when stable.",
            "控件仍在忙或移动，尚未发送操作。请等它稳定后重新读取。",
        ),
        "finish_pending" => (
            "Task kept open. Check with expect TASK --resume. Closing without confirmation ends recovery and requires explicit consent.",
            "结果待确认，已保留任务页。可用 expect TASK --resume 核对。关闭页面需明确同意，关闭后无法继续核对。",
        ),
        "upload_failed" => (
            "The site rejected the file. Check the picker and upload status.",
            "网站拒绝了文件，请核对文件框和上传状态。",
        ),
        "file" => ("Could not read the selected file.", "无法读取指定的文件。"),
        "blocked" => (
            "Check the target control and read again.",
            "请检查目标控件并重新读取。",
        ),
        "blocked_click" => (
            "Click blocked. Check the page and get a fresh reference. Never repeat a submission.",
            "点击受阻。请检查页面并重新获取控件引用，勿重复提交。",
        ),
        "blocked_cdp" => (
            "CDP input blocked. Check the target and Chrome permissions. Respect cancellation. Do not retry or switch input methods.",
            "CDP 操作受阻，请检查控件和 Chrome 权限。若已取消请停止，不要重试或换方式补点。",
        ),
        "preview_in_use" => (
            "Another tab is being viewed. Leave that preview in place. Read this task again when the window is free.",
            "任务窗口正在显示其他标签页。保留当前预览，窗口空闲后先重新读取本任务。",
        ),
        "handoff_in_use" => (
            "A person is using the task window. Keep their tab selected and check this task again after return.",
            "有人正在接管任务窗口，已保留对方的标签页。交还后请先核对本任务。",
        ),
        "foreground_busy" => (
            "Tab selection is busy or changed. Check the task and obtain fresh references before another action.",
            "任务标签正在被使用或已切换。请稍后核对页面并重新获取控件引用。",
        ),
        "shared_session" => (
            "Another task is using this shared sign-in. Finish that work first, then verify the account before editing.",
            "已有任务在使用同一登录会话。请等它结束，操作前重新核对当前账号。",
        ),
        "ambiguous" => (
            "Multiple matches. Check refs TASK FILTER and verify the target.",
            "匹配到多个控件。用 refs TASK 筛选词 查看候选项，核对目标。",
        ),
        "not_found" => (
            "No control in this view. Try refs TASK FILTER to search the document.",
            "视口内没有匹配的控件。用 refs TASK 筛选词 搜索已渲染的文档。",
        ),
        "no_public_link" => (
            "No supported public post link was found on the task page.",
            "任务页上没有找到可安全读取的公开作品链接。",
        ),
        "not_pin" => (
            "Open a supported Pinterest Pin page in this task.",
            "当前任务页不是受支持的 Pinterest Pin 页面。",
        ),
        "pin_unavailable" => (
            "No readable Pin details. Check that the page loaded and the extension supports pin. Do not publish again.",
            "暂时读不到 Pin 详情。请检查页面是否加载完成、扩展是否支持 pin。请勿重复发布。",
        ),
        "pin_ambiguous" => (
            "Multiple Pin sections are visible. Open the intended Pin and read again.",
            "页面中有多个 Pin 区域。请打开目标 Pin 后重新读取。",
        ),
        "pin_changed" => (
            "The page or Pin changed during the check. Verify the current Pin and read again.",
            "核对期间页面或作品发生变化。请确认当前 Pin 后重新读取。",
        ),
        "no_media" => (
            "No visible media player was found on the task page.",
            "任务页上没有找到可见的媒体播放器。",
        ),
        "media_unavailable" => (
            "Playback details are unavailable. Check the player and read again.",
            "暂时读不到完整的播放信息。请检查播放器后重新读取。",
        ),
        "comparison_unavailable" => (
            "No single readable image to compare. Check the editor, image format or preview. No file was selected.",
            "没有可唯一比对的图像，请检查编辑器、文件格式和预览。没有选择或上传文件。",
        ),
        "comparison_busy" | "attachment_busy" => (
            "The attachment area still shows processing. Check again on the original task without selecting the file again.",
            "附件区域仍显示处理中。请在原任务继续核验，勿重新选择文件。",
        ),
        "editor_busy" => (
            "The editor is busy. Upload progress is unclear. Check the original task again without selecting a file.",
            "整个编辑器仍在忙，无法判断上传进度。请在原任务继续核验，勿重新选择文件。",
        ),
        "progress_unbound" => (
            "A progress indicator could not be linked to a specific control. Check the original task again without selecting a file.",
            "页面有进度指示，但无法确定它属于哪个控件。请在原任务继续核验，勿重新选择文件。",
        ),
        "transfer_active" => (
            "The editor reports an upload or processing in progress. Wait and check the original task without repeating the upload.",
            "编辑器报告正在上传或处理文件。请稍后核验原任务，勿重复上传。",
        ),
        "preview_loading" => (
            "The media preview is still loading. Check again without selecting a file.",
            "媒体预览仍在加载。请稍后再读，勿重新选择文件。",
        ),
        "comparison_ambiguous" => (
            "The editor or attachment could not be identified uniquely. Check which draft is open. No file was selected.",
            "无法确定唯一的编辑器或附件，请核对当前草稿。本次没有选择文件。",
        ),
        "comparison_background" => (
            "A background preview is visible but its original pixels are unavailable. No image was downloaded or selected.",
            "检测到背景图预览，无法读取原始像素。本次没有下载或选择图片。",
        ),
        "pixels_different" => (
            "The pixels differ. Dimensions and filenames cannot establish image identity. No upload was attempted.",
            "预览和原图像素不同，尺寸和文件名无法证明图片一致。没有上传文件。",
        ),
        "same_asset_id" => (
            "Same asset ID, different preview pixels. Upload completion is unconfirmed.",
            "素材编号一致，预览像素不同。上传结果待确认。",
        ),
        "identity_loading" => (
            "The active account did not settle. Check the original task again without repeating the switch.",
            "当前账号尚未稳定，请在原任务继续核验，不要重复切换。",
        ),
        "identity_mismatch" => (
            "The active account differs from the requested account. Verify the current sign-in before editing.",
            "当前账号和目标账号不同。操作前请核对当前登录账号。",
        ),
        "identity_conflict" => (
            "The active account could not be identified uniquely. Check the sign-in before editing.",
            "页面的账号信息有冲突。操作前请确认当前登录账号。",
        ),
        "identity_scope_changed" => (
            "The original editor changed. Verify the account in the intended draft before editing.",
            "原编辑器已变更。操作前请在目标草稿中核对账号。",
        ),
        "unconfirmed" => (
            "Could not verify the edit, switch or tags. Check the form before publishing or retrying.",
            "无法确认填写结果、开关状态或标签。发布或重试前请先核对表单。",
        ),
        "page_unavailable" => (
            "Chrome could not read the document. Check that the page loaded and is accessible.",
            "Chrome 无法读取当前文档，请检查网页是否加载成功、是否允许访问。",
        ),
        "duplicate" => (
            "Action ID already used. Verify the result before continuing.",
            "动作编号已用过，请先核对结果。",
        ),
        "duplicate_file" => (
            "The draft already has an image or this file matches a recovered selection. Check the draft before continuing.",
            "草稿已有图片，或该文件与已核验的文件一致。请先检查草稿，勿重复上传。",
        ),
        "submission_failed" => (
            "The site reports that this submission failed. Check the original draft and reason before continuing.",
            "网站明确提示这次提交失败。请先核对原稿和失败原因，勿自动重发。",
        ),
        "loading" => (
            "Page still loading. Retry a read only.",
            "网页加载中，请稍后只重试读取。",
        ),
        "hidden_page" => (
            "The tab is hidden and has no readable content yet. Preview this task and read again.",
            "标签页处于隐藏状态，暂时没有可读内容。可预览此任务后重新读取。",
        ),
        "empty_page" => (
            "The document is ready but the current view has no readable text or controls.",
            "页面已就绪，当前视图暂时没有可读文字或控件。",
        ),
        "unreadable_dialog" => (
            "The dialog has no readable text or named controls yet. Retry only the read after it loads.",
            "当前弹窗没有可读文字或可识别的控件。请等弹窗加载后只重试读取。",
        ),
        "restricted_frame" => (
            "No readable content. An embedded document is inaccessible, cross-origin or sandboxed.",
            "没有读到有效内容。页面中的内嵌文档无法访问、跨域或受到沙箱限制。",
        ),
        "hidden_content" => (
            "Only hidden content or unnamed controls were found. Check the active dialog or editor.",
            "只发现隐藏内容或无名控件，请检查当前弹窗或编辑器是否可见。",
        ),
        "offline" => (
            "Open Chrome and connect the extension.",
            "请打开 Chrome 并连接扩展。",
        ),
        "access_denied" => (
            "Local access denied. Check the connection with tabnip doctor in an authorized environment on this Mac.",
            "当前环境无权访问本机 Tabnip。请在获准的本机环境中运行 tabnip doctor 核实连接。",
        ),
        "socket" => (
            "Local communication failed. Check the connection with tabnip doctor.",
            "本机通信异常，请用 tabnip doctor 核实连接。",
        ),
        "multiple" => (
            "Choose one profile with --profile.",
            "请用 --profile 指定配置。",
        ),
        "unpaired" => (
            "Open Tabnip in Chrome and click Confirm pairing.",
            "请打开 Chrome 中的 Tabnip，点击「确认配对」。",
        ),
        "installed" => (
            "Host registered. Click Connect in the extension.",
            "已登记，请在扩展中点击连接。",
        ),
        "uninstalled" => (
            "Local host removed. Remove the extension in Chrome.",
            "本机程序已移除。请在 Chrome 中移除扩展。",
        ),
        "forgotten" => ("Local pairing removed.", "本地配对已清除。"),
        "connected" => ("Connected.", "连接正常。"),
        "client_limit" => (
            "All working connections are in use. Check status or stop a task.",
            "普通命令行连接已满，仍可查询状态或停止任务。",
        ),
        "maintenance_busy" => (
            "Check active tasks and disconnect the extension before maintenance.",
            "请检查当前任务，维护前请在扩展中断开连接。",
        ),
        "busy" => (
            "Task busy. Check status. During verification, use read, cancel or finish. Do not repeat clicks.",
            "任务忙，请先查看状态。核对期间可用 read 读取、cancel 取消核对或 finish 关闭任务页。请勿重复点击。",
        ),
        "start_busy" => (
            "Cannot start another task. Check status and the task limit.",
            "暂时不能新建任务。请检查当前任务和并发上限。",
        ),
        "cancelled" => (
            "Verification cancelled. Check completed steps and do not submit again.",
            "核对已取消，请检查已执行的步骤，勿重复提交。",
        ),
        "not_verifying" => (
            "No verification is pending for this task. Check status.",
            "此任务当前没有正在等待的核对，请查看状态。",
        ),
        "expect_timeout" => (
            "Expected target not found in time. Check the page and completed steps. Do not submit again.",
            "未在规定时间内等到目标。请核对页面和已完成的步骤，勿重复提交。",
        ),
        "dom_timeout" => (
            "The result timed out. Check with expect TASK --resume. Do not submit again.",
            "等待点击结果超时。可用 expect TASK --resume 继续核对，勿重复提交。",
        ),
        "timeout" => (
            "Timed out. Check status before continuing.",
            "等待超时，请先查看状态。",
        ),
        "disconnected" => (
            "Connection lost. Check the original task. Do not repeat the action.",
            "连接中断，请核对原任务，勿重复操作。",
        ),
        "unknown" => (
            "Result unknown. Check the original task and page. Do not repeat the action.",
            "操作结果未知，请核对原任务状态和页面，勿重复操作。",
        ),
        "cdp_move" => (
            "CDP stopped at mouse movement, before the button press. Check the page. Do not replay the action.",
            "CDP 鼠标操作停在移动阶段，尚未发送按下事件。请先核对页面，勿重复操作。",
        ),
        "cdp_unknown" => (
            "CDP mouse input could not be confirmed. Check the page. Do not replay the action.",
            "无法确认 CDP 鼠标操作的结果。请先核对页面，勿重复操作。",
        ),
        "unsafe_dir" | "unsafe_file" => (
            "Check ownership and file permissions.",
            "请检查本机文件归属和权限。",
        ),
        "extension_id" => (
            "Copy the ID shown in the extension.",
            "请复制插件显示的扩展 ID。",
        ),
        "registration" => (
            "Registration missing or conflicting. Nothing was overwritten. If the ID changed, choose Change Extension in the Tabnip Mac app.",
            "登记缺失或冲突，未覆盖已有登记。若扩展 ID 已变，请在 Mac 版 Tabnip 中选择「更换扩展」。",
        ),
        "task" => ("Check the task and profile.", "请核对任务和用户配置。"),
        "approval" => (
            "Approve this task in the extension.",
            "请在扩展中批准本次任务。",
        ),
        "scope_paused" => (
            "Out of scope. Use finish TASK to close only the verified task tab, or stop TASK to keep it.",
            "页面已超出授权范围。用 finish TASK 只关闭核实归属的任务页，或用 stop TASK 保留页面。",
        ),
        "manual" => (
            "Take over in Tabnip, then click Return when done.",
            "请在 Tabnip 中接管，操作后点「交还」。",
        ),
        "verify" => ("Checking the result.", "正在核对结果。"),
        "dispatched" => (
            "Action dispatched. Check for the expected change. Do not replay the action.",
            "操作已发出，请核对页面是否出现预期变化，不要重放操作。",
        ),
        "ready" => ("Expected target appeared.", "指定目标已出现。"),
        "stale" => (
            "Read the page again to refresh controls.",
            "请重新读取页面以更新控件。",
        ),
        "scope" => ("Outside the approved scope.", "超出已授权的操作范围。"),
        "scroll_unchanged" => (
            "The page did not move. Check the current view before continuing.",
            "滚动位置未变，请先核对当前页面再继续。",
        ),
        "site_blocked" => (
            "This site is blocked in Tabnip settings.",
            "此网站已在 Tabnip 设置中禁止访问。",
        ),
        "stopped" => ("Task stopped. Page kept.", "任务已停止，页面已保留。"),
        "version" => (
            "Update the CLI and extension together.",
            "请同时更新 CLI 和扩展。",
        ),
        "url" => (
            "Use a full HTTP or HTTPS URL without credentials. Check the port, query and fragment.",
            "请使用不含凭据的完整 HTTP 或 HTTPS 地址，检查端口、查询参数和片段。",
        ),
        "path_long" => ("The local socket path is too long.", "本机通信路径过长。"),
        "wait_busy" => ("A wait is already in progress.", "已有等待命令在运行。"),
        _ => (
            "Check the result code and task state.",
            "请检查返回码和任务状态。",
        ),
    };
    if locale == "zh" { cn } else { en }
}

fn bounded_input(input: impl BufRead, interactive: bool, limit: usize) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    let mut reader = input.take(limit as u64 + 1);
    if interactive {
        reader.read_until(b'\n', &mut body)
    } else {
        reader.read_to_end(&mut body)
    }
    .map_err(|_| "usage")?;
    if body.len() > limit {
        return Err("usage");
    }
    Ok(body)
}

fn stdin_text(limit: usize) -> Result<String> {
    let bytes = bounded_input(io::stdin().lock(), io::stdin().is_terminal(), limit)?;
    let text = String::from_utf8(bytes).map_err(|_| "usage")?;
    let value = text.trim_end_matches(['\n', '\r']);
    if value.is_empty() || value.chars().any(char::is_control) {
        return Err("usage");
    }
    Ok(value.to_owned())
}

fn number(n: Option<&&str>, min: u64, default: u64, max: u64) -> Result<u64> {
    match n {
        Some(s) => s
            .parse::<u64>()
            .ok()
            .filter(|x| (min..=max).contains(x))
            .ok_or("usage"),
        None => Ok(default),
    }
}

// The app must present the credential for this specific action and round.
// Never accept a preview as a handoff or put either on the command line.
fn card_button(text: &str, credential: &str) -> Result<Value> {
    let value: Value = serde_json::from_str(text).map_err(|_| "request")?;
    if value.as_object().map(|obj| obj.len()) != Some(2)
        || !value["round"]
            .as_u64()
            .is_some_and(|r| (1..(1 << 53)).contains(&r))
        || !wire::is_hex(value[credential].as_str().unwrap_or(""), 32)
    {
        return Err("request");
    }
    Ok(value)
}

fn arguments(parts: &[&str]) -> Result<Value> {
    match parts {
        ["batch", _, id] => {
            if id.is_empty()
                || id.len() > 24
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            {
                return Err("usage");
            }
            let body = bounded_input(io::stdin().lock(), io::stdin().is_terminal(), wire::LIMIT)
                .map_err(|_| "batch")?;
            let steps: Value = serde_json::from_slice(&body).map_err(|_| "batch")?;
            if !steps.as_array().is_some_and(|values| !values.is_empty()) {
                return Err("batch");
            }
            Ok(json!({"batch":id,"steps":steps}))
        }
        ["snapshot", _, rest @ ..] if rest.len() <= 2 => {
            let mut step = vec!["read"];
            step.extend_from_slice(rest);
            Ok(json!({"batch":"snapshot","steps":[step]}))
        }
        ["status"] | ["status" | "stop" | "finish" | "cancel", _] => Ok(json!({})),
        ["finish", _, "--close-unconfirmed"] => Ok(json!({"closeUnconfirmed":true})),
        [detail @ ("links" | "media" | "pin" | "attachments"), _] => Ok(json!({"detail":detail})),
        ["attachments", _, "--match", path] if !path.is_empty() => {
            Ok(json!({"detail":"attachments","compare":true}))
        }
        [kind @ ("field" | "terminal"), _, reference]
            if !reference.is_empty()
                && reference.len() <= 96
                && reference
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) =>
        {
            if *kind == "terminal" {
                Ok(json!({"ref":reference}))
            } else {
                Ok(json!({"detail":"field","ref":reference}))
            }
        }
        ["pin", _, "--timing"] => Ok(json!({"detail":"pin","timing":true})),
        ["activity", _, kind @ ("find" | "think" | "idle")] => Ok(json!({"kind":kind})),
        ["start", url, summary, flags @ ..] => {
            let mut interact = false;
            let mut agent = None;
            let mut name = None;
            let mut flags = flags.iter().copied();
            while let Some(flag) = flags.next() {
                match flag {
                    "--interact" if !interact => interact = true,
                    "--agent" if agent.is_none() => agent = Some(flags.next().ok_or("usage")?),
                    "--name" if name.is_none() => name = Some(flags.next().ok_or("usage")?),
                    _ => return Err("usage"),
                }
            }
            // Match the extension's UTF-16 limits before persisting a task file.
            if url.chars().any(char::is_control) {
                return Err("url");
            }
            if summary.trim().is_empty()
                || summary.encode_utf16().count() > 96
                || summary.chars().any(char::is_control)
            {
                return Err("request");
            }
            let mut args = json!({"url":url,"summary":summary,"interact":interact});
            for (key, label) in [("agent", agent), ("name", name)] {
                let Some(label) = label else { continue };
                if label.encode_utf16().count() > 32
                    || !label.starts_with(char::is_alphanumeric)
                    || !label.ends_with(char::is_alphanumeric)
                    || !label
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'))
                {
                    return Err("request");
                }
                args[key] = json!(label);
            }
            Ok(args)
        }
        [cmd @ ("find" | "refs"), _, rest @ ..] => {
            let (filters, offset) = match rest {
                [head @ .., "--offset", n] if *cmd == "refs" => {
                    (head, number(Some(n), 0, 0, (1 << 53) - 1)?)
                }
                _ => (rest, 0),
            };
            let mut args = json!({"focus":cmd, "offset":offset});
            match filters {
                [] if *cmd == "refs" => {}
                [filter]
                    if *filter != "--offset"
                        && !filter.trim().is_empty()
                        && filter.encode_utf16().count() <= 96
                        && !filter.chars().any(char::is_control) =>
                {
                    args["filter"] = json!(filter);
                }
                _ => return Err("usage"),
            }
            Ok(args)
        }
        ["read", _, rest @ ..] if rest.len() <= 1 => {
            Ok(json!({"offset":number(rest.first(),0,0,(1 << 53) - 1)?}))
        }
        // Older protocol-v1 workers ignore useDefault and still require seconds.
        ["wait", _, rest @ ..] if rest.len() <= 1 => Ok(
            json!({"seconds":number(rest.first(),1,crate::LEGACY_WAIT_SECONDS,crate::WAIT_CEILING)?, "useDefault":rest.is_empty()}),
        ),
        ["status", _, "--card"] => Ok(json!({"card":true})),
        ["card-take", _] if !io::stdin().is_terminal() => card_button(&stdin_text(128)?, "handoff"),
        ["card-watch", _] if !io::stdin().is_terminal() => {
            card_button(&stdin_text(128)?, "preview")
        }
        [
            "handoff",
            _,
            reason @ ("login" | "confirm" | "blocked" | "other"),
            rest @ ..,
        ] if rest.len() <= 1 => Ok(
            json!({"reason":reason,"seconds":number(rest.first(),1,crate::LEGACY_WAIT_SECONDS,crate::WAIT_CEILING)?, "useDefault":rest.is_empty()}),
        ),
        ["expect", task, "--resume", "--from", from, rest @ ..]
            if rest.len() <= 1 && from != task && wire::is_hex(from, 12) =>
        {
            Ok(
                json!({"resume":true,"from":from,"seconds":number(rest.first(),1,crate::LEGACY_EXPECT_SECONDS,crate::WAIT_CEILING)?,"useDefault":rest.is_empty()}),
            )
        }
        ["expect", _, "--resume", "--from", ..] => Err("usage"),
        ["expect", _, "--resume", rest @ ..] if rest.len() <= 1 => Ok(
            json!({"resume":true,"seconds":number(rest.first(),1,crate::LEGACY_EXPECT_SECONDS,crate::WAIT_CEILING)?, "useDefault":rest.is_empty()}),
        ),
        ["expect", _, text, rest @ ..] if rest.len() <= 1 => Ok(
            json!({"text":text,"seconds":number(rest.first(),1,crate::LEGACY_EXPECT_SECONDS,crate::WAIT_CEILING)?, "useDefault":rest.is_empty()}),
        ),
        ["click", _, _, "--cdp", ..] => Err("usage"),
        ["click", _, reference, id, "--cdp"] => {
            Ok(json!({"ref":reference,"action":id,"inputMode":"cdp"}))
        }
        ["click" | "hover" | "enter", _, reference, id] => Ok(json!({"ref":reference,"action":id})),
        ["upload", _, reference, id, "--expect", text, _, ..]
            if !text.trim().is_empty()
                && text.encode_utf16().count() <= 128
                && !text.chars().any(char::is_control) =>
        {
            Ok(json!({"ref":reference,"action":id,"expected":{"uploaded":text}}))
        }
        ["upload", _, _, _, "--expect", ..] => Err("usage"),
        ["upload", _, reference, id, _, ..] => Ok(json!({"ref":reference,"action":id})),
        ["fill" | "select", _, reference, id] | ["fill", _, reference, id, "enter" | "comma"] => {
            let bytes = bounded_input(io::stdin().lock(), io::stdin().is_terminal(), wire::LIMIT)?;
            let text = String::from_utf8(bytes).map_err(|_| "usage")?;
            let value = text
                .strip_suffix("\r\n")
                .or_else(|| text.strip_suffix('\n'))
                .unwrap_or(&text);
            let mut args = json!({"ref":reference,"action":id,"value":value});
            if let Some(commit) = parts.get(4) {
                args["commit"] = json!(commit);
            }
            Ok(args)
        }
        ["scroll", _, view, id, dir @ ("up" | "down")] => {
            Ok(json!({"view":view,"action":id,"direction":dir}))
        }
        ["open", _, view, id, url] => Ok(json!({"view":view,"action":id,"url":url})),
        _ => Err("usage"),
    }
}

fn exchange(dir: &Path, p: &str, value: &Value, seconds: u64) -> Result<Value> {
    exchange_with_timeout(dir, p, value, Duration::from_secs(seconds + 6))
}

fn connect_error(err: io::Error) -> &'static str {
    match err.kind() {
        io::ErrorKind::PermissionDenied => "access_denied",
        io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused => "offline",
        _ => "socket",
    }
}

fn exchange_with_timeout(dir: &Path, p: &str, value: &Value, timeout: Duration) -> Result<Value> {
    if timeout.is_zero() {
        return Err("timeout");
    }
    let mut stream = UnixStream::connect(files::socket(dir, p)?).map_err(connect_error)?;
    host::verify_peer(&stream)?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|_| "socket")?;
    stream
        .set_write_timeout(Some(timeout.min(Duration::from_secs(3))))
        .map_err(|_| "socket")?;
    wire::send(&mut stream, value)?;
    let mut reply = wire::receive(&mut stream, wire::LIMIT).map_err(|code| {
        if code == "disconnected" {
            code
        } else {
            "unknown"
        }
    })?;
    if !reply["ok"].is_boolean() {
        return Err("unknown");
    }
    // Only the CLI can supply the card binding and the input instructions.
    if let Some(object) = reply.as_object_mut() {
        object.remove("progressCard");
        object.remove("inputHint");
    }
    Ok(reply)
}

// An older worker can accept a fill and return only some chips. Compare the
// evidence once, without retrying or populating missing values from stdin.
fn check_tag_receipt(op: &str, args: &Value, reply: &mut Value) {
    if reply["ok"] != true {
        return;
    }
    let mut candidates = Vec::new();
    let mut explicit = false;
    match op {
        "fill" => {
            candidates.push(&args["value"]);
            explicit = args["commit"].is_string();
        }
        "batch" => {
            let Some(steps) = args["steps"].as_array() else {
                return;
            };
            // Only the last tag editor is reported. Later automatic fills can
            // also be tag editors, so compare each candidate independently.
            for step in steps.iter().rev().filter(|step| step[0] == "fill") {
                candidates.push(&step[2]);
                if step[3].is_string() {
                    explicit = true;
                    break;
                }
            }
        }
        _ => return,
    }
    let fields = ["unconfirmed", "committed", "uncommitted"];
    if !explicit && fields.iter().all(|key| reply.get(*key).is_none()) {
        return;
    }
    let reported: HashSet<_> = reply["committed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut requested = HashSet::new();
    let mut complete = false;
    for value in candidates.iter().filter_map(|v| v.as_str()) {
        let tags = value
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<HashSet<_>>();
        complete |= !tags.is_empty() && tags == reported;
        requested.extend(tags);
    }
    for key in fields {
        let Some(field) = reply.get_mut(key) else {
            continue;
        };
        let Some(entries) = field.as_array_mut() else {
            *field = json!([]);
            complete = false;
            continue;
        };
        let count = entries.len();
        entries.retain(|item| item.as_str().is_some_and(|s| requested.remove(s)));
        complete &= entries.len() == count && (key == "committed" || count == 0);
    }
    if !complete {
        reply["ok"] = json!(false);
        reply["code"] = json!("unconfirmed");
    }
}

pub fn card_status(dir: &Path, profile: &str, task: &str, deadline: Instant) -> Value {
    let mut info =
        request(dir, profile, &["status", task, "--card"], Some(deadline)).unwrap_or_else(error);
    if let Some(obj) = info.as_object_mut() {
        obj.retain(|key, _| {
            matches!(
                key.as_str(),
                "ok" | "code" | "task" | "round" | "state" | "reason" | "card"
            )
        });
    }
    info
}

fn request(dir: &Path, p: &str, parts: &[&str], deadline: Option<Instant>) -> Result<Value> {
    let key = files::read_private(&dir.join(format!("{p}.key"))).map_err(|code| match code {
        "missing" => "unpaired",
        _ => code,
    })?;
    if !wire::is_hex(&key, 64) {
        return Err("state_file");
    }
    if parts == ["doctor"] {
        let mut ping = exchange(dir, p, &json!({"op":"ping","v":PROTOCOL,"auth":key}), 3)?;
        if ping["ok"] == true {
            let pong = exchange(
                dir,
                p,
                &json!({"op":"status","v":PROTOCOL,"auth":key,"args":{}}),
                15,
            )?;
            if pong["ok"] != true {
                return Ok(pong);
            }
            ping["profile"] = json!(p);
            ping["cliVersion"] = json!(VERSION);
            ping["state"] = pong["state"].clone();
            ping["extensionVersion"] = pong["extensionVersion"].clone();
            if let Some(scope @ ("http" | "https" | "both")) = pong["automaticScope"].as_str() {
                ping["automaticScope"] = json!(scope);
            }
            for name in ["taskCount", "maxTasks", "maxClients", "taskMinutes"] {
                if let Some(value) = pong[name].as_u64() {
                    ping[name] = json!(value);
                }
            }
            for name in ["automatic", "prepared", "notifications"] {
                if let Some(value) = pong[name].as_bool() {
                    ping[name] = json!(value);
                }
            }
        }
        return Ok(ping);
    }
    let args = arguments(parts)?;
    let op = match parts[0] {
        "snapshot" => "batch",
        // Older workers ignore additional click arguments. Never let a request
        // for trusted input silently turn into a page-script click.
        "click" if args["inputMode"] == "cdp" => "cdpClick",
        "card-take" => "cardTake",
        "card-watch" => "cardWatch",
        "find" | "refs" => "read",
        "links" | "media" | "pin" | "field" | "attachments" => "receipt",
        other => other,
    };
    let mut msg = json!({"op":op,"args":args,"auth":key,"v":PROTOCOL});
    if parts == ["status"] {
        return exchange(dir, p, &msg, 15);
    }
    let task = if op == "start" {
        wire::random_hex(6)?
    } else {
        parts[1].to_string()
    };
    if !wire::is_hex(&task, 12) {
        return Err("task");
    }
    let path = dir.join(format!("{p}.{task}.task"));
    let started = std::time::SystemTime::now();
    let grant = if op == "start" {
        let token = wire::random_hex(32)?;
        files::save_new(&path, token.as_bytes(), 0o600)?;
        token
    } else {
        match files::read_private(&path) {
            Ok(grant) => grant,
            Err("access_denied") => return Err("access_denied"),
            Err("missing") if op == "finish" => {
                // A normal finish deletes the task credential. Only accept
                // an exact positive receipt from this paired profile. Never
                // dispatch a second removal or infer success from absence.
                let mut prior = exchange(
                    dir,
                    p,
                    &json!({
                        "op":"status","args":{"finished":task},"auth":key,"v":PROTOCOL
                    }),
                    crate::REQUEST_SECONDS,
                )?;
                crate::evidence::check("finish", &task, &json!({}), &mut prior, 0)?;
                return if prior["ok"] == true
                    && prior["alreadyFinished"] == true
                    && prior["task"] == task
                    && prior["kept"] == false
                {
                    let mut receipt = json!({"ok":true,"kept":false,"alreadyFinished":true});
                    if let Some(pending) = prior.get("unresolved") {
                        receipt["unresolved"] = pending.clone();
                    }
                    Ok(receipt)
                } else {
                    Err("task")
                };
            }
            _ => return Err("task"),
        }
    };
    if !wire::is_hex(&grant, 64) {
        return Err("task");
    }
    msg["task"] = json!(task);
    msg["grant"] = json!(grant);
    if op == "expect"
        && let Some(other) = args["from"].as_str()
    {
        let source =
            files::read_private(&dir.join(format!("{p}.{other}.task"))).map_err(|_| "task")?;
        if !wire::is_hex(&source, 64) {
            return Err("task");
        }
        // Distinct operation: an older extension must not silently downgrade
        // this to an ordinary check that can refresh the original page.
        msg["op"] = json!("expectFrom");
        msg["args"]["sourceGrant"] = json!(source);
    }
    // Older extensions ignore the capability. Older CLIs still receive
    // dispatch-only responses, which they can verify using explicit expect.
    if matches!(
        op,
        "click" | "cdpClick" | "hover" | "open" | "upload" | "batch" | "expect"
    ) {
        msg["autoVerify"] = json!(true);
    }
    let send = |msg: &Value| match deadline {
        Some(end) => {
            exchange_with_timeout(dir, p, msg, end.saturating_duration_since(Instant::now()))
        }
        None => exchange(dir, p, msg, crate::request_seconds(op, &msg["args"])),
    };
    let mut file_count = 0;
    let mut reply =
        if op == "receipt" && args["detail"] == "attachments" && args["compare"] == true {
            // A read-only worker stream. No page reference or upload operation.
            msg["args"]["compare"] = json!(wire::random_hex(12)?);
            crate::upload::stream(&parts[3..], &mut msg, send)
        } else if op == "upload" {
            let files = if args["expected"].is_object() {
                &parts[6..]
            } else {
                &parts[4..]
            };
            file_count = files.len();
            crate::upload::stream(files, &mut msg, send)
        } else {
            send(&msg)
        }
        .or_else(|code| match code {
            // The frame may already have reached the worker. Keep the original
            // grant and identify the request without guessing whether it ran.
            "disconnected" | "unknown" | "timeout" => Ok(error(code)),
            _ => {
                if op == "start" {
                    let _ = fs::remove_file(&path);
                }
                Err(code)
            }
        })?;
    check_tag_receipt(op, &args, &mut reply);
    crate::evidence::check(op, &task, &args, &mut reply, file_count)?;
    if matches!(parts[0], "find" | "refs") && reply["ok"] == true {
        return focused_reply(&args, &reply);
    }
    if reply["ok"] == true {
        let required = match parts[0] {
            "links" => Some(("urls", "no_public_link")),
            "media" => Some(("media", "media_unavailable")),
            _ => None,
        };
        if let Some((field, code)) = required
            && reply[field].as_array().is_none_or(Vec::is_empty)
        {
            reply["ok"] = json!(false);
            reply["code"] = json!(code);
        }
    }
    // Pin the actual profile even if it was selected implicitly. The chat
    // client can bind the card without searching other profiles or tasks.
    if op == "start"
        && reply["ok"] == true
        && reply["task"] == task
        && matches!(
            reply["state"].as_str(),
            Some("approval" | "running" | "paused")
        )
    {
        if args["interact"] == true && reply["cdpClick"] == true {
            reply["inputHint"] = json!(
                "CDP auto or --cdp per click. Batch supports hover, click and expect. Never replay uncertain actions."
            );
        }
        reply["progressCard"] = crate::cards::register(dir, p, &task).unwrap_or_else(|| {
            json!({
                "name": "tabnip_card_show",
                "arguments": { "task": task, "profile": p }
            })
        });
    }
    if op == "start"
        && reply["ok"] == true
        && let Some(list) = reply["activeTaskIds"].as_array()
        && list
            .iter()
            .all(|v| v.as_str().is_some_and(|id| wire::is_hex(id, 12)))
        && list.iter().any(|v| v == &task)
    {
        // The response is authenticated, includes this new task and came
        // from a worker that supports reporting the full session.
        files::prune_tasks(dir, p, list, started);
    }
    // A return offered to a live waiter belongs to that waiter. If it dies, the
    // extension remains paused until a subsequent wait acknowledges the ticket.
    if matches!(op, "handoff" | "wait") && reply["ok"] == true && reply["ticket"].is_string() {
        msg["op"] = json!("ack");
        msg["args"] = json!({"ticket":reply["ticket"]});
        reply = exchange(dir, p, &msg, 15)?;
    }
    if op == "start"
        && reply["ok"] != true
        && matches!(reply["outcome"].as_str(), Some("unknown" | "timeout"))
    {
        // Only status/stop on our original profile and ID can settle this.
        // This response must never create a card or prune another grant.
        reply["task"] = json!(task);
        reply["profile"] = json!(p);
        return Ok(reply);
    }
    let retire = (op == "start" && reply["ok"] != true)
        || (matches!(op, "finish" | "stop") && reply["ok"] == true)
        || reply["code"] == "ended";
    if retire && fs::remove_file(path).is_ok() && op != "start" {
        let _ = crate::cards::remove(dir, p, Some(&task));
    }
    Ok(reply)
}

// Older protocol-v1 workers ignore focus. Project their visible
// page locally as well. Never print a full page or retry the read for a ref:
// a new read would invalidate every previously returned control.
fn focused_reply(args: &Value, reply: &Value) -> Result<Value> {
    let page = &reply["page"];
    let filter = args["filter"].as_str().unwrap_or_default().to_lowercase();
    let matches = |s: &str| s.to_lowercase().contains(&filter);
    let mut out = json!({"ok":true});
    if reply["outcome"] == "ready" {
        out["outcome"] = json!("ready");
    }
    if let Some(state) = reply["state"].as_str() {
        out["state"] = json!(state);
    }
    for key in ["submission", "upload"] {
        if reply[key] == "unknown" {
            out[key] = json!("unknown")
        }
    }
    let mut more = page["truncated"] == true;
    if args["focus"] == "find" {
        let text = page["text"].as_str().ok_or("unknown")?;
        let lines: Vec<_> = text.lines().filter(|line| matches(line)).collect();
        out["text"] = json!(lines.join("\n"));
    } else {
        let controls = page["controls"].as_array().ok_or("unknown")?;
        let mut refs = Vec::new();
        for c in controls {
            let role = c["role"].as_str().ok_or("unknown")?;
            let label = c["label"].as_str().ok_or("unknown")?;
            let pin_field = c["pinField"]
                .as_str()
                .filter(|s| matches!(*s, "aiDisclosure" | "syntheticPerformer"));
            if role != filter
                && !matches(label)
                && !pin_field.is_some_and(|name| name.eq_ignore_ascii_case(&filter))
            {
                continue;
            }
            let mut item = json!({"role":role,"label":label});
            if reply["state"] == "running"
                && let Some(reference) = c["ref"].as_str().filter(|s| !s.is_empty())
            {
                item["ref"] = json!(reference);
            }
            if c["inDialog"] == true {
                item["inDialog"] = json!(true);
            }
            if let Some(name) = pin_field {
                item["pinField"] = json!(name);
            }
            if let Some(checked) = c["checked"].as_bool() {
                item["checked"] = json!(checked);
            }
            refs.push(item);
        }
        out["controls"] = json!(refs);
        if let Some(next) = page["next"].as_u64() {
            out["next"] = json!(next);
            more = true;
        }
    }
    if more {
        out["more"] = json!(true);
    }
    Ok(out)
}

fn public_reply(mut reply: Value) -> Value {
    if let Some(object) = reply.as_object_mut() {
        for field in [
            "auth",
            "grant",
            "proof",
            "ticket",
            "id",
            "activeTaskIds",
            "terminalFrame",
            "cdpClick",
        ] {
            object.remove(field);
        }
        if let Some(page) = object.get_mut("page").and_then(Value::as_object_mut) {
            page.remove("aspect");
            if let Some(controls) = page.get_mut("controls").and_then(Value::as_array_mut) {
                for control in controls.iter_mut().filter_map(Value::as_object_mut) {
                    control.remove("box");
                    control.remove("submitter");
                }
            }
        }
    }
    reply
}

// Compact only after checking the original, complete evidence. No change to
// the wire protocol, action ledger, failure details, or default JSON output.
fn shorten(command: &str, reply: &mut Value) {
    if reply["ok"] != true
        || !reply["upload"].is_null()
        || !reply["submission"].is_null()
        || !matches!(
            command,
            "read"
                | "find"
                | "refs"
                | "field"
                | "terminal"
                | "snapshot"
                | "batch"
                | "fill"
                | "select"
                | "expect"
                | "scroll"
                | "links"
                | "media"
                | "attachments"
                | "pin"
                | "upload"
        )
        || !matches!(
            reply["outcome"].as_str(),
            Some("ready" | "committed" | "saved" | "selected" | "attached" | "uploaded")
        )
    {
        return;
    }
    if let Some(o) = reply.as_object_mut() {
        for key in [
            "extensionVersion",
            "task",
            "round",
            "expiresAt",
            "maxActions",
            "message",
        ] {
            o.remove(key);
        }
        if o.get("code") == o.get("outcome") {
            o.remove("code");
        }
    }
    fn tuples(list: &mut Value, keys: &[&str]) {
        let Some(rows) = list.as_array_mut() else {
            return;
        };
        for row in rows {
            let Some(o) = row.as_object_mut() else {
                continue;
            };
            let mut values = keys
                .iter()
                .map(|k| o.remove(*k).unwrap_or(Value::Null))
                .collect::<Vec<_>>();
            if !o.is_empty() {
                values.push(Value::Object(std::mem::take(o)));
            }
            *row = Value::Array(values);
        }
    }
    if let Some(steps) = reply.get_mut("steps") {
        tuples(steps, &["op", "phase"]);
    }
    let list = if command == "read" {
        reply.get_mut("page")
    } else if command == "refs" {
        Some(reply)
    } else {
        None
    };
    if let Some(controls) = list.and_then(|p| p.get_mut("controls")) {
        tuples(controls, &["role", "label", "ref"]);
    }
}

fn execute(parts: &[&str]) -> Result<Value> {
    match parts {
        ["installation"] => return files::installation(),
        ["install", id] => return files::install(id, false),
        ["install", id, "--link"] => return files::install(id, true),
        ["switch-extension", old, new] => return files::switch_extension(old, new),
        ["switch-extension", ..] => return Err("usage"),
        ["uninstall"] => return files::uninstall(),
        ["forget", p] => return files::forget(&files::root()?, p),
        ["card-list", group, ms, rest @ ..] => {
            let anchor = match rest {
                [] => None,
                [profile, task] => Some((*profile, *task)),
                _ => return Err("usage"),
            };
            let budget = ms
                .parse::<u64>()
                .ok()
                .filter(|&n| n > 0 && n <= crate::REQUEST_SECONDS * 1000)
                .ok_or("usage")?;
            return crate::cards::list(
                &files::root()?,
                group,
                anchor,
                Duration::from_millis(budget),
            );
        }
        _ => {}
    }
    let dir = files::root()?;
    let (profile, cmd) = if let ["--profile", p, rest @ ..] = parts {
        if !wire::is_hex(p, 12) {
            return Err("profile");
        }
        (p.to_string(), rest)
    } else {
        let profiles = files::profiles(&dir)?;
        if parts == ["profiles"] {
            return Ok(json!({"ok":true,"profiles":profiles}));
        }
        if profiles.len() > 1 {
            return Err("multiple");
        }
        (profiles.into_iter().next().ok_or("offline")?, parts)
    };
    if cmd.is_empty() {
        return Err("usage");
    }
    // One CLI call to discover and inspect the sole terminal. A replacement,
    // multiple matches, a partial list or a handoff cannot inherit that ref.
    if let ["terminal", task] = cmd {
        let found = request(&dir, &profile, &["refs", task, "terminal"], None)?;
        if found["ok"] != true {
            return Ok(found);
        }
        if found["more"] == true {
            return Err("ambiguous");
        }
        let controls = found["controls"].as_array().ok_or("terminal_unavailable")?;
        let mut terminals = controls.iter().filter(|c| c["role"] == "terminal");
        let reference = terminals
            .next()
            .and_then(|c| c["ref"].as_str())
            .ok_or("terminal_unavailable")?;
        if terminals.next().is_some() {
            return Err("ambiguous");
        }
        let mut result = request(&dir, &profile, &["terminal", task, reference], None)?;
        if result["ok"] == true && result["state"] == "running" {
            result["ref"] = json!(reference)
        }
        return Ok(result);
    }
    request(&dir, &profile, cmd, None)
}

pub fn run(args: &[String]) -> ExitCode {
    let parts = args.iter().map(|s| s.as_str()).collect::<Vec<_>>();
    let brief = parts.first() == Some(&"--brief");
    let parts = &parts[usize::from(brief)..];
    if matches!(parts, [] | ["-h" | "--help" | "help"]) {
        help();
        return ExitCode::SUCCESS;
    }
    if parts == ["--version"] {
        println!("Tabnip {VERSION}");
        return ExitCode::SUCCESS;
    }
    let mut reply = public_reply(execute(parts).unwrap_or_else(error));
    let command = match parts {
        ["--profile", _, cmd @ ..] if !cmd.is_empty() => cmd,
        _ => parts,
    };
    let hint = reply.as_object_mut().and_then(|o| o.remove("hostLanguage"));
    if let Some(code) = reply["code"].as_str() {
        let locale = crate::configured_language(hint.as_ref().and_then(Value::as_str))
            .unwrap_or_else(language);
        let steps = reply["steps"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let last = steps.last().unwrap_or(&reply);
        let click = match steps {
            [.., step, check] if check["op"] == "expect" && step["op"] == "click" => step,
            [.., step] if step["op"] == "click" => step,
            _ => &reply,
        };
        let issue = reply["issues"]
            .as_array()
            .and_then(|v| v.last())
            .and_then(Value::as_str);
        let hint_code = match (code, command[0]) {
            ("busy", _) if issue == Some("shared_session") => "shared_session",
            ("timeout" | "stale" | "unknown", "expect" | "upload")
                if matches!(
                    issue,
                    Some(
                        "resource_missing"
                            | "resource_conflict"
                            | "resource_pending"
                            | "resource_rejected"
                            | "resource_row_missing"
                            | "source_changed"
                            | "source_readonly_required"
                    )
                ) =>
            {
                issue.unwrap()
            }
            ("timeout" | "unknown" | "dispatched", "click" | "expect" | "batch")
                if reply["submission"] == "unknown"
                    && matches!(
                        issue,
                        Some("public_row_missing" | "publication_receipt_missing")
                    ) =>
            {
                issue.unwrap()
            }
            ("media_unavailable", "attachments") | ("timeout", "pin" | "expect" | "batch")
                if matches!(
                    issue,
                    Some(
                        "editor_busy"
                            | "attachment_busy"
                            | "transfer_active"
                            | "progress_unbound"
                            | "preview_loading"
                    )
                ) =>
            {
                issue.unwrap()
            }
            ("media_unavailable", "attachments") => match reply["attachment"]["status"].as_str() {
                Some("busy") => "comparison_busy",
                Some("ambiguous") => "comparison_ambiguous",
                Some("unavailable") if reply["attachment"]["kind"] == "background" => {
                    "comparison_background"
                }
                _ => "comparison_unavailable",
            },
            ("unconfirmed", "attachments") if reply["attachment"]["asset"] == "same_id" => {
                "same_asset_id"
            }
            ("unconfirmed", "attachments") => "pixels_different",
            ("timeout", "expect" | "batch")
                if matches!(
                    issue,
                    Some(
                        "identity_loading"
                            | "identity_mismatch"
                            | "identity_conflict"
                            | "identity_scope_changed"
                    )
                ) =>
            {
                issue.unwrap()
            }
            ("unconfirmed", _) if issue == Some("value_unstable") => "value_unstable",
            ("blocked", _) if matches!(issue, Some("target_busy" | "target_moving")) => {
                issue.unwrap()
            }
            ("unknown", "finish")
                if reply["kept"] == true
                    && (reply["upload"] == "unknown" || reply["submission"] == "unknown") =>
            {
                "finish_pending"
            }
            ("blocked" | "hidden_page", _)
                if matches!(
                    issue,
                    Some("preview_in_use" | "handoff_in_use" | "foreground_busy")
                ) =>
            {
                issue.unwrap()
            }
            ("dispatched", "enter" | "fill") => "terminal_dispatch",
            ("busy", "install" | "switch-extension" | "uninstall" | "forget") => "maintenance_busy",
            ("busy", "start") => "start_busy",
            ("unknown", "upload")
                if reply["upload"] == "unknown"
                    && reply["issues"].as_array().is_some_and(|issues| {
                        issues.iter().any(|v| {
                            matches!(
                                v.as_str(),
                                Some(
                                    "upload_picker_cleared"
                                        | "upload_picker_removed"
                                        | "upload_context_changed"
                                )
                            )
                        })
                    }) =>
            {
                "upload_picker_changed"
            }
            ("unknown", _) if last["inputMode"] == "cdp" => {
                if last["pointerPhase"] == "move"
                    && (command[0] == "click" || last["op"] == "click")
                {
                    "cdp_move"
                } else {
                    "cdp_unknown"
                }
            }
            ("manual", _) if reply["state"] == "paused" && reply["reason"] == "scope" => {
                "scope_paused"
            }
            ("blocked", _)
                if click["inputMode"] == "cdp"
                    || matches!(command, ["click", _, _, _, "--cdp"]) =>
            {
                "blocked_cdp"
            }
            ("blocked", "click") => "blocked_click",
            ("blocked", "batch")
                if steps
                    .last()
                    .is_some_and(|s| s["op"] == "click" && s["inputMode"] == "dom") =>
            {
                "blocked_click"
            }
            ("timeout", "batch" | "expect")
                if click["inputMode"] == "dom"
                    && reply["state"] == "running"
                    && reply["submission"].is_null()
                    && reply["upload"].is_null()
                    && (reply["unmatched"].is_string()
                        || reply["unmatched"]["control"].is_string()) =>
            {
                "dom_timeout"
            }
            ("timeout", _) if !reply["unmatched"].is_null() => "expect_timeout",
            _ => code,
        };
        reply["message"] = json!(message(hint_code, locale));
    }
    if brief {
        shorten(command[0], &mut reply)
    }
    println!("{reply}");
    if reply["ok"] == true {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brief_success_keeps_target_fields_and_step_details() {
        let mut view = json!({"ok":true,"state":"running","task":"one","round":7,"outcome":"ready",
        "page":{"view":"V","next":20,"truncated":true,"controls":[
            {"role":"checkbox","label":"Show","ref":"r","checked":false,"inDialog":true},
            {"role":"button","label":"Next","ref":"go"}
        ]}});
        shorten("read", &mut view);
        assert_eq!(
            view,
            json!({"ok":true,"state":"running","outcome":"ready",
            "page":{"view":"V","next":20,"truncated":true,"controls":[
                ["checkbox","Show","r",{"checked":false,"inDialog":true}],
                ["button","Next","go"]
            ]}})
        );
        let mut batch = json!({"ok":true,"outcome":"committed","code":"committed","done":1,
            "steps":[{"op":"fill","phase":"committed","committed":["tag"]}]});
        shorten("batch", &mut batch);
        assert_eq!(
            batch,
            json!({"ok":true,"outcome":"committed","done":1,
            "steps":[["fill","committed",{"committed":["tag"]}]]})
        );
    }

    #[test]
    fn brief_changes_neither_permissions_nor_uncertain_outcomes() {
        for (command, mut reply) in [
            (
                "start",
                json!({"ok":true,"task":"t","outcome":"ready","progressCard":{"index":1}}),
            ),
            (
                "batch",
                json!({"ok":false,"code":"timeout","task":"t","done":1,"steps":[{"op":"expect","phase":"timeout"}]}),
            ),
            (
                "enter",
                json!({"ok":true,"outcome":"unknown","code":"dispatched","task":"t"}),
            ),
            (
                "refs",
                json!({"ok":true,"outcome":"ready","controls":[],"upload":"unknown","task":"t"}),
            ),
            (
                "read",
                json!({"ok":true,"outcome":"ready","page":{},"submission":"unknown","task":"t"}),
            ),
            (
                "fill",
                json!({"ok":false,"outcome":"unknown","pointerPhase":"press","task":"t"}),
            ),
        ] {
            let original = reply.clone();
            shorten(command, &mut reply);
            assert_eq!(reply, original);
        }
        let focused=focused_reply(&json!({"focus":"refs"}),&json!({"ok":true,"outcome":"ready","state":"running","upload":"unknown","submission":"unknown","page":{"controls":[]}})).unwrap();
        assert_eq!(focused["upload"], "unknown");
        assert_eq!(focused["submission"], "unknown");
    }

    #[test]
    fn connection_errors_distinguish_access_from_a_missing_listener() {
        for (errno, code) in [
            (libc::EPERM, "access_denied"),
            (libc::EACCES, "access_denied"),
            (libc::ENOENT, "offline"),
            (libc::ECONNREFUSED, "offline"),
            (libc::EMFILE, "socket"),
        ] {
            assert_eq!(connect_error(io::Error::from_raw_os_error(errno)), code);
        }
        for locale in ["en", "zh"] {
            assert!(message("access_denied", locale).contains("tabnip doctor"));
        }
    }

    #[test]
    fn card_buttons_only_accept_their_own_bounded_credentials() {
        for key in ["handoff", "preview"] {
            let permit = json!({"round":3,(key):"a".repeat(32)});
            assert_eq!(card_button(&permit.to_string(), key), Ok(permit.clone()));
            for (field, value) in [
                (key, json!("x".repeat(32))),
                (key, json!("f".repeat(31))),
                ("round", json!(0)),
                ("round", json!(-1)),
                ("round", json!(1u64 << 53)),
                ("round", json!("2")),
                ("url", json!("https://other.test")),
                ("action", json!("give")),
            ] {
                let mut invalid = permit.clone();
                invalid[field] = value;
                assert_eq!(card_button(&invalid.to_string(), key), Err("request"));
            }
        }
        assert_eq!(
            arguments(&["status", "x", "--card"]),
            Ok(json!({"card":true}))
        );
        assert!(arguments(&["handoff", "x", "other", "--card"]).is_err());
        assert!(arguments(&["wait", "x", "--card"]).is_err());
    }
    #[test]
    fn receipt_recovery_flags_are_scoped_to_their_own_operations() {
        let id = "abc012345678";
        let other = "fed123456789";
        assert_eq!(
            arguments(&["finish", id, "--close-unconfirmed"]).unwrap(),
            json!({"closeUnconfirmed":true})
        );
        assert_eq!(
            arguments(&["attachments", id, "--match", "photo.png"]).unwrap(),
            json!({"detail":"attachments","compare":true})
        );
        assert_eq!(
            arguments(&["expect", id, "--resume", "--from", other, "3"]).unwrap(),
            json!({"resume":true,"from":other,"seconds":3,"useDefault":false})
        );
        for invalid in [
            &["stop", id, "--close-unconfirmed"][..],
            &["finish", id, "--close-unconfirmed", "again"],
            &["attachments", id, "--match", ""],
            &["upload", id, "--match", "photo.png"],
            &["expect", id, "--resume", "--from", id],
            &["expect", id, "--resume", "--from", "../missing"],
            &["expect", id, "--resume", "--from", other, "3", "4"],
        ] {
            assert!(arguments(invalid).is_err(), "{invalid:?}");
        }
    }

    #[test]
    fn pin_timing_is_opt_in_and_scoped_to_pin() {
        assert_eq!(arguments(&["pin", "id"]).unwrap(), json!({"detail":"pin"}));
        assert_eq!(
            arguments(&["pin", "id", "--timing"]).unwrap(),
            json!({"detail":"pin","timing":true})
        );
        for cmd in ["media", "read", "links"] {
            assert_eq!(arguments(&[cmd, "id", "--timing"]), Err("usage"));
        }
        assert_eq!(
            arguments(&["pin", "id", "--timing", "--timing"]),
            Err("usage")
        );
    }

    #[test]
    fn tag_receipts_require_each_distinct_requested_value() {
        let args = json!({"commit":"comma","value":" mirror soles, snackturn,mirror soles,,"});
        let mut valid = json!({"ok":true,"committed":["snackturn","mirror soles"],"uncommitted":[],"unconfirmed":[]});
        check_tag_receipt("fill", &args, &mut valid);
        assert_eq!(valid["ok"], true);
        for mut incomplete in [
            json!({"ok":true,"committed":["mirror soles","mirror soles"]}),
            json!({"ok":true,"committed":["mirror soles","unrelated"]}),
            json!({"ok":true,"committed":["mirror soles",false]}),
            json!({"ok":true,"committed":["mirror soles","snackturn"],"unconfirmed":["snackturn"]}),
        ] {
            check_tag_receipt("fill", &args, &mut incomplete);
            assert_eq!(incomplete["ok"], false);
            assert_eq!(incomplete["code"], "unconfirmed");
            assert_eq!(incomplete["committed"], json!(["mirror soles"]));
        }
        for batch in [
            json!({"steps":[["fill","Title","Some, title"],["fill","Tags","a,b,","comma"],["read"]]}),
            json!({"steps":[["fill","Tags","a,b,"],["fill","Title","Some, title"],["read"]]}),
        ] {
            let mut partial = json!({"ok":true,"committed":["a"],"done":3});
            check_tag_receipt("batch", &batch, &mut partial);
            assert_eq!(
                partial,
                json!({"ok":false,"code":"unconfirmed","committed":["a"],"done":3})
            );
            let mut complete = json!({"ok":true,"committed":["a","b"]});
            check_tag_receipt("batch", &batch, &mut complete);
            assert_eq!(complete["ok"], true);
        }
    }

    #[test]
    fn terminal_accepts_enter_and_pipes_accept_multiline() {
        let paste = &b"test\nnext\n"[..];
        assert_eq!(bounded_input(paste, true, 8).unwrap(), b"test\n");
        assert_eq!(bounded_input(paste, false, 20).unwrap(), paste);
        assert_eq!(bounded_input(paste, false, 8), Err("usage"));
    }
    fn start_args(flags: &[&str]) -> Result<Value> {
        arguments(&[&["start", "url", "task"][..], flags].concat())
    }
    #[test]
    fn start_agent_is_optional_and_independent_of_interact() {
        for flags in [&[][..], &["--interact"]] {
            assert_eq!(
                start_args(flags).unwrap(),
                json!({"url":"url","summary":"task","interact":!flags.is_empty()})
            );
        }
        let name = "助手 2-beta.1_中文";
        for flags in [
            &["--agent", name][..],
            &["--agent", name, "--interact"],
            &["--interact", "--agent", name],
        ] {
            let args = start_args(flags).unwrap();
            assert_eq!(args["interact"], flags.contains(&"--interact"));
            assert_eq!(args["agent"], name);
        }
    }
    #[test]
    fn start_group_name_is_independent_of_agent_and_flag_order() {
        let label = "调研 2-beta.1_中文";
        assert_eq!(
            start_args(&["--name", label]).unwrap(),
            json!({"url":"url","summary":"task","interact":false,"name":label})
        );
        for flags in [
            &["--name", label, "--agent", "Codex"][..],
            &["--agent", "Codex", "--name", label],
            &["--name", label, "--agent", "Codex", "--interact"],
            &["--name", label, "--interact", "--agent", "Codex"],
            &["--agent", "Codex", "--name", label, "--interact"],
            &["--agent", "Codex", "--interact", "--name", label],
            &["--interact", "--name", label, "--agent", "Codex"],
            &["--interact", "--agent", "Codex", "--name", label],
        ] {
            let args = start_args(flags).unwrap();
            assert_eq!(args["interact"], flags.contains(&"--interact"));
            assert_eq!(args["agent"], "Codex");
            assert_eq!(args["name"], label);
            assert_eq!(args["summary"], "task");
        }
    }
    #[test]
    fn start_rejects_invalid_labels_and_duplicate_options() {
        for flag in ["--agent", "--name"] {
            let start = |name: &str| start_args(&[flag, name]);
            assert!(start("A").is_ok());
            assert!(start(&"𠮷".repeat(16)).is_ok());
            assert_eq!(start(&"𠮷".repeat(17)), Err("request"));
            for name in [
                "",
                " x",
                "x ",
                "x@y",
                "https://a",
                "x\n",
                "🟦",
                "--interact",
            ] {
                assert_eq!(start(name), Err("request"));
            }
        }
        for flags in [
            &["--agent"][..],
            &["--name"],
            &["--agent", "A", "--agent", "B"],
            &["--name", "A", "--interact", "--name", "B"],
            &["--interact", "--interact"],
        ] {
            assert_eq!(start_args(flags), Err("usage"));
        }
    }
    #[test]
    fn activity_accepts_only_agent_hints() {
        for kind in ["find", "think", "idle"] {
            assert_eq!(
                arguments(&["activity", "x", kind]),
                Ok(json!({"kind":kind}))
            );
        }
        for kind in [
            "done",
            "click",
            "hover",
            "human",
            "verify",
            "login",
            "arbitrary",
        ] {
            assert_eq!(arguments(&["activity", "x", kind]), Err("usage"));
        }
        assert_eq!(arguments(&["activity", "x", "think", "text"]), Err("usage"));
    }
    #[test]
    fn argument_limits() {
        assert_eq!(
            arguments(&["click", "x", "ref", "menu", "--cdp"]),
            Ok(json!({"ref":"ref","action":"menu","inputMode":"cdp"}))
        );
        assert_eq!(
            arguments(&["hover", "x", "ref", "menu"]),
            Ok(json!({"ref":"ref","action":"menu"}))
        );
        for invalid in [
            &["eval", "42", "foo"][..],
            &["click", "x", "ref"],
            &["click", "x", "ref", "--cdp"],
            &["click", "x", "ref", "id", "--cdp", "--cdp"],
            &["click", "x", "ref", "id", "--cdp", "10", "20"],
            &["hover", "x", "ref", "id", "--cdp"],
            &["hover", "x", "ref"],
            &["hover", "x", "ref", "id", "10", "20"],
            &["handoff", "x", "arbitrary"],
            &["start", "url", "task", "--debug"],
            &["read", "x", "-1"],
            &["start", "url"],
        ] {
            assert!(arguments(invalid).is_err());
        }
        for (mut parts, legacy) in [
            (vec!["wait", "x"], 600),
            (vec!["handoff", "x", "login"], 600),
            (vec!["expect", "x", "done"], 8),
        ] {
            let defaults = arguments(&parts).unwrap();
            assert_eq!(defaults["useDefault"], true);
            assert_eq!(defaults["seconds"], legacy);
            let margin = if parts[0] == "expect" { 5 } else { 0 };
            assert_eq!(crate::request_seconds(parts[0], &defaults), 1000 + margin);
            for value in ["0", "1", "1000", "1001"] {
                parts.push(value);
                let result = arguments(&parts);
                parts.pop();
                if matches!(value, "0" | "1001") {
                    assert_eq!(result, Err("usage"));
                    continue;
                }
                let seconds = value.parse::<u64>().unwrap();
                let explicit = result.unwrap();
                assert_eq!(explicit["useDefault"], false);
                assert_eq!(explicit["seconds"], seconds);
                assert_eq!(
                    crate::request_seconds(parts[0], &explicit),
                    seconds + margin
                );
            }
        }
        assert_eq!(
            arguments(&["start", "url", "summary"]).unwrap()["interact"],
            false
        );
    }
}
