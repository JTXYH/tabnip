//! Tabnip has two entry points. Chrome supplies its extension origin as argv[1].
//! No browser launch, HTTP listener, or runtime shell interpreter is needed.
mod cards;
mod cli;
mod evidence;
mod files;
mod host;
mod terminal;
mod upload;
mod wire;

use serde_json::{Value, json};
use std::{env, process::ExitCode, sync::OnceLock};

type Result<T> = std::result::Result<T, &'static str>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const PROTOCOL: u64 = 1;
// Transport ceilings protect the local socket. User defaults live in Chrome.
const REQUEST_SECONDS: u64 = 15;
const WAIT_CEILING: u64 = 1_000;
// Compatibility with deployed workers that predate the settings preference.
const LEGACY_WAIT_SECONDS: u64 = 600;
const LEGACY_EXPECT_SECONDS: u64 = 8;

// The host and CLI add their own transport margins to the same budget.
fn request_seconds(op: &str, args: &Value) -> u64 {
    let bounded = |v: &Value| v.as_u64().unwrap_or(WAIT_CEILING).clamp(1, WAIT_CEILING);
    match op {
        "wait" | "handoff" | "expect" | "expectFrom" => {
            // When useDefault is true, only Chrome knows the saved duration.
            let seconds = if args["useDefault"] == true {
                WAIT_CEILING
            } else {
                bounded(&args["seconds"])
            };
            // An expectation may start a final page check at its deadline.
            if matches!(op, "expect" | "expectFrom") {
                seconds + 5
            } else {
                seconds
            }
        }
        "upload" if args["expected"].is_object() && args["chunk"]["last"] == true => {
            WAIT_CEILING + REQUEST_SECONDS
        }
        "batch" => {
            // Include all explicit expectations in this frame.
            let waits: u64 = args["steps"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|step| step[0] == "expect")
                .map(|step| bounded(&step[2]))
                .sum();
            // Allow the worker's 8s execution margin plus 8s for the last
            // page operation. Keep the original budget for short batches.
            (waits + 16).max(40)
        }
        _ => REQUEST_SECONDS,
    }
}

#[cfg(any(target_os = "macos", test))]
fn preferred_language(list: &str) -> Option<&'static str> {
    let tag = list
        .trim()
        .strip_prefix('(')?
        .split([',', ')'])
        .next()?
        .trim()
        .trim_matches('"');
    if tag.is_empty() {
        return None;
    }
    Some(
        if tag.split(['-', '_']).next()?.eq_ignore_ascii_case("zh") {
            "zh"
        } else {
            "en"
        },
    )
}

fn configured_language(hint: Option<&str>) -> Option<&'static str> {
    [env::var("TABNIP_LANG").ok().as_deref(), hint]
        .into_iter()
        .find_map(|tag| match tag {
            Some("en") => Some("en"),
            Some("zh") => Some("zh"),
            _ => None,
        })
}

fn language() -> &'static str {
    static VALUE: OnceLock<&str> = OnceLock::new();
    VALUE.get_or_init(|| {
        if let Some(locale) = configured_language(None) {
            return locale;
        }
        #[cfg(target_os = "macos")]
        if let Ok(output) = std::process::Command::new("/usr/bin/defaults")
            .args(["read", "-g", "AppleLanguages"])
            .output()
            && output.status.success()
        {
            let list = String::from_utf8_lossy(&output.stdout);
            if let Some(locale) = preferred_language(&list) {
                return locale;
            }
        }
        if env::var("LANG").is_ok_and(|s| s.starts_with("zh")) {
            "zh"
        } else {
            "en"
        }
    })
}

fn error(code: &str) -> Value {
    json!({"ok":false,"code":code})
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os()
        .skip(1)
        .map(|s| s.to_string_lossy().into_owned())
        .collect();
    // Nothing except length-prefixed frames is allowed on Chrome's stdout.
    if let Some(origin) = args
        .first()
        .filter(|s| s.starts_with("chrome-extension://"))
    {
        return match host::run(origin) {
            Ok(()) | Err("disconnected") => ExitCode::SUCCESS,
            Err(code) => {
                eprintln!("Tabnip: {code}");
                ExitCode::FAILURE
            }
        };
    }
    cli::run(&args)
}

#[cfg(test)]
mod tests {
    use super::{preferred_language, request_seconds};
    use serde_json::json;

    #[test]
    fn transport_covers_each_expected_result() {
        let batch = |steps| request_seconds("batch", &json!({ "steps": steps }));
        assert_eq!(batch(json!([["read"]])), 40);
        assert_eq!(batch(json!([["click", "A"], ["expect", "B", 5]])), 40);
        let mixed = json!([
            ["click", "A"],
            ["expect", "B"],
            ["click", "C"],
            ["expect", "D", 1000]
        ]);
        assert_eq!(batch(mixed), 2016);
        let malformed = vec![json!(["expect", "B", u64::MAX]); 16];
        assert_eq!(batch(json!(malformed)), 16016);
    }

    #[test]
    fn only_the_final_verified_upload_frame_extends_the_transport() {
        let upload = |last| {
            request_seconds(
                "upload",
                &json!({
                    "chunk":{"last":last},"expected":{"uploaded":"Ready"}
                }),
            )
        };
        assert_eq!(upload(false), super::REQUEST_SECONDS);
        assert_eq!(upload(true), super::WAIT_CEILING + super::REQUEST_SECONDS);
    }

    #[test]
    fn first_apple_language_even_when_unquoted() {
        assert_eq!(preferred_language("(\n en, \"zh-Hans-CN\"\n)"), Some("en"));
        assert_eq!(preferred_language("(\"zh-Hant-TW\",en)"), Some("zh"));
        assert_eq!(preferred_language("(zh)"), Some("zh"));
        assert_eq!(preferred_language("(ja)"), Some("en"));
        assert_eq!(preferred_language("()"), None);
    }
}
