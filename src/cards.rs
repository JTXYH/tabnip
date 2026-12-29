//! A private roster links successful starts to a chat without sharing the
//! conversation ID with Chrome, the model or the widget. No grants live here.
use crate::{Result, files, wire};
use serde_json::{Value, json};
use std::{
    collections::hash_map::DefaultHasher,
    env,
    fs::{self, File},
    hash::{Hash, Hasher},
    os::fd::AsRawFd,
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

// Storage guard for abandoned conversations. Never evict a roster with live
// members or use file age to infer that a browser task finished.
const EMPTY_ROSTERS: usize = 256;
const MAGIC: &str = "tabnip-card-v1";

fn scope(explicit: Option<&str>, thread: Option<&str>) -> Option<String> {
    let (kind, id) = if let Some(value) = explicit {
        ("client", value.to_owned())
    } else {
        let value = thread?;
        if value.len() != 36 || ![8, 13, 18, 23].iter().all(|i| value.as_bytes()[*i] == b'-') {
            return None;
        }
        ("codex", value.replace('-', ""))
    };
    if !wire::is_hex(&id, 32) || id.bytes().all(|b| b == b'0') {
        return None;
    }
    // A local lookup fingerprint only. The externally visible group handle
    // is independent random data. Authorization still belongs to each task.
    let hash = |lane: u8| {
        let mut h = DefaultHasher::new();
        (kind, lane, &id).hash(&mut h);
        h.finish()
    };
    Some(format!("{:016x}{:016x}", hash(0), hash(1)))
}

fn lock(dir: &Path) -> Result<File> {
    // Serialize only local read/modify/rename, never a Chrome request. Lock
    // the stable parent, since the roster itself is atomically replaced.
    let file = File::open(dir).map_err(|_| "state_dir")?;
    // SAFETY: the open directory owns this descriptor until the guard drops.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err("lock");
    }
    Ok(file)
}

struct Roster {
    group: String,
    fingerprint: String,
    total: u64,
    members: Vec<(u64, String, String)>,
}

fn path(dir: &Path, group: &str) -> PathBuf {
    dir.join(format!("{group}.cards"))
}

impl Roster {
    fn read(dir: &Path, group: &str) -> Option<Self> {
        if !wire::is_hex(group, 32) {
            return None;
        }
        let text = files::read_private_bounded(&path(dir, group), wire::LIMIT as u64).ok()?;
        let mut lines = text.lines();
        let header = lines.next()?.strip_prefix(MAGIC)?.strip_prefix(' ')?;
        let (fingerprint, total) = header.split_once(' ')?;
        let total = total.parse::<u64>().ok()?;
        if !wire::is_hex(fingerprint, 32) || total == 0 || total >= 1 << 53 {
            return None;
        }
        let mut members = Vec::new();
        let mut previous = 0;
        for line in lines {
            let (index, pair) = line.split_once(' ')?;
            let (profile, task) = pair.split_once(' ')?;
            let index = index.parse::<u64>().ok()?;
            if index <= previous
                || index > total
                || !wire::is_hex(profile, 12)
                || !wire::is_hex(task, 12)
            {
                return None;
            }
            members.push((index, profile.to_owned(), task.to_owned()));
            previous = index;
        }
        Some(Self {
            group: group.into(),
            fingerprint: fingerprint.into(),
            total,
            members,
        })
    }

    // A CLI may have exited between unlinking its grant and updating this
    // index. Only a confirmed missing file qualifies, never age or offline.
    fn has_missing(&self, dir: &Path) -> bool {
        self.members.iter().any(|(_, p, t)| missing(dir, p, t))
    }

    fn reconcile(&mut self, dir: &Path) -> Result<()> {
        let count = self.members.len();
        self.members.retain(|(_, p, t)| !missing(dir, p, t));
        if self.members.len() != count {
            self.save(dir, false)?;
        }
        Ok(())
    }

    fn save(&self, dir: &Path, new: bool) -> Result<()> {
        let mut data = format!("{MAGIC} {} {}\n", self.fingerprint, self.total);
        for (i, p, t) in &self.members {
            data.push_str(&format!("{i} {p} {t}\n"));
        }
        if data.len() > wire::LIMIT {
            return Err("state_file");
        }
        let file = path(dir, &self.group);
        if new {
            files::save_new(&file, data.as_bytes(), 0o600)
        } else {
            files::replace(&file, data.as_bytes(), 0o600)
        }
    }
}

fn missing(dir: &Path, profile: &str, task: &str) -> bool {
    dir.join(format!("{profile}.{task}.task"))
        .symlink_metadata()
        .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

fn rosters(dir: &Path) -> Result<impl Iterator<Item = Roster>> {
    Ok(fs::read_dir(dir)
        .map_err(|_| "state_dir")?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let group = name.to_str()?.strip_suffix(".cards")?;
            Roster::read(dir, group)
        }))
}

pub fn register(dir: &Path, profile: &str, task: &str) -> Option<Value> {
    let explicit = env::var_os("TABNIP_CARD_CHAT");
    let thread = env::var("CODEX_THREAD_ID").ok();
    let key = scope(
        explicit.as_ref().map(|v| v.to_str().unwrap_or_default()),
        thread.as_deref(),
    )?;
    let _guard = lock(dir).ok()?;
    let mut current = None;
    let mut empty = Vec::new();
    for mut row in rosters(dir).ok()? {
        let _ = row.reconcile(dir);
        if row.fingerprint == key {
            current = Some(row);
        } else if row.members.is_empty() {
            let file = path(dir, &row.group);
            if let Ok(date) = file.symlink_metadata().and_then(|m| m.modified()) {
                empty.push((date, file));
            }
        }
    }
    if empty.len() >= EMPTY_ROSTERS {
        empty.sort_unstable();
        for (_, file) in empty.iter().take(empty.len() + 1 - EMPTY_ROSTERS) {
            let _ = fs::remove_file(file);
        }
    }
    let new = current.is_none();
    let mut row = match current {
        Some(value) => value,
        None => Roster {
            group: wire::random_hex(16).ok()?,
            fingerprint: key,
            total: 0,
            members: vec![],
        },
    };
    row.total += 1;
    row.members.push((row.total, profile.into(), task.into()));
    row.save(dir, new).ok()?;
    let mut card = json!({
        "name": "tabnip_card_show",
        "index": row.total,
        "arguments": {"task": task, "profile": profile, "group": row.group}
    });
    if !new {
        card["reuse"] = json!(true);
    }
    Some(card)
}

// Remove task identifiers as soon as their grant is removed. A gap in the
// sequence preserves the count even when a short task ended between polls.
pub fn remove(dir: &Path, profile: &str, task: Option<&str>) -> Result<()> {
    let _guard = lock(dir)?;
    for mut row in rosters(dir)? {
        let len = row.members.len();
        row.members
            .retain(|(_, p, t)| p != profile || task.is_some_and(|id| id != t));
        if len != row.members.len() {
            row.save(dir, false)?;
        }
    }
    Ok(())
}

pub fn uninstall(dir: &Path) -> Result<()> {
    let _guard = lock(dir)?;
    for row in rosters(dir)? {
        fs::remove_file(path(dir, &row.group)).map_err(|_| "state_file")?;
    }
    Ok(())
}

pub fn list(
    dir: &Path,
    group: &str,
    anchor: Option<(&str, &str)>,
    budget: Duration,
) -> Result<Value> {
    let mut row = Roster::read(dir, group).ok_or("task")?;
    if row.has_missing(dir) {
        let _guard = lock(dir)?;
        row = Roster::read(dir, group).ok_or("task")?;
        row.reconcile(dir)?;
    }
    if let Some((profile, task)) = anchor
        && !row
            .members
            .iter()
            .any(|(_, p, t)| p == profile && t == task)
    {
        return Err("task");
    }
    // Use the widget's refresh period as a shared deadline. Limit native
    // workers by available hardware, never by a user-supplied member count.
    // The calling thread is also a worker, including for a one-task card.
    let deadline = Instant::now() + budget;
    let mut members = vec![Value::Null; row.members.len()];
    let workers = thread::available_parallelism()
        .map_or(2, |n| n.get().max(2))
        .min(members.len());
    let queue = Mutex::new(row.members.iter().zip(members.iter_mut()));
    let poll = || loop {
        let next = queue.lock().expect("member queue").next();
        let Some(((index, profile, task), out)) = next else {
            break;
        };
        let status = crate::cli::card_status(dir, profile, task, deadline);
        *out = json!([index, profile, task, status]);
    };
    thread::scope(|s| {
        for _ in 1..workers {
            if thread::Builder::new().spawn_scoped(s, poll).is_err() {
                break;
            }
        }
        poll();
    });
    Ok(json!({"ok":true, "total": row.total, "members": members}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_a_real_chat_scope() {
        let uuid = "01234567-89ab-cdef-0123-456789abcdef";
        let key = scope(None, Some(uuid)).unwrap();
        assert_ne!(key, uuid.replace('-', ""));
        assert_eq!(key, scope(None, Some(uuid)).unwrap());
        assert_ne!(Some(key), scope(Some(&uuid.replace('-', "")), None));
        for bad in [
            "",
            "shared",
            "00000000000000000000000000000000",
            "../../path",
        ] {
            assert!(scope(Some(bad), Some(uuid)).is_none());
            assert!(scope(None, Some(bad)).is_none());
        }
        assert_eq!(scope(None, None), None);
    }
}
