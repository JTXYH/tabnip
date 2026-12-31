//! Validate evidence at the CLI boundary, including replies from older workers.
//! Nothing in a request can supply a missing value or trigger a second attempt.
use crate::Result;
use serde_json::{Value, json};
use std::collections::HashSet;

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
        if received["op"] != step[0] {
            return false;
        }
        let required = match step[0].as_str() {
            Some("read" | "scroll") => "ready",
            Some("click" | "hover" | "open") => {
                let forced = step[0] == "click" && step[2] == "cdp";
                if forced && received["inputMode"] != "cdp" {
                    return false;
                }
                let Some(next) = plan.get(i + 1).filter(|n| n[0] == "expect") else {
                    return false;
                };
                if (step[0] == "hover" || forced)
                    && !(next[1].is_string() || next[1]["control"].is_string())
                {
                    return false;
                }
                "dispatched"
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
        if !allow_text {
            o.remove("terminal");
        }
    }
    if op == "receipt" {
        match args["detail"].as_str() {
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
            | "enter"
            | "open"
            | "fill"
            | "select"
            | "upload"
            | "expect"
            | "finish"
    ) || (op == "batch" && args["steps"][0][0] != "read");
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
    if (reply["code"] == "ended" && (pending || reply.get("state").is_some_and(|s| s != "ended")))
        || (pending && reply["kept"] == false)
        || (ok && (mutation || op == "stop") && !success_code)
        || (mutation
            && ((pending && (ok || rejected))
                || reply.get("currentUrl").is_some()
                || (rejected && reply.get("outcome").is_some_and(|p| p != "failed"))
                || (!ok && positive)
                || (publication && (!ok || reply["outcome"] != "submitted"))
                || (reply["outcome"] == "submitted" && !matches!(op, "expect" | "batch"))))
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
        "click" | "cdpClick" | "hover" | "enter" | "open" => false,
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
                && phase
                    == Some(if args["expected"].is_object() {
                        "uploaded"
                    } else {
                        "selected"
                    })
        }
        "expect" => {
            reply["code"] == "ready"
                && match phase {
                    Some("ready") => true,
                    None => args["resume"] != true,
                    Some("submitted") => args["resume"] == true && confirmed_post(reply),
                    Some("attached" | "uploaded") => {
                        args["resume"] == true
                            && reply["selected"]
                                .as_u64()
                                .is_some_and(|n| n > 0 && (phase == Some("uploaded") || n == 1))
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
    fn attachment_only_confirms_one_file_on_a_read_only_resume() {
        for (resume, selected, pending, ok) in [
            (true, 1, false, true),
            (false, 1, false, false),
            (true, 2, false, false),
            (true, 1, true, false),
        ] {
            let mut reply =
                json!({"ok":true,"code":"ready","outcome":"attached","selected":selected});
            if pending {
                reply["upload"] = json!("unknown");
            }
            check("expect", "task", &json!({"resume":resume}), &mut reply, 0).unwrap();
            assert_eq!(reply["ok"], ok);
        }
    }

    #[test]
    fn explicit_cdp_requires_step_evidence_and_never_confirms_a_standalone_click() {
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
