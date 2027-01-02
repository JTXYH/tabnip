//! Per-user state. No recursive deletion. Never follow a link for a private file.
use crate::{
    Result,
    wire::{is_hex, random_hex},
};
use serde_json::{Value, json};
use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

pub const HOST: &str = "com.tabnip.host";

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
    let path = support()?.join("Tabnip");
    private_dir(&path)?;
    Ok(path)
}

fn io_code(fallback: &'static str) -> impl Fn(io::Error) -> &'static str {
    move |err| match err.kind() {
        ErrorKind::PermissionDenied => "access_denied",
        _ => fallback,
    }
}

fn private_dir(path: &Path) -> Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(path)
        .map_err(io_code("state_dir"))?;
    let meta = path.symlink_metadata().map_err(io_code("state_dir"))?;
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
    for entry in fs::read_dir(dir).map_err(io_code("state_dir"))? {
        let entry = entry.map_err(io_code("state_dir"))?;
        let name = entry.file_name();
        if let Some(p) = name.to_str().and_then(|s| s.strip_suffix(".sock"))
            && is_hex(p, 12)
            && entry.file_type().map_err(io_code("state_dir"))?.is_socket()
        {
            // The host holds an exclusive lock. A shared probe needs no write
            // access and never creates a lock for a stale socket.
            let path = dir.join(format!("{p}.lock"));
            match open_private(&path).and_then(|file| try_lock(file, libc::LOCK_SH)) {
                Err("busy") => list.push(p.to_string()),
                Ok(_) | Err("missing") => {}
                Err(code) => return Err(code),
            }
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
        .map_err(io_code("lock"))?;
    check_private(&f)?;
    try_lock(f, mode)
}

fn try_lock(f: File, mode: libc::c_int) -> Result<File> {
    if f.metadata().map_err(io_code("lock"))?.len() != 0 {
        return Err("unsafe_file");
    }
    // SAFETY: f owns the descriptor for the whole call. Closing f releases the lock.
    if unsafe { libc::flock(f.as_raw_fd(), mode | libc::LOCK_NB) } != 0 {
        return Err(match io::Error::last_os_error().kind() {
            ErrorKind::WouldBlock => "busy",
            ErrorKind::PermissionDenied => "access_denied",
            _ => "lock",
        });
    }
    Ok(f)
}

fn check_private(file: &File) -> Result<()> {
    let m = file.metadata().map_err(io_code("state_file"))?;
    if !m.is_file() || m.uid() != uid() || m.mode() & 0o077 != 0 || m.nlink() != 1 {
        return Err("unsafe_file");
    }
    Ok(())
}

pub fn read_private(path: &Path) -> Result<String> {
    read_private_bounded(path, 8192)
}

fn open_private(path: &Path) -> Result<File> {
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|e| match e.kind() {
            ErrorKind::NotFound => "missing",
            ErrorKind::PermissionDenied => "access_denied",
            _ => "state_file",
        })?;
    check_private(&f)?;
    Ok(f)
}

pub fn read_private_bounded(path: &Path, limit: u64) -> Result<String> {
    let mut f = open_private(path)?;
    if f.metadata().map_err(io_code("state_file"))?.len() > limit {
        return Err("state_file");
    }
    let mut s = String::new();
    f.read_to_string(&mut s).map_err(io_code("state_file"))?;
    Ok(s)
}

pub fn save_new(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(mode)
        .open(path)
        .map_err(io_code("state_file"))?;
    if let Err(code) = f
        .write_all(bytes)
        .and_then(|_| f.sync_all())
        .map_err(io_code("state_file"))
    {
        let _ = fs::remove_file(path);
        return Err(code);
    }
    Ok(())
}

pub fn replace(path: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let temp = path.with_file_name(format!(".tabnip-{}.tmp", random_hex(8)?));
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
        json!({"name":HOST,"description":"Tabnip local bridge","path":exe.to_str().ok_or("home")?,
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
    let exe = dir.join("tabnip");
    let actual = env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| "origin")?;
    if origin(&installed(&exe)?)? != client || exe.canonicalize().map_err(|_| "origin")? != actual {
        return Err("origin");
    }
    Ok(())
}

// Only manage an exact symlink inside the user's own, non-writable-by-others
// directories. An unrelated command, symlink or dotfiles setup stays intact.
fn link_path(create: bool) -> Result<PathBuf> {
    let mut path = home()?;
    for name in [".local", "bin"] {
        path.push(name);
        if create {
            match fs::DirBuilder::new().mode(0o755).create(&path) {
                Ok(_) => (),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
                Err(_) => return Err("unsafe_dir"),
            }
        }
        if !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir() && m.uid() == uid() && m.mode() & 0o022 == 0)
        {
            return Err("unsafe_dir");
        }
    }
    Ok(path.join("tabnip"))
}

fn managed_link(exe: &Path) -> Option<PathBuf> {
    let link = link_path(false).ok()?;
    (fs::read_link(&link).ok()? == exe).then_some(link)
}

fn ensure_link(exe: &Path) -> bool {
    if let Ok(link) = link_path(true) {
        let _ = std::os::unix::fs::symlink(exe, link);
    }
    managed_link(exe).is_some()
}

fn safe_executable(exe: &Path) -> Result<bool> {
    match exe.symlink_metadata() {
        Ok(meta)
            if meta.is_file()
                && meta.nlink() == 1
                && meta.uid() == uid()
                && meta.mode() & 0o077 == 0 =>
        {
            Ok(true)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) if e.kind() == ErrorKind::PermissionDenied => Err("access_denied"),
        _ => Err("unsafe_file"),
    }
}

pub fn installation() -> Result<Value> {
    let dir = support()?.join("Tabnip");
    let exe = dir.join("tabnip");
    if !dir.try_exists().map_err(io_code("state_dir"))?
        && !manifest()?.try_exists().map_err(io_code("registration"))?
    {
        return Ok(json!({"ok":true,"installed":false,"connectedProfiles":0}));
    }
    let meta = dir.symlink_metadata().map_err(io_code("unsafe_dir"))?;
    if !meta.is_dir() || meta.uid() != uid() || meta.mode() & 0o077 != 0 {
        return Err("unsafe_dir");
    }
    let present = safe_executable(&exe)?;
    let linked = managed_link(&exe).is_some();
    let connected = profiles(&dir)?.len();
    let id = match installed(&exe) {
        Ok(value) => Some(value),
        Err("missing") if !present => None,
        Err("access_denied") => return Err("access_denied"),
        Err(_) => return Err("registration"),
    };
    Ok(
        json!({"ok":true,"installed":present,"linked":linked,"connectedProfiles":connected,"extensionId":id}),
    )
}

pub fn install(id: &str, link: bool) -> Result<Value> {
    register(id, link, None)
}

pub fn switch_extension(old: &str, new: &str) -> Result<Value> {
    origin(old)?;
    if old == new {
        return Err("extension_id");
    }
    register(new, false, Some(old))
}

// The installation lock prevents a new host from acquiring a profile while
// we check. A running host still holds its lock if its socket disappeared.
fn require_offline(dir: &Path) -> Result<()> {
    for item in fs::read_dir(dir).map_err(|_| "state_dir")? {
        let item = item.map_err(|_| "state_dir")?;
        if item
            .file_name()
            .to_str()
            .and_then(|name| name.strip_suffix(".lock"))
            .is_some_and(|id| is_hex(id, 12))
        {
            lock(&item.path())?;
        }
    }
    Ok(())
}

fn register(id: &str, link: bool, expected: Option<&str>) -> Result<Value> {
    origin(id)?;
    let dir = root()?;
    socket(&dir, "0123456789ab")?;
    let _guard = lock(&dir.join("install.lock"))?;
    let exe = dir.join("tabnip");
    let path = manifest()?;
    let obj = registration(&exe, id)?;
    let present = safe_executable(&exe)?;
    if expected.is_some() || present || path.symlink_metadata().is_ok() {
        // Compare against the ID the user actually confirmed, not a new
        // inspection made after another Mac app or CLI changed it.
        if installed(&exe).as_deref() != Ok(expected.unwrap_or(id))
            || (expected.is_some() && !present)
        {
            return Err("registration");
        }
        require_offline(&dir)?;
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
    commit_install(&exe, &path, &blob, &obj.to_string(), present)?;
    let linked = if link {
        ensure_link(&exe)
    } else {
        managed_link(&exe).is_some()
    };
    Ok(json!({"ok":true,"code":"installed","binary":exe,"extensionId":id,"linked":linked}))
}

// Publish the single new origin last. Preserve the previous executable until
// the manifest rename succeeds, including on upgrades from an older version.
fn commit_install(
    exe: &Path,
    path: &Path,
    blob: &[u8],
    manifest: &str,
    present: bool,
) -> Result<()> {
    let backup = exe.with_file_name(format!(".tabnip-{}.bak", random_hex(8)?));
    if present {
        // Do not hard-link the live binary: an interruption before the first
        // rename would leave it with two links and block the next update.
        let mut file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(exe)
            .map_err(|_| "unsafe_file")?;
        check_private(&file)?;
        if file.metadata().map_err(|_| "unsafe_file")?.mode() & 0o7777 != 0o700 {
            return Err("unsafe_file");
        }
        let mut old = Vec::new();
        file.read_to_end(&mut old).map_err(|_| "install")?;
        save_new(&backup, &old, 0o700)?;
    }
    if let Err(err) = replace(exe, blob, 0o700) {
        if present {
            fs::remove_file(backup).map_err(|_| "install")?;
        }
        return Err(err);
    }
    if let Err(err) = replace(path, manifest.as_bytes(), 0o600) {
        if present {
            fs::rename(backup, exe).map_err(|_| "install")?;
        } else {
            fs::remove_file(exe).map_err(|_| "install")?;
        }
        return Err(err);
    }
    if present {
        let _ = fs::remove_file(backup);
    }
    Ok(())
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
    crate::cards::remove(dir, p, None)?;
    Ok(json!({"ok":true,"code":"forgotten"}))
}

// Protect concurrent starts, including delayed replies. File age alone never
// expires a grant. A complete live list is required before reclamation.
pub fn prune_tasks(dir: &Path, profile: &str, active: &[Value], started: std::time::SystemTime) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let prefix = format!("{profile}.");
    for item in entries.flatten() {
        let name = item.file_name();
        if let Some(task) = name
            .to_str()
            .and_then(|s| s.strip_prefix(&prefix))
            .and_then(|s| s.strip_suffix(".task"))
            && is_hex(task, 12)
            && !active.iter().any(|v| v == task)
            && item
                .path()
                .symlink_metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|stamp| started.duration_since(stamp).ok())
                .is_some_and(|age| age.as_secs() > 2 * crate::REQUEST_SECONDS)
            && read_private(&item.path()).is_ok_and(|value| is_hex(&value, 64))
            && fs::remove_file(item.path()).is_ok()
        {
            let _ = crate::cards::remove(dir, profile, Some(task));
        }
    }
}

fn uninstall_profiles(dir: &Path, names: impl IntoIterator<Item = String>) -> Result<()> {
    // The caller holds the installation lock, so no new host may acquire a
    // profile. A live host might have lost its socket. Refuse before removing
    // any other pairing or grant, regardless of directory iteration order.
    require_offline(dir)?;
    for name in names {
        if let Some(p) = name
            .strip_suffix(".lock")
            .or_else(|| name.strip_suffix(".key"))
            && is_hex(p, 12)
        {
            forget(dir, p)?;
            let _ = fs::remove_file(dir.join(format!("{p}.lock")));
        }
    }
    Ok(())
}

pub fn uninstall() -> Result<Value> {
    let dir = root()?;
    let guard = lock(&dir.join("install.lock"))?;
    let exe = dir.join("tabnip");
    installed(&exe)?;
    safe_executable(&exe)?;
    if !profiles(&dir)?.is_empty() {
        return Err("busy");
    }
    let names = fs::read_dir(&dir)
        .map_err(|_| "state_dir")?
        .flatten()
        .map(|item| item.file_name().to_string_lossy().into_owned());
    uninstall_profiles(&dir, names)?;
    crate::cards::uninstall(&dir)?;
    if let Some(link) = managed_link(&exe) {
        fs::remove_file(link).map_err(|_| "state_file")?;
    }
    fs::remove_file(manifest()?).map_err(|_| "registration")?;
    if safe_executable(&exe)? {
        fs::remove_file(exe).map_err(|_| "state_file")?;
    }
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
    fn registration_failure_restores_previous_executable() {
        let dir = env::temp_dir().join(random_hex(12).unwrap());
        private_dir(&dir).unwrap();
        let exe = dir.join("tabnip");
        let manifest = dir.join("missing").join("manifest.json");
        for present in [false, true] {
            if present {
                save_new(&exe, b"original", 0o700).unwrap();
            }
            assert!(commit_install(&exe, &manifest, b"new", "{}", present).is_err());
            assert_eq!(exe.exists(), present);
            if present {
                assert_eq!(fs::read(&exe).unwrap(), b"original");
                assert!(safe_executable(&exe).unwrap());
                fs::remove_file(&exe).unwrap();
            }
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn profile_lock_prevents_switch_even_without_socket() {
        let dir = env::temp_dir().join(random_hex(12).unwrap());
        private_dir(&dir).unwrap();
        let path = dir.join("123456789abc.lock");
        let guard = lock(&path).unwrap();
        assert_eq!(require_offline(&dir), Err("busy"));
        drop(guard);
        assert!(require_offline(&dir).is_ok());
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn uninstall_preflights_every_profile_before_forgetting_any() {
        let dir = env::temp_dir().join(random_hex(12).unwrap());
        private_dir(&dir).unwrap();
        let install = lock(&dir.join("install.lock")).unwrap();
        let [idle, live] = ["111111111111", "222222222222"];
        let proof = "a".repeat(64);
        let task = "333333333333";
        for p in [idle, live] {
            save_new(&dir.join(format!("{p}.key")), proof.as_bytes(), 0o600).unwrap();
            save_new(
                &dir.join(format!("{p}.{task}.task")),
                proof.as_bytes(),
                0o600,
            )
            .unwrap();
            drop(lock(&dir.join(format!("{p}.lock"))).unwrap());
        }
        let active = lock(&dir.join(format!("{live}.lock"))).unwrap();
        // The host is still alive after its socket disappeared. The idle
        // profile must survive a failed uninstall even when listed first.
        assert!(profiles(&dir).unwrap().is_empty());
        let names = || [format!("{idle}.lock"), format!("{live}.lock")];
        assert_eq!(uninstall_profiles(&dir, names()), Err("busy"));
        for p in [idle, live] {
            assert_eq!(
                read_private(&dir.join(format!("{p}.key"))),
                Ok(proof.clone())
            );
            assert_eq!(
                read_private(&dir.join(format!("{p}.{task}.task"))),
                Ok(proof.clone())
            );
        }
        drop(active);
        uninstall_profiles(&dir, names()).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        drop(install);
        fs::remove_file(dir.join("install.lock")).unwrap();
        fs::remove_dir(dir).unwrap();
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
