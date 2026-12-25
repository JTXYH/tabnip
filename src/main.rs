//! DriveMyTab has two entry points. Chrome supplies its extension origin as argv[1].
//! No browser launch, HTTP listener, or runtime shell interpreter is needed.
mod cli;
mod files;
mod host;
mod wire;

use serde_json::{Value, json};
use std::{env, process::ExitCode, sync::OnceLock};

type Result<T> = std::result::Result<T, &'static str>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const PROTOCOL: u64 = 1;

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
    [env::var("DRIVEMYTAB_LANG").ok().as_deref(), hint]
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
                eprintln!("DriveMyTab: {code}");
                ExitCode::FAILURE
            }
        };
    }
    cli::run(&args)
}

#[cfg(test)]
mod tests {
    use super::preferred_language;
    #[test]
    fn first_apple_language_even_when_unquoted() {
        assert_eq!(preferred_language("(\n en, \"zh-Hans-CN\"\n)"), Some("en"));
        assert_eq!(preferred_language("(\"zh-Hant-TW\",en)"), Some("zh"));
        assert_eq!(preferred_language("(zh)"), Some("zh"));
        assert_eq!(preferred_language("(ja)"), Some("en"));
        assert_eq!(preferred_language("()"), None);
    }
}
