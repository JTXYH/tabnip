//! Validate evidence at the CLI boundary, including replies from older workers.
//! Nothing in a request can supply a missing value or trigger a second attempt.
use crate::Result;
use serde_json::{Value, json};
use std::collections::HashSet;

fn valid_attachment(value: &Value, compare: bool, ok: bool) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    if obj.keys().any(|k| {
        !matches!(
            k.as_str(),
            "kind" | "status" | "width" | "height" | "duration" | "pixels" | "asset"
        )
    }) {
        return false;
    }
    let kind = value["kind"].as_str();
    let preview = value["status"] == "preview";
    let picture = matches!(kind, Some("image" | "canvas" | "background"));
    let busy_sample = compare
        && !ok
        && value["status"] == "busy"
        && matches!(kind, Some("image" | "background"))
        && matches!(value["pixels"].as_str(), Some("match" | "different"));
    let dimensions = busy_sample || (preview && (picture || kind == Some("video")));
    let timed = preview && matches!(kind, Some("audio" | "video"));
    if obj.contains_key("asset")
        && !(compare
            && !ok
            && preview
            && picture
            && value["pixels"] == "different"
            && value["asset"] == "same_id")
    {
        return false;
    }
    if (compare && ok && !(preview && picture && value["pixels"] == "match"))
        || (!compare && obj.contains_key("pixels"))
        || (compare
            && !ok
            && !busy_sample
            && value["pixels"] != "unavailable"
            && !(preview && picture && value["pixels"] == "different"))
    {
        return false;
    }
    let shape = match value["status"].as_str() {
        Some("preview") => picture || timed,
        Some("empty" | "ambiguous") => !obj.contains_key("kind"),
        Some("busy" | "unavailable") => {
            !obj.contains_key("kind")
                || matches!(
                    kind,
                    Some(
                        "image" | "canvas" | "video" | "audio" | "control" | "background" | "file"
                    )
                )
        }
        _ => false,
    };
    shape
        && ["width", "height"].iter().all(|&key| {
            if dimensions {
                value[key]
                    .as_u64()
                    .is_some_and(|n| n > 0 && n <= u32::MAX as u64)
            } else {
                !obj.contains_key(key)
            }
        })
        && if timed {
            value["duration"]
                .as_f64()
                .is_some_and(|v| v.is_finite() && v > 0.0)
        } else {
            !obj.contains_key("duration")
        }
}

fn valid_meter(v: &Value) -> bool {
    v.as_object().is_some_and(|m| {
        m.iter().all(|(key, val)| match key.as_str() {
            "type" | "location" | "history" | "label" | "value" => true,
            "range" => matches!(
                val.as_str(),
                Some("percent" | "numeric" | "invalid" | "absent")
            ),
            "position" => matches!(
                val.as_str(),
                Some("minimum" | "partial" | "maximum" | "unspecified")
            ),
            "boundary" => matches!(
                val.as_str(),
                Some("declared_attachment" | "group" | "toolbar" | "editor")
            ),
            "nearby" => matches!(val.as_str(), Some("text" | "media" | "mixed" | "none")),
            _ => false,
        })
    }) && matches!(
        v["type"].as_str(),
        Some("busy" | "native" | "value" | "spinner")
    ) && matches!(
        v["location"].as_str(),
        Some("attachment" | "toolbar" | "editor")
    ) && matches!(v["history"].as_str(), Some("prior" | "new" | "untracked"))
        && matches!(v["label"].as_str(), Some("transfer" | "other" | "none"))
        && matches!(
            v["value"].as_str(),
            Some("complete" | "incomplete" | "unspecified")
        )
}

fn valid_indicator(v: &Value) -> bool {
    v.as_object().is_some_and(|m| m.len() == 5)
        && matches!(
            v["scope"].as_str(),
            Some("attachment" | "group" | "toolbar" | "editor")
        )
        && matches!(v["history"].as_str(), Some("prior" | "new" | "untracked"))
        && matches!(
            (
                v["owner"].as_str(),
                v["basis"].as_str(),
                v["confidence"].as_str()
            ),
            (
                Some("text"),
                Some("unit" | "field" | "remaining"),
                Some("supported" | "hint" | "conflict")
            ) | (Some("playback"), Some("clock"), Some("supported"))
                | (
                    Some("transfer"),
                    Some("transfer"),
                    Some("hint" | "conflict")
                )
                | (
                    Some("unknown"),
                    Some("none" | "range"),
                    Some("unknown" | "conflict")
                )
        )
}

// The page supplies only counts and fixed observation states. These fields
// describe a read, never a new source of attachment or upload authority.
fn valid_attachment_check(value: &Value) -> bool {
    let Some(fields) = value.as_object() else {
        return false;
    };
    matches!(
        value["scope"].as_str(),
        Some("document" | "dialog" | "selection" | "ambiguous")
    ) && fields.iter().all(|(key, v)| match key.as_str() {
        "scope" => true,
        "editors" | "pickers" | "previews" | "meters" | "quotas" | "terminal" | "blocked"
        | "independent" | "related" | "playback" | "unbound" | "receipts" | "namedControls" => {
            v.as_u64().is_some_and(|n| n <= u32::MAX as u64)
        }
        "conflict" => matches!(v.as_str(), Some("dialog" | "editor" | "picker" | "preview")),
        "selection" => matches!(
            v.as_str(),
            Some("retained" | "cleared" | "removed" | "replaced" | "changed")
        ),
        "owner" => matches!(v.as_str(), Some("same" | "changed" | "unavailable")),
        "draft" => matches!(v.as_str(), Some("same" | "new" | "changed" | "anonymous")),
        "resource" => matches!(
            v.as_str(),
            Some("observed" | "matched" | "different" | "same_id" | "conflict")
        ),
        "video" => matches!(
            v.as_str(),
            Some("processing" | "ready" | "failed" | "conflict" | "unconfirmed")
        ),
        "activity" => matches!(v.as_str(), Some("file" | "notice" | "label" | "text")),
        "meter" => valid_meter(v),
        "indicators" => v.as_array().is_some_and(|samples| {
            !samples.is_empty() && samples.len() <= 8 && samples.iter().all(valid_indicator)
        }),
        "draftControl" => matches!(
            v.as_str(),
            Some("candidate" | "continuous" | "changed" | "ambiguous")
        ),
        "otherMeters" => {
            fields.contains_key("meter")
                && v.as_array().is_some_and(|more| {
                    !more.is_empty() && more.len() <= 7 && more.iter().all(valid_meter)
                })
        }
        _ => false,
    })
}

// Closed, structural reports only. They can never substitute for the
// command-specific receipt or relax the protocol for an older client.
fn valid_report(op: &str, args: &Value, reply: &Value, value: &Value) -> bool {
    let Some(fields) = value.as_object() else {
        return false;
    };
    let truth = |key: &str| {
        matches!(
            value[key].as_str(),
            Some("confirmed" | "pending" | "unknown" | "rejected" | "conflict")
        )
    };
    let lock_fields = match fields.get("writeBlock") {
        None => 0,
        Some(reason) if reason == "upload" && reply["upload"] == "unknown" => 1,
        Some(reason) if reason == "submission" && reply["submission"] == "unknown" => 1,
        _ => return false,
    };
    let independent = value["independent"] == "confirmed";
    let separate = op == "expect" && args["resume"] == true && args["from"].is_string();
    match value["operation"].as_str() {
        Some("upload") => {
            let success = reply["ok"] == true && reply["outcome"] == "uploaded";
            let stages = [
                "localSource",
                "attachment",
                "object",
                "reportedReady",
                "processed",
                "draft",
                "independent",
                "readyToSubmit",
            ];
            (matches!(op, "upload" | "expect")
                || (op == "receipt"
                    && args["detail"] == "attachments"
                    && reply.get("attachment").is_some()))
                && fields.len() == stages.len() + 5 + lock_fields
                && stages.into_iter().all(truth)
                && matches!(
                    value["owner"].as_str(),
                    Some("same" | "workspace" | "anonymous" | "changed")
                )
                && matches!(
                    value["progress"].as_str(),
                    Some("clear" | "unbound" | "independent" | "active" | "unknown")
                )
                && matches!(
                    value["representation"].as_str(),
                    Some(
                        "unknown"
                            | "candidate"
                            | "exact_pixels"
                            | "different"
                            | "same_object"
                            | "derived"
                    )
                )
                && value["transport"] == "unknown"
                && (value["readyToSubmit"] != "confirmed" || value["processed"] == "confirmed")
                && (value["draft"] != "confirmed" || value["processed"] == "confirmed")
                && (value["processed"] != "confirmed" || (independent && success))
                && (!independent
                    || (separate
                        && success
                        && reply["selected"] == 1
                        && !matches!(
                            value["representation"].as_str(),
                            Some("different" | "same_object")
                        )
                        && !matches!(
                            value["draft"].as_str(),
                            Some("rejected" | "conflict" | "pending")
                        )
                        && !matches!(
                            value["readyToSubmit"].as_str(),
                            Some("rejected" | "conflict" | "pending")
                        )
                        && matches!(value["owner"].as_str(), Some("same" | "workspace"))
                        && matches!(value["progress"].as_str(), Some("clear" | "independent"))
                        && [
                            "localSource",
                            "attachment",
                            "object",
                            "reportedReady",
                            "processed",
                        ]
                        .into_iter()
                        .all(|s| value[s] == "confirmed")))
        }
        Some("submission") => {
            let stages = [
                "attempted",
                "object",
                "acknowledgement",
                "publicRecord",
                "independent",
            ];
            matches!(op, "expect" | "click" | "batch")
                && fields.len() == stages.len() + 1 + lock_fields
                && stages.into_iter().all(truth)
                && (value["publicRecord"] != "confirmed"
                    || (reply["ok"] == true
                        && reply["outcome"] == "submitted"
                        && confirmed_post(reply)))
                && (!independent
                    || (separate
                        && reply["publicRow"] == true
                        && stages.into_iter().all(|s| value[s] == "confirmed")))
        }
        _ => false,
    }
}

fn valid_field(field: &Value) -> bool {
    let Some(object) = field.as_object() else {
        return false;
    };
    let text = |s: &str| !s.is_empty() && s.encode_utf16().count() <= 4096;
    match field["status"].as_str() {
        Some("value") => {
            if field["value"].is_boolean() {
                return object.len() == 2 + usize::from(object.contains_key("disabled"))
                    && object.get("disabled").is_none_or(Value::is_boolean);
            }
            object.len() == 2
                && (field["value"].as_str().is_some_and(text)
                    || field["value"].as_array().is_some_and(|items| {
                        let mut seen = HashSet::new();
                        !items.is_empty()
                            && items
                                .iter()
                                .all(|v| v.as_str().is_some_and(|s| text(s) && seen.insert(s)))
                    }))
        }
        Some("empty") => object.len() == 1,
        Some("present") => {
            object.len() == 1
                || (object.len() == 2 && field["count"].as_u64().is_some_and(|n| n > 0))
        }
        Some("unavailable") => {
            object.len() == 2
                && matches!(
                    field["reason"].as_str(),
                    Some(
                        "loading"
                            | "collapsed"
                            | "not_visible"
                            | "not_exposed"
                            | "ambiguous"
                            | "redacted"
                            | "unsupported"
                    )
                )
        }
        _ => false,
    }
}

const PIN: [&str; 7] = [
    "title",
    "description",
    "altText",
    "board",
    "destination",
    "aiDisclosure",
    "syntheticPerformer",
];

fn valid_asset(asset: &Value) -> bool {
    let Some(obj) = asset.as_object() else {
        return false;
    };
    match asset["status"].as_str() {
        Some("unknown" | "failed") => obj.len() == 1,
        Some("preview" | "uploaded") => {
            let id = obj.get("id");
            obj.len() == 3 + usize::from(id.is_some())
                && (asset["status"] == "preview" || id.is_some())
                && id.is_none_or(|value| value.as_str().is_some_and(|s| crate::wire::is_hex(s, 32)))
                && ["width", "height"].iter().all(|k| {
                    asset[*k]
                        .as_u64()
                        .is_some_and(|n| n > 0 && n <= u32::MAX as u64)
                })
        }
        _ => false,
    }
}

fn valid_pin(pin: &Value) -> bool {
    let Some(object) = pin.as_object() else {
        return false;
    };
    if !matches!(pin["view"].as_str(), Some("detail" | "edit" | "create"))
        || object.keys().any(|k| {
            !matches!(k.as_str(), "view" | "renderedLater" | "asset") && !PIN.contains(&k.as_str())
        })
        || pin
            .get("asset")
            .is_some_and(|v| pin["view"] != "create" || !valid_asset(v))
    {
        return false;
    }
    if let Some(later) = pin.get("renderedLater") {
        let mut seen = HashSet::new();
        if !later.as_array().is_some_and(|list| {
            list.iter().all(|v| {
                v.as_str()
                    .is_some_and(|s| PIN.contains(&s) && seen.insert(s))
            })
        }) {
            return false;
        }
    }
    PIN.into_iter().all(|key| {
        let field = &pin[key];
        if field["status"] == "unavailable" {
            return valid_field(field);
        }
        match key {
            "aiDisclosure" | "syntheticPerformer" => {
                field["value"].is_boolean() && valid_field(field)
            }
            // Older extensions reported only presence. A current receipt
            // can also return the literal value of the visible URL input.
            "destination" => {
                field.get("count").is_none()
                    && (matches!(field["status"].as_str(), Some("present" | "empty"))
                        || (field["status"] == "value" && field["value"].is_string()))
                    && valid_field(field)
            }
            _ if field["status"] == "empty" => valid_field(field),
            _ => {
                let source = match (key, field.get("source")) {
                    (_, None) => 0,
                    ("board", Some(s)) if s == "save_picker" => 1,
                    ("description", Some(s)) if s == "page_text" => 1,
                    _ => return false,
                };
                field["status"] == "value"
                    && field.as_object().is_some_and(|obj| obj.len() == 2 + source)
                    && field["value"]
                        .as_str()
                        .is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 4096)
            }
        }
    })
}

fn mark_unknown(reply: &mut Value, loading: bool) {
    reply["ok"] = json!(false);
    let phase = if loading { "loading" } else { "unknown" };
    reply["outcome"] = json!(phase);
    if reply["code"] != "dispatched" {
        reply["code"] = json!(phase);
    }
}

// A contradictory write receipt cannot authorize a retry, disclose a link
// or retire the grant. Keep the original task and any unresolved markers.
fn uncertain_write(reply: &mut Value) {
    let post = reply["submission"] == "submitted" || reply["outcome"] == "submitted";
    if let Some(obj) = reply.as_object_mut() {
        for key in [
            "urls",
            "videoId",
            "visibility",
            "sameDraft",
            "currentUrl",
            "selected",
            "alreadyFinished",
            "publicRow",
            "unresolved",
            "evidence",
            "effect",
        ] {
            obj.remove(key);
        }
        if obj.get("kept").is_some_and(|kept| kept == false) {
            obj.remove("kept");
        }
        if post {
            obj.insert("submission".into(), json!("unknown"));
        }
    }
    mark_unknown(reply, false);
}

// Only the extension's canonical, public post shapes can cross this boundary.
// Unknown sites verify the private editor path locally and return no URL.
fn post_link(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    let Some((host, path)) = rest.split_once('/') else {
        return false;
    };
    let number = |id: &str| {
        !id.is_empty()
            && id.len() <= 20
            && !id.starts_with('0')
            && id.bytes().all(|b| b.is_ascii_digit())
    };
    match (scheme, host) {
        ("https", "pinterest.com" | "www.pinterest.com") => path
            .strip_prefix("pin/")
            .and_then(|p| p.strip_suffix('/'))
            .is_some_and(number),
        ("https", "x.com" | "www.x.com" | "twitter.com" | "www.twitter.com") => {
            path.split_once("/status/").is_some_and(|(author, id)| {
                number(id)
                    && (author == "i/web"
                        || ((1..=15).contains(&author.len())
                            && author
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b == b'_')))
            })
        }
        ("http" | "https", _) => {
            let local = |name: &str| matches!(name, "localhost" | "127.0.0.1" | "[::1]");
            (local(host)
                || host.rsplit_once(':').is_some_and(|(h, port)| {
                    local(h)
                        && port
                            .parse::<u16>()
                            .is_ok_and(|n| n > 0 && n.to_string() == port)
                }))
                && path.strip_prefix("posts/").is_some_and(number)
        }
        _ => false,
    }
}

fn confirmed_post(reply: &Value) -> bool {
    if reply["submission"] != "submitted"
        || !reply["upload"].is_null()
        || !reply["selected"].is_null()
    {
        return false;
    }
    if let Some(same) = reply.get("sameDraft") {
        return same == true
            && ["urls", "videoId", "visibility", "currentUrl"]
                .iter()
                .all(|key| reply.get(key).is_none());
    }
    if reply.get("videoId").is_some() || reply.get("visibility").is_some() {
        return reply.get("urls").is_none()
            && reply["visibility"] == "public"
            && reply["videoId"].as_str().is_some_and(|id| {
                id.len() == 11
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            });
    }
    reply["urls"]
        .as_array()
        .is_some_and(|u| u.len() == 1 && u[0].as_str().is_some_and(post_link))
}

// A UI effect proves only the bound navigation or control transition.
// A partial gesture, an unrelated read or a business receipt cannot supply it.
fn ui_effect(op: &str, value: &Value) -> bool {
    if [
        "pointerPhase",
        "upload",
        "submission",
        "selected",
        "urls",
        "visibility",
        "sameDraft",
        "videoId",
        "issues",
    ]
    .iter()
    .any(|key| value.get(key).is_some())
    {
        return false;
    }
    let effect = value["effect"].as_str();
    if op == "open" {
        return effect == Some("navigated")
            && value.get("inputMode").is_none()
            && value.get("fallback").is_none();
    }
    let cdp = value["inputMode"] == "cdp";
    matches!(op, "click" | "cdpClick" | "hover")
        && (cdp || (op == "click" && value["inputMode"] == "dom"))
        && value
            .get("fallback")
            .is_none_or(|v| v == true && cdp && op == "click")
        && match effect {
            Some("navigated") => op != "hover",
            Some(
                "expanded" | "collapsed" | "pressed" | "released" | "tab_selected" | "panel_shown"
                | "panel_hidden",
            ) => true,
            _ => false,
        }
}

fn confirmed_batch(args: &Value, reply: &Value) -> bool {
    let Some(plan) = args["steps"].as_array() else {
        return false;
    };
    if plan.len() == 1 && plan[0][0] == "read" {
        return match plan[0][1].as_str() {
            Some("controls") => reply["controls"].is_array(),
            Some("text") => reply["text"].is_string(),
            _ => reply["text"].is_string() && reply["controls"].is_array(),
        } && reply.get("outcome").is_none_or(|p| p == "ready");
    }
    if reply["done"].as_u64() != Some(plan.len() as u64) {
        return false;
    }
    // A v1 worker can already prove a control became available. It cannot
    // confirm any newly introduced business assertion without step evidence.
    if reply.get("steps").is_none() {
        return reply["code"] == "ready"
            && plan.iter().enumerate().all(|(i, s)| match s[0].as_str() {
                Some("read") => true,
                Some("click" | "open") => {
                    s[2] != "cdp" && plan.get(i + 1).is_some_and(|n| n[0] == "expect")
                }
                Some("expect") => s[1].is_string() || s[1]["control"].is_string(),
                _ => false,
            });
    }
    let Some(steps) = reply["steps"].as_array().filter(|s| s.len() == plan.len()) else {
        return false;
    };
    let mut last = "ready";
    for (i, step) in plan.iter().enumerate() {
        let received = &steps[i];
        if received["op"] != step[0]
            || (received.get("effect").is_some()
                && !matches!(step[0].as_str(), Some("click" | "hover" | "open")))
        {
            return false;
        }
        let required = match step[0].as_str() {
            Some("read" | "scroll") => "ready",
            Some("click" | "hover" | "open") => {
                let forced = step[0] == "click" && step[2] == "cdp";
                if forced && received["inputMode"] != "cdp" {
                    return false;
                }
                if let Some(next) = plan.get(i + 1).filter(|n| n[0] == "expect") {
                    if received.get("effect").is_some()
                        || received.get("pointerPhase").is_some()
                        || ((step[0] == "hover" || forced)
                            && !(next[1].is_string() || next[1]["control"].is_string()))
                    {
                        return false;
                    }
                    "dispatched"
                } else if received["phase"] == "submitted" {
                    if forced
                        || step[0] != "click"
                        || received["inputMode"] != "dom"
                        || received.get("effect").is_some()
                        || received.get("pointerPhase").is_some()
                        || !confirmed_post(reply)
                        || plan.iter().skip(i + 1).any(|s| s[0] != "read")
                    {
                        return false;
                    }
                    "submitted"
                } else {
                    let op = if forced {
                        "cdpClick"
                    } else {
                        step[0].as_str().unwrap()
                    };
                    if !ui_effect(op, received) {
                        return false;
                    }
                    "ready"
                }
            }
            Some("fill" | "select") => "committed",
            Some("expect") if step[1]["submitted"].is_string() => {
                if !confirmed_post(reply) {
                    return false;
                }
                "submitted"
            }
            Some("expect") if step[1]["saved"].is_string() => "saved",
            Some("expect") => "ready",
            _ => return false,
        };
        if received["phase"] != required {
            return false;
        }
        if step[0] != "read" {
            last = required;
        }
    }
    reply["outcome"] == last
}

pub fn check(
    op: &str,
    task: &str,
    args: &Value,
    reply: &mut Value,
    file_count: usize,
) -> Result<()> {
    if reply.get("task").is_some_and(|id| id != task)
        || (op == "start"
            && reply["ok"] == true
            && (reply["task"] != task
                || !matches!(
                    reply["state"].as_str(),
                    Some("approval" | "running" | "paused")
                )))
    {
        *reply = json!({"ok": false, "code": "unknown", "outcome": "unknown"});
        return Ok(());
    }
    // Do not forward unsolicited terminal output or a host's raw frame,
    // including through an error response from an older or mixed install.
    let allow_text = op == "terminal"
        && reply["ok"] == true
        && reply["outcome"] == "ready"
        && matches!(reply["state"].as_str(), Some("running" | "verify"))
        && crate::terminal::valid(&reply["terminal"]);
    if let Some(o) = reply.as_object_mut() {
        o.remove("terminalFrame");
        o.remove("sample");
        o.remove("publicationRows");
        for field in [
            "uploadFacts",
            "resourceRows",
            "resultScope",
            "binding",
            "acknowledgement",
            "publicRows",
            "assetKey",
        ] {
            o.remove(field);
        }
        if !allow_text {
            o.remove("terminal");
        }
    }
    if reply
        .get("evidence")
        .is_some_and(|value| !valid_report(op, args, reply, value))
    {
        *reply = json!({"ok":false,"code":"unknown","outcome":"unknown"});
        return Ok(());
    }
    if reply.get("attachmentCheck").is_some_and(|diagnostics| {
        op != "receipt"
            || args["detail"] != "attachments"
            || reply.get("attachment").is_none()
            || !valid_attachment_check(diagnostics)
    }) {
        *reply = json!({"ok":false,"code":"unknown","outcome":"unknown"});
        return Ok(());
    }
    if op == "receipt" {
        match args["detail"].as_str() {
            Some("attachments") if reply["ok"] == true || reply.get("attachment").is_some() => {
                if !valid_attachment(
                    &reply["attachment"],
                    args["compare"] == true,
                    reply["ok"] == true,
                ) || reply.get("selected").is_some()
                    || reply.get("urls").is_some()
                    || reply.get("upload").is_some_and(|s| s != "unknown")
                    || (reply["attachment"]["status"] == "busy"
                        && reply["attachment"].get("width").is_some()
                        && (reply["code"] != "media_unavailable"
                            || reply["outcome"] == "ready"
                            || reply["issues"].as_array().is_none_or(|issues| {
                                !issues.iter().any(|i| {
                                    matches!(
                                        i.as_str(),
                                        Some("progress_unbound" | "transfer_active")
                                    )
                                })
                            })))
                    || reply
                        .get("outcome")
                        .is_some_and(|s| s != "ready" && s != "unknown" && s != "failed")
                {
                    *reply = json!({"ok":false,"code":"unknown","outcome":"unknown"});
                }
            }
            Some("field") if reply["ok"] == true || reply.get("field").is_some() => {
                if !valid_field(&reply["field"]) {
                    *reply = json!({"ok":false,"code":"unknown","outcome":"unknown"});
                    return Ok(());
                }
                if reply["ok"] == true && reply["field"]["status"] == "unavailable" {
                    mark_unknown(reply, reply["field"]["reason"] == "loading");
                }
            }
            Some("pin") if reply["ok"] == true || reply.get("pin").is_some() => {
                let pin = &reply["pin"];
                if !valid_pin(pin) {
                    return Err("pin_unavailable");
                }
                let keys = if pin["view"] == "detail" {
                    &PIN[..2]
                } else {
                    &["title", "description", "altText", "destination"][..]
                };
                if reply["ok"] == true && keys.iter().any(|k| pin[k]["status"] == "unavailable") {
                    let loading = keys.iter().any(|k| pin[k]["reason"] == "loading");
                    mark_unknown(reply, loading);
                }
            }
            _ => {}
        }
    }
    let mutation = matches!(
        op,
        "click"
            | "cdpClick"
            | "hover"
            | "enter"
            | "open"
            | "fill"
            | "select"
            | "upload"
            | "expect"
            | "finish"
    ) || (op == "batch" && args["steps"][0][0] != "read");
    // Older workers may report a local preview as successful. The CLI
    // must not tell the caller that this is an upload receipt.
    if matches!(op, "expect" | "upload") && reply["outcome"] == "attached" {
        reply["upload"] = json!("unknown");
        uncertain_write(reply);
        return Ok(());
    }
    let pending = reply["upload"] == "unknown" || reply["submission"] == "unknown";
    let ok = reply["ok"] == true;
    let positive = matches!(
        reply["outcome"].as_str(),
        Some("selected" | "uploaded" | "attached" | "submitted" | "saved" | "ready" | "committed")
    );
    let publication = reply["submission"] == "submitted"
        || ["sameDraft", "urls", "videoId", "visibility"]
            .iter()
            .any(|k| reply.get(k).is_some());
    let rejected = matches!(
        reply["code"].as_str(),
        Some("upload_failed" | "submission_failed")
    );
    // No success field is authoritative on its own. In particular, an
    // inconsistent end marker must never be used to delete the task grant.
    let success_code = reply.get("code").is_none_or(|code| {
        code == "ready"
            || (op == "finish" && code == "ended" && reply["alreadyFinished"] == true)
            || (op == "stop" && code == "stopped")
    });
    if (reply.get("publicRow").is_some()
        && !(reply["publicRow"] == true
            && ok
            && reply.get("urls").is_none()
            && reply["outcome"] == "submitted"
            && confirmed_post(reply)))
        || (reply.get("unresolved").is_some()
            && !(op == "finish"
                && ok
                && matches!(reply["unresolved"].as_str(), Some("upload" | "submission"))
                && (args["closeUnconfirmed"] == true || reply["alreadyFinished"] == true)))
        || (reply["code"] == "ended"
            && (pending || reply.get("state").is_some_and(|s| s != "ended")))
        || (pending && reply["kept"] == false)
        || (ok && (mutation || op == "stop") && !success_code)
        || (mutation
            && ((pending && (ok || rejected))
                || reply.get("currentUrl").is_some()
                || (rejected && reply.get("outcome").is_some_and(|p| p != "failed"))
                || (!ok && positive)
                || (publication && (!ok || reply["outcome"] != "submitted"))
                || (reply["outcome"] == "submitted"
                    && !matches!(op, "expect" | "batch" | "click"))))
    {
        uncertain_write(reply);
        return Ok(());
    }
    if reply["ok"] != true {
        if reply.get("outcome").is_none() {
            let outcome = match reply["code"].as_str() {
                Some("unknown" | "disconnected" | "unconfirmed" | "dispatched") => "unknown",
                Some("loading" | "timeout" | "cancelled") => reply["code"].as_str().unwrap(),
                _ => return Ok(()),
            };
            reply["outcome"] = json!(outcome);
        }
        return Ok(());
    }
    let phase = reply["outcome"].as_str();
    let confirmed = match op {
        // A generic acknowledgement does not prove that Chrome removed the
        // owned tab. Keep the grant until this exact task has a close receipt.
        "finish" | "stop" => {
            reply["kept"].is_boolean()
                && phase.is_none_or(|p| p == "ready")
                && reply.get("selected").is_none()
                && (op == "stop"
                    || (reply["kept"] == false
                        && reply.get("upload").is_none()
                        && reply.get("submission").is_none()
                        && reply.get("alreadyFinished").is_none_or(Value::is_boolean)))
                && reply.get("state").is_none_or(|state| state == "ended")
        }
        "click" if phase == Some("submitted") => {
            reply["code"] == "ready"
                && reply["inputMode"] == "dom"
                && reply.get("pointerPhase").is_none()
                && reply.get("effect").is_none()
                && reply.get("issues").is_none()
                && reply["dispatched"] == json!([1])
                && confirmed_post(reply)
                && reply["steps"]
                    == json!([{"op":"click","phase":"dispatched","inputMode":"dom"},{"op":"expect","phase":"submitted"}])
        }
        "click" | "cdpClick" | "hover" | "open" => {
            phase == Some("ready")
                && reply["code"] == "ready"
                && reply["dispatched"] == json!([1])
                && ui_effect(op, reply)
        }
        "enter" => false,
        "terminal" => crate::terminal::valid(&reply["terminal"]) && phase == Some("ready"),
        "fill" if reply["committed"].is_array() && phase.is_none() => true, // checked tag receipt
        "fill" | "select" => phase == Some("committed"),
        "scroll" => {
            phase == Some("ready")
                && matches!(reply["scroll"].as_str(), Some("page" | "region" | "frame"))
        }
        "upload" => {
            reply["upload"].is_null()
                && reply["submission"].is_null()
                && reply["sameDraft"].is_null()
                && reply["videoId"].is_null()
                && reply["visibility"].is_null()
                && reply["urls"].is_null()
                && reply["selected"].as_u64() == Some(file_count as u64)
                && file_count > 0
                && if args["expected"].is_object() {
                    phase == Some("uploaded")
                } else if phase == Some("selected") {
                    reply["code"].is_null()
                } else {
                    // Only an actual, matching two-step receipt may promote
                    // a consumed picker. A bare positive outcome is insufficient.
                    reply["code"] == "ready"
                        && phase == Some("uploaded")
                        && reply["steps"]
                            == json!([
                                {"op": "upload", "phase": "selected"},
                                {"op": "expect", "phase": phase}
                            ])
                }
        }
        "expect" => {
            reply["code"] == "ready"
                && (args.get("from").is_none()
                    || (reply["publicRow"] == true && phase == Some("submitted"))
                    || (phase == Some("uploaded")
                        && reply["evidence"]["operation"] == "upload"
                        && reply["evidence"]["independent"] == "confirmed"
                        && reply["evidence"]["processed"] == "confirmed"
                        && reply.get("issues").is_none()))
                && match phase {
                    Some("ready") => true,
                    None => args["resume"] != true,
                    Some("submitted") => args["resume"] == true && confirmed_post(reply),
                    Some("uploaded") => {
                        args["resume"] == true
                            && reply["selected"].as_u64().is_some_and(|n| n > 0)
                            && reply["upload"].is_null()
                            && reply["submission"].is_null()
                            && reply["sameDraft"].is_null()
                            && reply["videoId"].is_null()
                            && reply["visibility"].is_null()
                            && reply["urls"].is_null()
                    }
                    Some("saved") => args["resume"] == true,
                    _ => false,
                }
        }
        "batch" => confirmed_batch(args, reply),
        "read" => {
            let page = &reply["page"];
            phase.is_none_or(|p| p == "ready")
                && (args["focus"] == "refs" || page["text"].is_string())
                && (args["focus"] == "find" || page["controls"].is_array())
        }
        "receipt" => phase.is_none_or(|p| p == "ready"),
        _ => true,
    };
    if !confirmed
        || matches!(
            phase,
            Some("dispatched" | "unknown" | "failed" | "timeout" | "cancelled" | "loading")
        )
    {
        if mutation {
            uncertain_write(reply);
        } else {
            mark_unknown(reply, false);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separate_asset_confirmation_needs_a_consistent_receipt_and_all_bound_stages() {
        let args = json!({"resume":true,"from":"read"});
        let receipt = json!({"ok":true,"code":"ready","outcome":"uploaded","selected":1,
            "evidence":{"operation":"upload","localSource":"confirmed","attachment":"confirmed",
            "owner":"same","progress":"independent","representation":"exact_pixels","transport":"unknown",
            "object":"confirmed","reportedReady":"confirmed","processed":"confirmed","draft":"unknown",
            "independent":"confirmed","readyToSubmit":"unknown"}});
        let mut valid = receipt.clone();
        check("expect", "t", &args, &mut valid, 0).unwrap();
        assert_eq!(valid["ok"], true);
        for key in receipt["evidence"].as_object().unwrap().keys() {
            let mut broken = receipt.clone();
            broken["evidence"].as_object_mut().unwrap().remove(key);
            check("expect", "t", &args, &mut broken, 0).unwrap();
            assert_eq!(broken["ok"], false, "{key}");
        }
        for (key, value) in [
            ("transport", "confirmed"),
            ("object", "unknown"),
            ("progress", "active"),
            ("progress", "unbound"),
            ("reportedReady", "pending"),
            ("representation", "different"),
            ("representation", "same_object"),
            ("independent", "conflict"),
            ("draft", "conflict"),
            ("readyToSubmit", "rejected"),
            ("extra", "anything"),
            ("owner", "anonymous"),
        ] {
            let mut broken = receipt.clone();
            broken["evidence"][key] = json!(value);
            check("expect", "t", &args, &mut broken, 0).unwrap();
            assert_eq!(broken["ok"], false, "{key}");
        }
        for other in [json!({"resume":true}), json!({"from":"read"})] {
            let mut broken = receipt.clone();
            check("expect", "t", &other, &mut broken, 0).unwrap();
            assert_eq!(broken["ok"], false);
        }
    }

    #[test]
    fn same_draft_and_public_link_are_distinct_receipts() {
        let mut receipt = json!({"submission":"submitted","sameDraft":true});
        assert!(confirmed_post(&receipt));
        receipt["urls"] = json!(["https://x.com/name/status/7"]);
        assert!(!confirmed_post(&receipt));
        for valid in [
            "https://x.com/name/status/7",
            "https://www.twitter.com/i/web/status/7",
            "https://www.pinterest.com/pin/12/",
            "http://127.0.0.1:8123/posts/9",
        ] {
            assert!(post_link(valid));
            for suffix in ["?key=private", "#fragment", "/edit", "/../other", " "] {
                assert!(!post_link(&format!("{valid}{suffix}")));
            }
        }
        for invalid in [
            "https://x.com.invalid/name/status/7",
            "https://example.org/private",
            "https://x.com/i/web/status/0",
            "http://localhost:0/posts/1",
            "https://youtu.be/AbCdEf12345",
            "http://x.com/name/status/7",
        ] {
            assert!(!post_link(invalid));
        }
    }

    #[test]
    fn studio_requires_public_visibility_and_a_single_valid_video_id() {
        let mut reply = json!({"submission":"submitted","urls":["https://youtu.be/AbCdEf12345"]});
        assert!(!confirmed_post(&reply));
        reply = json!({"submission":"submitted","videoId":"AbCdEf12345","visibility":"public"});
        assert!(confirmed_post(&reply));
        reply["visibility"] = json!("draft");
        assert!(!confirmed_post(&reply));
        reply["visibility"] = json!("public");
        reply["videoId"] = json!("AbCdEf12345?secret");
        assert!(!confirmed_post(&reply));
    }

    #[test]
    fn pin_asset_never_carries_a_source_url_or_unidentified_upload() {
        let mut asset = json!({"status":"preview","width":800,"height":500});
        assert!(valid_asset(&asset));
        asset["status"] = json!("uploaded");
        assert!(!valid_asset(&asset));
        asset["id"] = json!("abcdef0123456789abcdef0123456789");
        assert!(valid_asset(&asset));
        asset["url"] = json!("https://example.test/private");
        assert!(!valid_asset(&asset));
    }

    #[test]
    fn a_legacy_local_attachment_is_never_a_write_receipt() {
        for (resume, selected, pending) in [
            (true, 1, false),
            (false, 1, false),
            (true, 2, false),
            (true, 1, true),
        ] {
            let mut reply =
                json!({"ok":true,"code":"ready","outcome":"attached","selected":selected});
            if pending {
                reply["upload"] = json!("unknown");
            }
            check("expect", "task", &json!({"resume":resume}), &mut reply, 0).unwrap();
            assert_eq!(reply["ok"], false);
            assert_eq!(reply["upload"], "unknown");
        }
    }

    #[test]
    fn explicit_cdp_requires_an_observed_effect_or_step_evidence() {
        let mut ack = json!({"ok":true, "code":"ready", "outcome":"ready", "inputMode":"cdp"});
        check("cdpClick", "task", &json!({}), &mut ack, 0).unwrap();
        assert_eq!(ack["ok"], false);
        let mut plan = json!({"steps":[["click","Menu","cdp"],["expect","New connection"]]});
        let mut result = json!({"ok":true,"code":"ready","done":2,"outcome":"ready"});
        assert!(!confirmed_batch(&plan, &result));
        result["steps"] = json!([
            {"op":"click","phase":"dispatched"}, {"op":"expect","phase":"ready"}
        ]);
        assert!(!confirmed_batch(&plan, &result));
        result["steps"][0]["inputMode"] = json!("dom");
        assert!(!confirmed_batch(&plan, &result));
        result["steps"][0]["inputMode"] = json!("cdp");
        assert!(confirmed_batch(&plan, &result));
        plan["steps"][1][1] = json!({"account":"Other"});
        assert!(!confirmed_batch(&plan, &result));
    }

    #[test]
    fn a_bound_ui_effect_is_neither_a_partial_gesture_nor_a_publication() {
        let ui = json!({"ok":true,"code":"ready","outcome":"ready","effect":"expanded","dispatched":[1],"inputMode":"cdp"});
        for (key, value) in [
            ("effect", json!("saved")),
            ("dispatched", json!([])),
            ("inputMode", json!("dom")),
            ("pointerPhase", json!("move")),
            ("issues", json!(["unknown"])),
            ("submission", json!("submitted")),
        ] {
            let mut invalid = ui.clone();
            invalid[key] = value;
            check("cdpClick", "t", &json!({}), &mut invalid, 0).unwrap();
            assert_eq!(invalid["ok"], false, "{key}");
            assert_eq!(invalid["outcome"], "unknown");
        }
        let mut valid = ui;
        check("cdpClick", "t", &json!({}), &mut valid, 0).unwrap();
        assert_eq!(valid["ok"], true);
    }

    #[test]
    fn image_match_is_only_an_observation_of_one_decoded_preview() {
        let preview =
            json!({"status":"preview","kind":"image","width":1000,"height":1500,"pixels":"match"});
        assert!(valid_attachment(&preview, true, true));
        assert!(!valid_attachment(&preview, false, true));
        let mut rendered = preview.clone();
        rendered["asset"] = json!("same_id");
        assert!(!valid_attachment(&rendered, true, true));
        rendered["pixels"] = json!("different");
        assert!(valid_attachment(&rendered, true, false));
        assert!(!valid_attachment(&rendered, true, true));
        assert!(!valid_attachment(&rendered, false, false));
        rendered["asset"] = json!("uploaded");
        assert!(!valid_attachment(&rendered, true, false));
        let args = json!({"detail":"attachments","compare":true});
        for (key, value) in [
            ("width", json!(0)),
            ("kind", json!("control")),
            ("pixels", json!("different")),
            ("src", json!("local")),
        ] {
            let mut invalid = json!({"ok":true,"attachment":preview,"sample":"unexpected"});
            invalid["attachment"][key] = value;
            check("receipt", "t", &args, &mut invalid, 0).unwrap();
            assert_eq!(
                invalid,
                json!({"ok":false,"code":"unknown","outcome":"unknown"})
            );
        }
        let mut valid =
            json!({"ok":true,"attachment":preview,"upload":"unknown","outcome":"ready"});
        check("receipt", "t", &args, &mut valid, 0).unwrap();
        assert_eq!(valid["ok"], true);
        assert_eq!(valid["upload"], "unknown");
    }

    #[test]
    fn indicator_reports_accept_only_structural_observations() {
        let indicator = json!({"owner":"text","basis":"unit","scope":"group","confidence":"supported","history":"prior"});
        let meter = json!({"type":"value","location":"editor","history":"prior","label":"none","value":"incomplete","position":"partial","boundary":"group","range":"numeric","nearby":"text"});
        let report = json!({"scope":"selection","draftControl":"continuous","meter":meter, "indicators":[indicator.clone()]});
        assert!(valid_attachment_check(&report));
        for (field, invalid) in [
            ("owner", "url"),
            ("basis", "unknown"),
            ("confidence", "approved"),
            ("value", "raw"),
            ("scope", "page"),
            ("history", "past"),
        ] {
            let mut bad = report.clone();
            bad["indicators"][0][field] = json!(invalid);
            assert!(!valid_attachment_check(&bad), "{field}");
        }
        for key in ["nearby", "boundary", "position", "range", "value", "text"] {
            let mut bad = report.clone();
            bad["meter"][key] = json!("unexpected");
            assert!(!valid_attachment_check(&bad), "{key}");
        }
        let mut bad = report.clone();
        bad["draftControl"] = json!("identifier");
        assert!(!valid_attachment_check(&bad));
        for samples in [vec![], vec![indicator; 9]] {
            let mut bad = report.clone();
            bad["indicators"] = json!(samples);
            assert!(!valid_attachment_check(&bad));
        }
    }

    #[test]
    fn a_busy_preview_can_report_pixels_but_never_an_upload_or_a_success() {
        let args = json!({"detail":"attachments","compare":true});
        let sample = json!({"ok":false,"code":"media_unavailable","outcome":"failed","upload":"unknown",
            "issues":["upload_busy","progress_unbound"], "attachmentCheck":{"scope":"selection","meters":1,"blocked":1,
              "meter":{"type":"value","location":"toolbar","history":"prior","label":"none","value":"incomplete"}},
            "attachment":{"status":"busy","kind":"image","width":8,"height":6,"pixels":"match"}});
        for pixels in ["different", "match"] {
            let mut valid = sample.clone();
            valid["attachment"]["pixels"] = json!(pixels);
            check("receipt", "t", &args, &mut valid, 0).unwrap();
            assert_eq!(valid["upload"], "unknown");
            assert_eq!(valid["attachment"]["pixels"], pixels);
        }
        for (key, value) in [
            ("ok", json!(true)),
            ("outcome", json!("ready")),
            ("upload", json!("uploaded")),
            ("issues", json!([])),
            ("attachmentCheck", json!({"scope":"selection","raw":"text"})),
            ("attachmentCheck", json!({"scope":"selection","blocked":-1})),
            ("attachmentCheck", json!({"scope":"unknown"})),
        ] {
            let mut bad = sample.clone();
            bad[key] = value;
            check("receipt", "t", &args, &mut bad, 0).unwrap();
            assert_eq!(
                bad,
                json!({"ok":false,"code":"unknown","outcome":"unknown"}),
                "{key}"
            );
        }
    }

    #[test]
    fn cross_task_evidence_requires_a_public_row_and_never_a_link_alone() {
        let args = json!({"resume":true,"from":"read"});
        let receipt = json!({"ok":true,"code":"ready","outcome":"submitted","publicRow":true,"submission":"submitted","sameDraft":true});
        for remove in ["publicRow", "sameDraft", "submission"] {
            let mut invalid = receipt.clone();
            invalid.as_object_mut().unwrap().remove(remove);
            check("expect", "t", &args, &mut invalid, 0).unwrap();
            assert_eq!(invalid["ok"], false, "{remove}");
        }
        let mut wrong = json!({"ok":true,"code":"ready","outcome":"submitted","publicRow":true,"submission":"submitted","urls":["https://x.com/one/status/7"]});
        check("expect", "t", &args, &mut wrong, 0).unwrap();
        assert_eq!(wrong["ok"], false);
        let mut valid = receipt;
        check("expect", "t", &args, &mut valid, 0).unwrap();
        assert_eq!(valid["ok"], true);
    }

    #[test]
    fn explicit_close_reports_uncertainty_without_releasing_an_unconfirmed_end_marker() {
        let end = json!({"ok":true,"unresolved":"submission","kept":false});
        for (explicit, prior) in [(false, false), (false, true), (true, false)] {
            let mut value = end.clone();
            if prior {
                value["alreadyFinished"] = json!(true);
            }
            check(
                "finish",
                "t",
                &json!({"closeUnconfirmed":explicit}),
                &mut value,
                0,
            )
            .unwrap();
            assert_eq!(value["ok"], prior || explicit);
            if prior || explicit {
                assert_eq!(value["unresolved"], "submission");
            } else {
                assert!(value.get("kept").is_none());
            }
        }
    }

    #[test]
    fn hover_requires_step_evidence_and_can_only_verify_new_text_or_controls() {
        let mut ack = json!({"ok":true, "code":"ready", "outcome":"ready"});
        check("hover", "task", &json!({}), &mut ack, 0).unwrap();
        assert_eq!(ack["ok"], false);
        let mut plan = json!({"steps":[["hover","+"],["expect",{"control":"New connection"}]]});
        let mut result = json!({"ok":true,"code":"ready","done":2,"outcome":"ready"});
        assert!(!confirmed_batch(&plan, &result));
        result["steps"] = json!([
            {"op":"hover","phase":"dispatched"}, {"op":"expect","phase":"ready"}
        ]);
        assert!(confirmed_batch(&plan, &result));
        plan["steps"][1][1] = json!("New connection");
        assert!(confirmed_batch(&plan, &result));
        plan["steps"][1][1] = json!({"account":"Other"});
        assert!(!confirmed_batch(&plan, &result));
    }
}
