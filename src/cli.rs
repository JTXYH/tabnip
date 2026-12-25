use crate::{PROTOCOL, Result, VERSION, error, files, host, language, wire};
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, BufRead, IsTerminal, Read},
    os::unix::net::UnixStream,
    path::Path,
    process::ExitCode,
    time::Duration,
};

fn help() {
    let zh = language() == "zh";
    println!("DriveMyTab {VERSION}   •   macOS / Chrome");
    println!(
        "{}",
        if zh {
            "用法   drivemytab [--profile ID] 命令"
        } else {
            "Usage   drivemytab [--profile ID] COMMAND"
        }
    );
    for (usage, en, cn) in [
        (
            "install EXTENSION_ID",
            "Register the local host",
            "登记本机通信程序",
        ),
        (
            "profiles | doctor",
            "List online profiles or test the bridge",
            "列出在线配置或检查连接",
        ),
        (
            "pair",
            "Read the one-time code from stdin",
            "从标准输入读取一次性配对码",
        ),
        (
            "start URL SUMMARY [--interact]",
            "Start a task within granted access, read-only by default",
            "在已授权范围内启动任务，默认只读",
        ),
        ("status [TASK]", "Check task state", "查看任务状态"),
        (
            "snapshot TASK [MODE] [FILTER]",
            "Compact text, controls or both",
            "精简快照，模式为 text、controls 或 both",
        ),
        (
            "batch TASK ID",
            "Read 1–16 JSON steps from stdin",
            "从标准输入一次接收 1–16 条 JSON 步骤",
        ),
        (
            "wait TASK [SECONDS]",
            "Wait for approval or return (1–600 s)",
            "等待授权或交还（1–600 秒）",
        ),
        (
            "read TASK [OFFSET]",
            "Get redacted text and fresh controls",
            "读取脱敏内容和新的控件编号",
        ),
        (
            "open TASK VIEW ID URL",
            "Navigate within the approved origin",
            "访问已授权的同源地址",
        ),
        (
            "click TASK REF ID",
            "Dispatch one click, then use expect",
            "点击一次，再用 expect 核对",
        ),
        (
            "fill TASK REF ID",
            "Read non-sensitive text from stdin",
            "从标准输入填写非敏感文字",
        ),
        (
            "select TASK REF ID",
            "Read an option label from stdin",
            "从标准输入读取选项名称",
        ),
        (
            "scroll TASK VIEW ID up|down",
            "Move one viewport",
            "滚动一屏",
        ),
        (
            "expect TASK TEXT [SECONDS]",
            "Verify new text (1–30 s)",
            "核对新出现的文字（1–30 秒）",
        ),
        (
            "handoff TASK REASON [SECONDS]",
            "login / confirm / blocked / other",
            "login / confirm / blocked / other",
        ),
        (
            "finish TASK | stop TASK",
            "Close the verified task page or leave it open",
            "完成并清理或停止并保留页面",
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
        "batch" => (
            "Check the JSON steps. Click and open need an immediate expect.",
            "请检查 JSON 步骤，click 和 open 后必须紧接 expect。",
        ),
        "ambiguous" => (
            "More than one matching control. Inspect the page.",
            "匹配到多个控件，请先查看页面。",
        ),
        "not_found" => (
            "No matching control in the current view.",
            "当前视图没有匹配的控件。",
        ),
        "duplicate" => (
            "Action ID already used. Verify the result before continuing.",
            "动作编号已用过，请先核对结果。",
        ),
        "loading" => (
            "Page still loading. Retry a read only.",
            "网页加载中，请稍后只重试读取。",
        ),
        "offline" => (
            "Open Chrome and connect the extension.",
            "请打开 Chrome 并连接扩展。",
        ),
        "multiple" => (
            "Choose one profile with --profile.",
            "请用 --profile 指定配置。",
        ),
        "unpaired" => ("Pair from the extension first.", "请先在扩展中配对。"),
        "pair_code" => ("Check the eight digits.", "请核对八位配对码。"),
        "pair_expired" => (
            "Request a new code in the extension.",
            "请在扩展中重新获取配对码。",
        ),
        "paired" => ("Paired. You can request a task.", "已配对，可以申请任务。"),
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
        "busy" => (
            "Check active tasks or disconnect before maintenance.",
            "请检查当前任务，安装或卸载前请在扩展中断开连接。",
        ),
        "timeout" => (
            "Timed out. Check status before continuing.",
            "等待超时，请先查看状态。",
        ),
        "disconnected" | "unknown" => (
            "Connection lost or result unknown. Do not repeat the action.",
            "连接中断或结果未知，请勿重复操作。",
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
            "Host registration missing or conflicting. No replacement made.",
            "登记缺失或冲突，未覆盖已有登记。",
        ),
        "task" => ("Check the task and profile.", "请核对任务和用户配置。"),
        "approval" => (
            "Approve this task in the extension.",
            "请在扩展中批准本次任务。",
        ),
        "manual" => (
            "Use the extension to take over, then click Return to Agent.",
            "请在扩展中接管，操作后点「交还给 Agent」。",
        ),
        "verify" | "dispatched" => (
            "Not confirmed. Verify a new result with expect.",
            "尚未确认，请用 expect 核对新结果。",
        ),
        "stale" => (
            "Read the page again to refresh controls.",
            "请重新读取页面以更新控件。",
        ),
        "scope" => ("Outside the approved scope.", "超出已授权的操作范围。"),
        "site_blocked" => (
            "This site is blocked in DriveMyTab settings.",
            "此网站已在 DriveMyTab 设置中禁止访问。",
        ),
        "stopped" => ("Task stopped. Page kept.", "任务已停止，页面已保留。"),
        "version" => (
            "Update the CLI and extension together.",
            "请同时更新 CLI 和扩展。",
        ),
        "url" => (
            "Use an HTTPS URL without credentials, query or fragment.",
            "请使用不含凭据、查询串或片段的 HTTPS 地址。",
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
            let body = bounded_input(io::stdin().lock(), io::stdin().is_terminal(), 8192)
                .map_err(|_| "batch")?;
            let steps: Value = serde_json::from_slice(&body).map_err(|_| "batch")?;
            if !steps
                .as_array()
                .is_some_and(|values| (1..=16).contains(&values.len()))
            {
                return Err("batch");
            }
            Ok(json!({"batch":id,"steps":steps}))
        }
        ["snapshot", _, rest @ ..] if rest.len() <= 2 => {
            let mut step = vec!["read"];
            step.extend_from_slice(rest);
            Ok(json!({"batch":"snapshot","steps":[step]}))
        }
        ["status"] | ["status" | "stop" | "finish", _] => Ok(json!({})),
        ["start", url, summary] | ["start", url, summary, "--interact"] => {
            // Match the extension's UTF-16 limits before persisting a task file.
            if url.encode_utf16().count() > 2048 || url.chars().any(char::is_control) {
                return Err("url");
            }
            if summary.trim().is_empty()
                || summary.encode_utf16().count() > 96
                || summary.chars().any(char::is_control)
            {
                return Err("request");
            }
            Ok(json!({"url":url,"summary":summary,"interact":parts.len()==4}))
        }
        ["read", _, rest @ ..] if rest.len() <= 1 => {
            Ok(json!({"offset":number(rest.first(),0,0,500)?}))
        }
        ["wait", _, rest @ ..] if rest.len() <= 1 => {
            Ok(json!({"seconds":number(rest.first(),1,600,600)?}))
        }
        [
            "handoff",
            _,
            reason @ ("login" | "confirm" | "blocked" | "other"),
            rest @ ..,
        ] if rest.len() <= 1 => {
            Ok(json!({"reason":reason,"seconds":number(rest.first(),1,600,600)?}))
        }
        ["expect", _, text, rest @ ..] if rest.len() <= 1 => {
            Ok(json!({"text":text,"seconds":number(rest.first(),1,8,30)?}))
        }
        ["click", _, reference, id] => Ok(json!({"ref":reference,"action":id})),
        ["fill" | "select", _, reference, id] => {
            Ok(json!({"ref":reference,"action":id,"value":stdin_text(1024)?}))
        }
        ["scroll", _, view, id, dir @ ("up" | "down")] => {
            Ok(json!({"view":view,"action":id,"direction":dir}))
        }
        ["open", _, view, id, url] => Ok(json!({"view":view,"action":id,"url":url})),
        _ => Err("usage"),
    }
}

fn exchange(dir: &Path, p: &str, value: &Value, seconds: u64) -> Result<Value> {
    let mut stream = UnixStream::connect(files::socket(dir, p)?).map_err(|_| "offline")?;
    host::verify_peer(&stream)?;
    stream
        .set_read_timeout(Some(Duration::from_secs(seconds + 6)))
        .map_err(|_| "socket")?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|_| "socket")?;
    wire::send(&mut stream, value)?;
    let reply = wire::receive(&mut stream, wire::LIMIT)?;
    if !reply["ok"].is_boolean() {
        return Err("unknown");
    }
    Ok(reply)
}

fn pairing_code() -> Result<String> {
    #[cfg(target_os = "macos")]
    if io::stdin().is_terminal() {
        use std::ffi::{CStr, c_char, c_int};
        unsafe extern "C" {
            fn readpassphrase(
                prompt: *const c_char,
                buf: *mut c_char,
                size: usize,
                flags: c_int,
            ) -> *mut c_char;
        }
        // Require a controlling terminal so echo suppression can never fall back
        // to a visible input prompt. macOS restores echo on signals.
        const RPP_REQUIRE_TTY: c_int = 0x02;
        let prompt = if language() == "zh" {
            c"插件中的八位配对码 > "
        } else {
            c"8-digit code from extension > "
        };
        let mut buf = [0u8; 17];
        // SAFETY: the prompt is NUL terminated. The buffer is writable and
        // lives for the whole call, and its exact capacity includes the NUL.
        if unsafe {
            readpassphrase(
                prompt.as_ptr(),
                buf.as_mut_ptr().cast(),
                buf.len(),
                RPP_REQUIRE_TTY,
            )
        }
        .is_null()
        {
            return Err("pair_code");
        }
        return CStr::from_bytes_until_nul(&buf)
            .ok()
            .and_then(|s| s.to_str().ok())
            .map(str::to_owned)
            .ok_or("pair_code");
    }
    stdin_text(16)
}

fn request(dir: &Path, p: &str, parts: &[&str]) -> Result<Value> {
    if parts == ["pair"] {
        let code = pairing_code()?;
        if code.len() != 8 || !code.bytes().all(|c| c.is_ascii_digit()) {
            return Err("pair_code");
        }
        return exchange(dir, p, &json!({"op":"pair","v":PROTOCOL,"code":code}), 4);
    }
    let key = files::read_private(&dir.join(format!("{p}.key"))).map_err(|_| "unpaired")?;
    if !wire::is_hex(&key, 64) {
        return Err("unpaired");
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
            for name in ["automatic", "prepared", "notifications"] {
                if let Some(value) = pong[name].as_bool() {
                    ping[name] = json!(value);
                }
            }
        }
        return Ok(ping);
    }
    let args = arguments(parts)?;
    let op = if parts[0] == "snapshot" {
        "batch"
    } else {
        parts[0]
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
    let grant = if op == "start" {
        files::prune_tasks(dir, p)?;
        let token = wire::random_hex(32)?;
        files::save_new(&path, token.as_bytes(), 0o600)?;
        token
    } else {
        files::read_private(&path).map_err(|_| "task")?
    };
    if !wire::is_hex(&grant, 64) {
        return Err("task");
    }
    msg["task"] = json!(task);
    msg["grant"] = json!(grant);
    let timeout = if op == "batch" {
        40
    } else {
        args["seconds"].as_u64().unwrap_or(15).max(15)
    };
    let mut reply = exchange(dir, p, &msg, timeout).inspect_err(|code| {
        // A connection failure before send is conclusive. If a reply is lost
        // after dispatch, retain the grant so the user can still stop the task.
        if op == "start" && matches!(*code, "offline" | "peer") {
            let _ = fs::remove_file(&path);
        }
    })?;
    // Only the matching waiter can acknowledge a return. If it dies, the
    // extension remains paused until a subsequent wait acknowledges the ticket.
    if matches!(op, "handoff" | "wait") && reply["ok"] == true && reply["ticket"].is_string() {
        msg["op"] = json!("ack");
        msg["args"] = json!({"ticket":reply["ticket"]});
        reply = exchange(dir, p, &msg, 15)?;
    }
    if (op == "start" && reply["ok"] != true && reply["code"] != "timeout")
        || (matches!(op, "finish" | "stop") && reply["ok"] == true)
        || reply["code"] == "ended"
    {
        let _ = fs::remove_file(path);
    }
    Ok(reply)
}

fn public_reply(mut reply: Value) -> Value {
    if let Some(object) = reply.as_object_mut() {
        for field in ["auth", "grant", "proof", "ticket", "id"] {
            object.remove(field);
        }
        if let Some(page) = object.get_mut("page").and_then(Value::as_object_mut) {
            page.remove("aspect");
            if let Some(controls) = page.get_mut("controls").and_then(Value::as_array_mut) {
                for control in controls.iter_mut().filter_map(Value::as_object_mut) {
                    control.remove("box");
                }
            }
        }
    }
    reply
}

fn execute(parts: &[&str]) -> Result<Value> {
    match parts {
        ["install", id] => return files::install(id),
        ["uninstall"] => return files::uninstall(),
        ["forget", p] => return files::forget(&files::root()?, p),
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
    request(&dir, &profile, cmd)
}

pub fn run(args: &[String]) -> ExitCode {
    let parts = args.iter().map(|s| s.as_str()).collect::<Vec<_>>();
    if matches!(parts.as_slice(), [] | ["-h" | "--help" | "help"]) {
        help();
        return ExitCode::SUCCESS;
    }
    if parts == ["--version"] {
        println!("DriveMyTab {VERSION}");
        return ExitCode::SUCCESS;
    }
    let mut reply = public_reply(execute(&parts).unwrap_or_else(error));
    let hint = reply.as_object_mut().and_then(|o| o.remove("hostLanguage"));
    if let Some(code) = reply["code"].as_str() {
        let locale = crate::configured_language(hint.as_ref().and_then(Value::as_str))
            .unwrap_or_else(language);
        reply["message"] = json!(message(code, locale));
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
    fn terminal_accepts_enter_and_pipes_accept_multiline() {
        let paste = &b"test\nnext\n"[..];
        assert_eq!(bounded_input(paste, true, 8).unwrap(), b"test\n");
        assert_eq!(bounded_input(paste, false, 20).unwrap(), paste);
        assert_eq!(bounded_input(paste, false, 8), Err("usage"));
    }
    #[test]
    fn argument_limits() {
        for invalid in [
            &["eval", "42", "foo"][..],
            &["wait", "x", "0"],
            &["expect", "x", "needle", "31"],
            &["click", "x", "ref"],
            &["handoff", "x", "arbitrary"],
            &["start", "url", "task", "--debug"],
            &["read", "x", "-1"],
            &["start", "url"],
        ] {
            assert!(arguments(invalid).is_err());
        }
        assert_eq!(arguments(&["wait", "x"]).unwrap()["seconds"], 600);
        assert_eq!(
            arguments(&["start", "url", "summary"]).unwrap()["interact"],
            false
        );
    }
}
