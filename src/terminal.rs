//! Only an explicit terminal read can cross this boundary. Never forward
//! pixels to a socket, retain a frame, or infer a command's exit status.
use crate::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

const UNAVAILABLE: &str = "terminal_unavailable";
const MAX_BYTES: usize = 48 * 1024;

#[cfg(target_os = "macos")]
fn recognize(bits: &[u8], w: usize, h: usize) -> Result<String> {
    unsafe extern "C" {
        fn tabnip_terminal_text(
            bits: *const u8,
            w: usize,
            h: usize,
            out: *mut u8,
            capacity: usize,
        ) -> usize;
    }
    // Bound CPU and peak memory when many tasks ask for canvas text at once.
    static VISION: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = VISION.try_lock().map_err(|_| "busy")?;
    let mut output = vec![0u8; MAX_BYTES];
    if bits.len() != (w * h).div_ceil(8) {
        return Err(UNAVAILABLE);
    }
    // SAFETY: the dimensions and buffer length were validated, both slices
    // live through this synchronous function which checks output capacity.
    let n = unsafe { tabnip_terminal_text(bits.as_ptr(), w, h, output.as_mut_ptr(), output.len()) };
    if n == 0 || n > output.len() {
        return Err(UNAVAILABLE);
    }
    output.truncate(n);
    String::from_utf8(output).map_err(|_| UNAVAILABLE)
}

#[cfg(not(target_os = "macos"))]
fn recognize(_: &[u8], _: usize, _: usize) -> Result<String> {
    Err(UNAVAILABLE)
}

fn canvas(frame: &Value) -> Result<String> {
    let side = |name: &str| {
        frame[name]
            .as_u64()
            .filter(|n| (1..=2048).contains(n))
            .map(|n| n as usize)
            .ok_or(UNAVAILABLE)
    };
    let (width, height) = (side("width")?, side("height")?);
    let area = width * height;
    if area > 1_310_720 {
        return Err(UNAVAILABLE);
    }
    let raw = frame["bits"].as_str().ok_or(UNAVAILABLE)?;
    let n = area.div_ceil(8);
    if raw.len() != n.div_ceil(3) * 4 {
        return Err(UNAVAILABLE);
    }
    let bits = STANDARD.decode(raw).map_err(|_| UNAVAILABLE)?;
    if bits.len() != n || bits.iter().all(|b| *b == 0) || bits.iter().all(|b| *b == 255) {
        return Err(UNAVAILABLE);
    }
    recognize(&bits, width, height)
}

fn mask(text: &str) -> String {
    // Avoid leaking wrapped keys and credential-bearing lines through OCR.
    // This is best effort. An explicitly requested terminal can contain other
    // private data. Do not include it in ordinary snapshots or progress.
    let mut block = false;
    let mut lines = Vec::new();
    for line in text.lines() {
        let safe:String=line.chars().filter(|c|!c.is_control()&&!matches!(c,'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')).collect();
        let normalized = safe.to_lowercase();
        let key = normalized.contains("private key");
        if key && normalized.contains("begin") {
            block = true
        }
        let sensitive = block
            || [
                "password",
                "passphrase",
                "passwd",
                "passcode",
                "secret",
                "token",
                "authorization",
                "bearer ",
                "basic ",
                "cookie",
                "api key",
                "apikey",
                "api-key",
                "api_key",
                "private key",
                "access_key",
                "access key",
                "密码",
                "口令",
                "令牌",
                "验证码",
                "密钥",
                "密碼",
                "憑證",
                "金鑰",
                "[redacted]",
            ]
            .iter()
            .any(|s| normalized.contains(s));
        if block && key && normalized.contains("end") {
            block = false
        }
        if sensitive {
            if lines.last().is_none_or(|s| s != "[redacted]") {
                lines.push("[redacted]".to_string())
            }
            continue;
        }
        let safe = safe
            .split_inclusive(char::is_whitespace)
            .map(|word| {
                let v = word.trim_end();
                if v.contains("://")
                    || v.contains('@')
                    || v.split(|c: char| !c.is_ascii_alphanumeric() && !"+/_-".contains(c))
                        .any(|s| {
                            s.len() >= 24 || (s.len() >= 6 && s.bytes().all(|b| b.is_ascii_digit()))
                        })
                {
                    format!("[redacted]{}", &word[v.len()..])
                } else {
                    word.to_string()
                }
            })
            .collect::<String>();
        lines.push(safe.trim_end().to_owned())
    }
    lines.join("\n").trim_end().to_string()
}

pub fn valid(terminal: &Value) -> bool {
    terminal.as_object().is_some_and(|o| o.len() == 3)
        && matches!(
            terminal["source"].as_str(),
            Some("rows" | "accessibility" | "ocr")
        )
        && terminal["truncated"].is_boolean()
        && terminal["text"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= MAX_BYTES)
}

pub fn project(mut reply: Value) -> Result<Value> {
    let obj = reply.as_object_mut().ok_or(UNAVAILABLE)?;
    let frame = obj.remove("terminalFrame").unwrap_or_default();
    obj.retain(|k, _| {
        matches!(
            k.as_str(),
            "ok" | "code" | "state" | "task" | "outcome" | "submission" | "upload" | "reason"
        )
    });
    if reply["ok"] != true {
        return Ok(reply);
    }
    if reply["outcome"] != "ready" || !matches!(reply["state"].as_str(), Some("running" | "verify"))
    {
        return Err(UNAVAILABLE);
    }
    let truncated = frame["truncated"].as_bool().ok_or(UNAVAILABLE)?;
    let (source, text) = match frame["source"].as_str() {
        Some(s @ ("rows" | "accessibility")) if frame.as_object().is_some_and(|v| v.len() == 3) => {
            (
                s,
                frame["text"]
                    .as_str()
                    .filter(|s| s.len() <= MAX_BYTES)
                    .ok_or(UNAVAILABLE)?
                    .to_string(),
            )
        }
        Some("canvas") if frame.as_object().is_some_and(|v| v.len() == 5) => {
            ("ocr", canvas(&frame)?)
        }
        _ => return Err(UNAVAILABLE),
    };
    reply["terminal"] = json!({"source":source,"text":mask(&text),"truncated":truncated});
    if !valid(&reply["terminal"]) {
        return Err(UNAVAILABLE);
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn message(frame: Value) -> Value {
        json!({"ok":true,"state":"running","outcome":"ready","terminalFrame":frame,"debug":"private"})
    }
    #[test]
    fn terminal_is_explicit_and_only_sanitized_text_leaves_host() {
        let r=project(message(json!({"source":"rows","text":"BEGIN PRIVATE KEY\nvery private\nEND PRIVATE KEY\n密码=hidden\nDone 42\nemail@example.test\n","truncated":false}))).unwrap();
        assert_eq!(r["terminal"]["text"], "[redacted]\nDone 42\n[redacted]");
        assert!(r.get("debug").is_none() && r.get("terminalFrame").is_none());
        assert!(valid(&r["terminal"]));
        let mut failed = message(json!({"bits":"private"}));
        failed["ok"] = json!(false);
        assert!(!project(failed).unwrap().to_string().contains("private"));
    }
    #[test]
    fn malformed_or_blank_terminal_never_counts_as_output() {
        for frame in [
            json!({"source":"canvas","bits":"AA==","width":8,"height":1,"truncated":false}),
            json!({"source":"canvas","bits":"abcd","width":2048,"height":2048,"truncated":false}),
            json!({"source":"canvas","bits":"abcd","width":640,"height":320,"truncated":false}),
            json!({"source":"rows","text":"  \n  ","truncated":false}),
            json!({"source":"ocr","text":"guess","truncated":false}),
        ] {
            assert_eq!(project(message(frame)).unwrap_err(), UNAVAILABLE)
        }
    }
}
