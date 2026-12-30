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

fn valid_pin(pin: &Value) -> bool {
    let Some(object) = pin.as_object() else {
        return false;
    };
    if !matches!(pin["view"].as_str(), Some("detail" | "edit" | "create"))
        || object
            .keys()
            .any(|k| k != "view" && k != "renderedLater" && !PIN.contains(&k.as_str()))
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
            "destination" => {
                field.get("count").is_none()
                    && matches!(field["status"].as_str(), Some("present" | "empty"))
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

fn confirmed_post(reply: &Value) -> bool {
    // URL shape, canonicalization and site permissions are checked in the
    // extension. Require a single public, parameter-safe result here too.
    reply["urls"].as_array().is_some_and(|u| {
        u.len() == 1
            && u[0].as_str().is_some_and(|s| {
                (s.starts_with("https://")
                    || s.starts_with("http://127.0.0.1:")
                    || s.starts_with("http://localhost:")
                    || s.starts_with("http://[::1]:"))
                    && s.len() <= 512
                    && !s.contains(['#', '@', '\\', '%'])
                    && !s.chars().any(char::is_whitespace)
                    && s.split_once("://").is_some_and(|(_, rest)| {
                        rest.split_once('/')
                            .is_some_and(|(host, path)| !host.is_empty() && !path.is_empty())
                    })
            })
    }) && reply["submission"] == "submitted"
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
                && (op == "stop" || reply["kept"] == false)
                && reply.get("state").is_none_or(|state| state == "ended")
        }
        "click" | "cdpClick" | "hover" | "open" => false,
        "fill" if reply["committed"].is_array() && phase.is_none() => true, // checked tag receipt
        "fill" | "select" => phase == Some("committed"),
        "scroll" => {
            phase == Some("ready")
                && matches!(reply["scroll"].as_str(), Some("page" | "region" | "frame"))
        }
        "upload" => {
            reply["selected"].as_u64() == Some(file_count as u64)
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
                    Some("attached") => {
                        args["resume"] == true
                            && reply["selected"] == 1
                            && reply["upload"].is_null()
                            && reply["submission"].is_null()
                    }
                    Some("uploaded" | "saved") => args["resume"] == true,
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
        if phase == Some("submitted")
            && !confirmed
            && let Some(obj) = reply.as_object_mut()
        {
            obj.remove("urls");
            obj.insert("submission".into(), json!("unknown"));
        }
        mark_unknown(reply, false);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
