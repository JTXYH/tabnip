//! Per-user state. No recursive deletion. Never follow a link for a private file.
use crate::{
    Result,
    wire::{is_hex, random_hex},
};
use serde_json::{Value, json};
use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

pub const HOST: &str = "com.drivemytab.host";

pub fn uid() -> u32 {
    // SAFETY: geteuid has no arguments or preconditions.
    unsafe { libc::geteuid() }
}

fn home() -> Result<PathBuf> {
    let path = PathBuf::from(env::var_os("HOME").ok_or("home")?);
    if !path.is_absolute() || path.parent().is_none() {
        return Err("home");
    }
    Ok(path)
}

fn support() -> Result<PathBuf> {
    Ok(home()?.join("Library/Application Support"))
}

pub fn root() -> Result<PathBuf> {
    let path = support()?.join("DriveMyTab");
    private_dir(&path)?;
    Ok(path)
}

fn private_dir(path: &Path) -> Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(path)
        .map_err(|_| "state_dir")?;
    let meta = path.symlink_metadata().map_err(|_| "state_dir")?;
    if !meta.is_dir() || meta.uid() != uid() || meta.mode() & 0o077 != 0 {
        return Err("unsafe_dir");
    }
    Ok(())
}

pub fn socket(root: &Path, profile: &str) -> Result<PathBuf> {
    if !is_hex(profile, 12) {
        return Err("profile");
    }
    let path = root.join(format!("{profile}.sock"));
    if path.as_os_str().len() >= 104 {
        return Err("path_long");
    }
    Ok(path)
}

pub fn profiles(dir: &Path) -> Result<Vec<String>> {
    let mut list = Vec::new();
    for entry in fs::read_dir(dir).map_err(|_| "state_dir")?.flatten() {
        let name = entry.file_name();
        if let Some(p) = name.to_str().and_then(|s| s.strip_suffix(".sock"))
            && is_hex(p, 12)
            && entry.file_type().is_ok_and(|t| t.is_socket())
            && matches!(lock(&dir.join(format!("{p}.lock"))), Err("busy"))
        {
            list.push(p.to_string());
        }
    }
    list.sort();
    Ok(list)
}

pub fn lock(path: &Path) -> Result<File> {
    acquire(path, libc::LOCK_EX)
}

pub fn registration_guard(dir: &Path) -> Result<File> {
    acquire(&dir.join("install.lock"), libc::LOCK_SH)
}

fn acquire(path: &Path, mode: libc::c_int) -> Result<File> {
    let f = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(path)
        .map_err(|_| "lock")?;
    check_private(&f)?;
    if f.metadata().map_err(|_| "lock")?.len() != 0 {
        return Err("unsafe_file");
    }
    // SAFETY: f owns the descriptor for the whole call. Closing f releases the lock.
    if unsafe { libc::flock(f.as_raw_fd(), mode | libc::LOCK_NB) } != 0 {
        return Err(
            if std::io::Error::last_os_error().kind() == ErrorKind::WouldBlock {
                "busy"
            } else {
                "lock"
            },
        );
    }
    Ok(f)
}

fn check_private(file: &File) -> Result<()> {
    let m = file.metadata().map_err(|_| "state_file")?;
    if !m.is_file() || m.uid() != uid() || m.mode() & 0o077 != 0 || m.nlink() != 1 {
        return Err("unsafe_file");
    }
    Ok(())
}

pub fn read_private(path: &Path) -> Result<String> {
    let mut f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                "missing"
            } else {
                "state_file"
            }
        })?;
    check_private(&f)?;
    if f.metadata().map_err(|_| "state_file")?.len() > 8192 {
        return Err("state_file");
    }
    let mut s = String::new();
    f.read_to_string(&mut s).map_err(|_| "state_file")?;
    Ok(s)
}

pub fn save_new(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(mode)
        .open(path)
        .map_err(|_| "state_file")?;
    if f.write_all(bytes).and_then(|_| f.sync_all()).is_err() {
        let _ = fs::remove_file(path);
        return Err("state_file");
    }
    Ok(())
}

fn replace(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let temp = path.with_file_name(format!(".dmt-{}.tmp", random_hex(8)?));
    save_new(&temp, bytes, mode)?;
    fs::rename(&temp, path).map_err(|_| {
        let _ = fs::remove_file(temp);
        "state_file"
    })
}

fn manifest() -> Result<PathBuf> {
    Ok(support()?
        .join("Google/Chrome/NativeMessagingHosts")
        .join(format!("{HOST}.json")))
}

fn origin(id: &str) -> Result<String> {
    if id.len() != 32 || !id.bytes().all(|b| matches!(b, b'a'..=b'p')) {
        return Err("extension_id");
    }
    Ok(format!("chrome-extension://{id}/"))
}

fn registration(exe: &Path, id: &str) -> Result<Value> {
    Ok(
        json!({"name":HOST,"description":"DriveMyTab local bridge","path":exe.to_str().ok_or("home")?,
        "type":"stdio","allowed_origins":[origin(id)?]}),
    )
}

fn installed(exe: &Path) -> Result<String> {
    let obj: Value =
        serde_json::from_str(&read_private(&manifest()?)?).map_err(|_| "registration")?;
    let id = obj["allowed_origins"][0]
        .as_str()
        .and_then(|s| s.strip_prefix("chrome-extension://"))
        .and_then(|s| s.strip_suffix('/'))
        .ok_or("registration")?;
    if registration(exe, id)? != obj {
        return Err("registration");
    }
    Ok(id.to_owned())
}

pub fn verify_origin(dir: &Path, client: &str) -> Result<()> {
    let exe = dir.join("drivemytab");
    let actual = env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| "origin")?;
    if origin(&installed(&exe)?)? != client || exe.canonicalize().map_err(|_| "origin")? != actual {
        return Err("origin");
    }
    Ok(())
}

pub fn install(id: &str) -> Result<Value> {
    origin(id)?;
    let dir = root()?;
    socket(&dir, "0123456789ab")?;
    let _guard = lock(&dir.join("install.lock"))?;
    let exe = dir.join("drivemytab");
    let path = manifest()?;
    let obj = registration(&exe, id)?;
    if exe.symlink_metadata().is_ok() || path.symlink_metadata().is_ok() {
        if installed(&exe).as_deref() != Ok(id) {
            return Err("registration");
        }
        if let Ok(meta) = exe.symlink_metadata()
            && (!meta.is_file()
                || meta.nlink() != 1
                || meta.uid() != uid()
                || meta.mode() & 0o077 != 0)
        {
            return Err("unsafe_file");
        }
        if !profiles(&dir)?.is_empty() {
            return Err("busy");
        }
    }
    let parent = path.parent().ok_or("home")?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(parent)
        .map_err(|_| "registration")?;
    if !parent
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir() && m.uid() == uid() && m.mode() & 0o022 == 0)
    {
        return Err("unsafe_dir");
    }
    let blob = fs::read(env::current_exe().map_err(|_| "install")?).map_err(|_| "install")?;
    let new = !exe.exists();
    replace(&exe, &blob, 0o700)?;
    if let Err(err) = replace(&path, obj.to_string().as_bytes(), 0o600) {
        if new {
            let _ = fs::remove_file(exe);
        }
        return Err(err);
    }
    Ok(json!({"ok":true,"code":"installed","binary":exe,"extensionId":id}))
}

pub fn forget(dir: &Path, p: &str) -> Result<Value> {
    let sock = socket(dir, p)?;
    let _guard = lock(&dir.join(format!("{p}.lock")))?;
    if sock
        .symlink_metadata()
        .is_ok_and(|m| m.file_type().is_socket())
    {
        let _ = fs::remove_file(sock);
    }
    for item in fs::read_dir(dir).map_err(|_| "state_dir")?.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        let credential = name == format!("{p}.key")
            || name
                .strip_prefix(&format!("{p}."))
                .and_then(|s| s.strip_suffix(".task"))
                .is_some_and(|s| is_hex(s, 12));
        if credential && is_hex(&read_private(&item.path())?, 64) {
            fs::remove_file(item.path()).map_err(|_| "state_file")?;
        }
    }
    Ok(json!({"ok":true,"code":"forgotten"}))
}

// Interrupted clients may leave a task file. The extension expires tasks at two
// hours. Reclaim only our own recognized, expired credentials on the next start.
pub fn prune_tasks(dir: &Path, profile: &str) -> Result<()> {
    let prefix = format!("{profile}.");
    for item in fs::read_dir(dir).map_err(|_| "state_dir")?.flatten() {
        let name = item.file_name();
        if name
            .to_str()
            .and_then(|s| s.strip_prefix(&prefix))
            .and_then(|s| s.strip_suffix(".task"))
            .is_some_and(|s| is_hex(s, 12))
            && item
                .path()
                .symlink_metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|stamp| stamp.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 7500)
            && read_private(&item.path()).is_ok_and(|value| is_hex(&value, 64))
        {
            let _ = fs::remove_file(item.path());
        }
    }
    Ok(())
}

pub fn uninstall() -> Result<Value> {
    let dir = root()?;
    let guard = lock(&dir.join("install.lock"))?;
    let exe = dir.join("drivemytab");
    installed(&exe)?;
    if !profiles(&dir)?.is_empty() {
        return Err("busy");
    }
    for item in fs::read_dir(&dir).map_err(|_| "state_dir")?.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if let Some(p) = name
            .strip_suffix(".lock")
            .or_else(|| name.strip_suffix(".key"))
            && is_hex(p, 12)
        {
            forget(&dir, p)?;
            let _ = fs::remove_file(dir.join(format!("{p}.lock")));
        }
    }
    fs::remove_file(manifest()?).map_err(|_| "registration")?;
    fs::remove_file(exe).map_err(|_| "state_file")?;
    drop(guard);
    let _ = fs::remove_file(dir.join("install.lock"));
    let _ = fs::remove_dir(dir); // Leave unrelated files alone.
    Ok(json!({"ok":true,"code":"uninstalled"}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_wildcards_or_paths() {
        for id in [
            "",
            "*",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaz",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/a",
        ] {
            assert!(origin(id).is_err());
        }
        assert!(socket(Path::new("/tmp"), "../../bad").is_err());
        assert!(socket(Path::new(&"x".repeat(100)), "123456abcdef").is_err());
    }
    #[test]
    fn protected_state() {
        let dir = env::temp_dir().join(random_hex(12).unwrap());
        private_dir(&dir).unwrap();
        let file = dir.join("one");
        save_new(&file, b"abcd", 0o600).unwrap();
        assert_eq!(read_private(&file).unwrap(), "abcd");
        assert!(save_new(&file, b"other", 0o600).is_err());
        std::os::unix::fs::symlink(&file, dir.join("alias")).unwrap();
        assert!(read_private(&dir.join("alias")).is_err());
        assert!(lock(&file).is_err());
        let lock_file = dir.join("install.lock");
        let guard = registration_guard(&dir).unwrap();
        assert!(registration_guard(&dir).is_ok());
        assert!(lock(&lock_file).is_err());
        drop(guard);
        let guard = lock(&lock_file).unwrap();
        assert!(registration_guard(&dir).is_err());
        drop(guard);
        fs::remove_file(lock_file).unwrap();
        fs::remove_file(dir.join("alias")).unwrap();
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
