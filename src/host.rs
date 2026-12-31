//! One native host per connected Chrome profile. Idle threads block on stdin
//! and accept(), never polling tabs or a clock.
use crate::{PROTOCOL, Result, VERSION, error, files, language, wire};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, Permissions},
    io::{self, Read},
    net::Shutdown,
    os::{
        fd::AsRawFd,
        unix::{
            fs::{FileTypeExt, PermissionsExt},
            net::{UnixListener, UnixStream},
        },
    },
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

#[cfg(target_os = "macos")]
pub fn verify_peer(stream: &UnixStream) -> Result<()> {
    let (mut user, mut group) = (0, 0);
    // SAFETY: the borrowed socket is live, both out parameters are initialized.
    let rc = unsafe { libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) };
    if rc != 0 || user != files::uid() {
        return Err("peer");
    }
    Ok(())
}

#[cfg(target_os = "linux")]
pub fn verify_peer(stream: &UnixStream) -> Result<()> {
    let mut info = libc::ucred {
        pid: 0,
        uid: 0,
        gid: 0,
    };
    let mut len = size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: info is live and len is the exact size of its storage.
    let rc = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            std::ptr::addr_of_mut!(info).cast(),
            &mut len,
        )
    };
    if rc != 0 || info.uid != files::uid() {
        return Err("peer");
    }
    Ok(())
}

struct Pair {
    key: PathBuf,
    proof: String,
    request: Option<String>,
    until: Instant,
    paired: bool,
}

impl Pair {
    fn new(dir: &Path, profile: &str, hello: &Value) -> Result<Self> {
        let key = dir.join(format!("{profile}.key"));
        let proof = hello["proof"]
            .as_str()
            .filter(|s| wire::is_hex(s, 64))
            .ok_or("proof")?;
        let paired = match files::read_private(&key) {
            Ok(saved) if saved == proof => true,
            Err("missing") => false,
            _ => return Err("pair_mismatch"),
        };
        // A new profile must be confirmed over this extension's native port.
        // Older paired clients can reconnect, but cannot start a new pairing.
        let request = if paired {
            None
        } else if hello["confirmPair"] == true {
            Some(wire::random_hex(16)?)
        } else {
            return Err("version");
        };
        Ok(Self {
            key,
            proof: proof.to_owned(),
            paired,
            request,
            until: Instant::now() + Duration::from_secs(120),
        })
    }

    fn confirm(&mut self, request: Option<&str>) -> Result<()> {
        if self.paired
            || self.request.is_none()
            || self.request.as_deref() != request
            || Instant::now() >= self.until
        {
            return Err("pair_expired");
        }
        files::save_new(&self.key, self.proof.as_bytes(), 0o600)?;
        self.paired = true;
        self.request = None;
        emit(&json!({"event":"paired","v":PROTOCOL}))
    }
}

fn emit(message: &Value) -> Result<()> {
    wire::send(&mut io::stdout().lock(), message)
}

// One request per socket. For long waits, blocking on the socket also tells
// us when the CLI exits. A reply wakes that read without polling or a timer loop.
struct Pending {
    answer: mpsc::Sender<Value>,
    wake: Option<UnixStream>,
    inspection: Option<Inspection>,
}
impl Pending {
    fn complete(self, value: Value) {
        let _ = self.answer.send(value);
        if let Some(socket) = self.wake {
            let _ = socket.shutdown(Shutdown::Read);
        }
    }
}

// Only a request waiting for an action result can lend its owner a read slot.
// Approval and handoff waits still count toward the ordinary client limit.
struct Inspection {
    task: String,
    grant: String,
    in_use: bool,
}

impl Inspection {
    fn for_request(msg: &Value) -> Option<Self> {
        let checking = match msg["op"].as_str()? {
            "expect" | "expectFrom" => true,
            "click" => msg["autoVerify"] == true,
            "upload" => {
                (msg["autoVerify"] == true || msg["args"]["expected"].is_object())
                    && msg["args"]["chunk"]["last"] == true
            }
            "batch" => msg["args"]["steps"].as_array()?.iter().any(|step| {
                step[0] == "expect" || (step[0] == "click" && msg["autoVerify"] == true)
            }),
            _ => false,
        };
        if !checking {
            return None;
        }
        Some(Self {
            task: msg["task"]
                .as_str()
                .filter(|v| wire::is_hex(v, 12))?
                .to_owned(),
            grant: msg["grant"]
                .as_str()
                .filter(|v| wire::is_hex(v, 64))?
                .to_owned(),
            in_use: false,
        })
    }
}

fn inspection_only(msg: &Value) -> bool {
    matches!(msg["op"].as_str(), Some("read" | "receipt" | "terminal"))
        || (msg["op"] == "batch"
            && msg["args"]["steps"]
                .as_array()
                .is_some_and(|steps| steps.len() == 1 && steps[0][0] == "read"))
}

// These readers never wait for an ordinary command. They can still serve
// control requests inline if the OS won't start another worker.
const CONTROL_RESERVE: usize = 4;

fn client_limit(msg: &Value) -> Option<usize> {
    // Chrome represents settings as JavaScript safe integers.
    let n = msg["maxClients"].as_u64().filter(|n| *n < (1 << 53))?;
    usize::try_from(n).ok()
}

// A reported descriptor limit can exceed the usable range on macOS.
// Probe the space needed for actual clients, never a user-supplied count.
// Each needs a socket and a temporary fd for its ID or a wakeup handle.
fn worker_available(socket: &UnixStream, active: usize) -> bool {
    const BASE: usize = 3 + 2; // stdio, profile lock and listener
    let needed = BASE + 2 * (active + 1 + CONTROL_RESERVE);
    let Ok(last) = libc::c_int::try_from(needed - 1) else {
        return false;
    };
    // SAFETY: the socket is live. F_DUPFD_CLOEXEC returns a separate fd,
    // which is closed immediately and never shared with a worker.
    unsafe {
        let fd = libc::fcntl(socket.as_raw_fd(), libc::F_DUPFD_CLOEXEC, last);
        if fd < 0 {
            return false;
        }
        libc::close(fd);
    }
    true
}

#[derive(Default)]
struct Clients {
    limit: usize,
    ordinary: usize,
    active: usize,
}

impl Clients {
    fn full(&self) -> bool {
        self.limit != 0 && self.ordinary >= self.limit
    }

    fn admit(&mut self, control: bool, worker: bool) -> Result<bool> {
        if !control {
            if !worker || self.full() {
                return Err("client_limit");
            }
            self.ordinary += 1;
        }
        self.active += 1;
        Ok(worker)
    }
}

struct Bridge {
    auth: Mutex<Pair>,
    cdp_click: bool,
    pending: Mutex<HashMap<String, Pending>>,
    clients: Mutex<Clients>,
}

struct Client {
    bridge: Arc<Bridge>,
    control: bool,
    inspection: Option<String>,
}
impl Drop for Client {
    fn drop(&mut self) {
        if let Ok(mut counts) = self.bridge.clients.lock() {
            counts.active -= 1;
            if !self.control && self.inspection.is_none() {
                counts.ordinary -= 1;
            }
        }
        if let Some(id) = &self.inspection
            && let Ok(mut pending) = self.bridge.pending.lock()
            && let Some(slot) = pending.get_mut(id).and_then(|p| p.inspection.as_mut())
        {
            slot.in_use = false;
        }
    }
}

fn reply(socket: &mut UnixStream, mut response: Value) {
    if response["code"].is_string() {
        response["hostLanguage"] = json!(language());
    }
    let _ = wire::send(socket, &response);
}

impl Bridge {
    fn reserve_inspection(&self, msg: &Value) -> Result<Option<String>> {
        let mut pending = self.pending.lock().map_err(|_| "lock")?;
        for (id, request) in pending.iter_mut() {
            if let Some(slot) = &mut request.inspection
                && msg["task"] == slot.task
                && msg["grant"] == slot.grant
                && !slot.in_use
            {
                slot.in_use = true;
                return Ok(Some(id.clone()));
            }
        }
        Ok(None)
    }

    fn request(self: &Arc<Self>, socket: &mut UnixStream) -> Result<Option<Value>> {
        verify_peer(socket)?;
        let timeout = Some(Duration::from_secs(3));
        socket.set_read_timeout(timeout).map_err(|_| "socket")?;
        socket.set_write_timeout(timeout).map_err(|_| "socket")?;
        let msg = wire::receive(socket, wire::LIMIT)?;
        if msg["v"] != PROTOCOL {
            return Err("version");
        }
        let op = msg["op"].as_str().ok_or("request")?;
        {
            let p = self.auth.lock().map_err(|_| "lock")?;
            if !p.paired || msg["auth"].as_str() != Some(&p.proof) {
                return Err("unpaired");
            }
        }
        if op == "ping" {
            return Ok(Some(
                json!({"ok":true,"code":"connected","hostVersion":VERSION,"protocol":PROTOCOL}),
            ));
        }
        // Only the extension on this native connection can declare support.
        // Reject the entire batch before an older worker can run any prefix.
        if !self.cdp_click
            && (op == "cdpClick"
                || (op == "batch"
                    && msg["args"]["steps"].as_array().is_some_and(|steps| {
                        steps.iter().any(|s| s[0] == "click" && s[2] == "cdp")
                    })))
        {
            return Err("version");
        }
        let control = match op {
            "status" | "cardTake" | "cardWatch" | "stop" | "finish" | "ack" | "cancel" => true,
            "start" | "activity" | "wait" | "read" | "receipt" | "open" | "click" | "cdpClick"
            | "hover" | "fill" | "enter" | "terminal" | "select" | "upload" | "scroll"
            | "batch" | "handoff" | "expect" | "expectFrom" => false,
            _ => return Err("request"),
        };
        let (worker, inspection) = {
            let mut clients = self.clients.lock().map_err(|_| "lock")?;
            let available = worker_available(socket, clients.active);
            // Inspections need a real worker. Never block the control readers.
            let inspection = if available && clients.full() && inspection_only(&msg) {
                self.reserve_inspection(&msg)?
            } else {
                None
            };
            (
                clients.admit(control || inspection.is_some(), available)?,
                inspection,
            )
        };
        let slot = Client {
            bridge: self.clone(),
            control,
            inspection,
        };
        if worker {
            // Transfer the socket only once a worker actually exists. On
            // failure the reader can still reply or run a control command.
            let (tx, rx) = mpsc::channel::<(UnixStream, Value, Client)>();
            if thread::Builder::new()
                .name("client".into())
                .spawn(move || {
                    if let Ok((mut stream, msg, slot)) = rx.recv() {
                        let result = slot.bridge.forward(&mut stream, msg).unwrap_or_else(error);
                        reply(&mut stream, result);
                    }
                })
                .is_ok()
                && let Ok(stream) = socket.try_clone()
            {
                tx.send((stream, msg, slot)).map_err(|_| "socket")?;
                return Ok(None);
            }
        }
        if control {
            return self.forward(socket, msg).map(Some);
        }
        Err("client_limit")
    }

    fn forward(&self, socket: &mut UnixStream, mut msg: Value) -> Result<Value> {
        let op = msg["op"].as_str().ok_or("request")?;
        let terminal = op == "terminal";
        let watch_disconnect = matches!(op, "wait" | "handoff" | "batch" | "expect" | "expectFrom")
            || (op == "click" && msg["autoVerify"] == true)
            || (op == "upload"
                && (msg["autoVerify"] == true || msg["args"]["expected"].is_object())
                && msg["args"]["chunk"]["last"] == true);
        let seconds = crate::request_seconds(op, &msg["args"]);
        let id = wire::random_hex(12)?;
        let obj = msg.as_object_mut().ok_or("request")?;
        obj.remove("auth");
        obj.remove("event");
        obj.insert("id".into(), Value::String(id.clone()));
        let (tx, rx) = mpsc::channel();
        let timeout = Duration::from_secs(seconds + 3);
        let wake = if watch_disconnect {
            socket
                .set_read_timeout(Some(timeout))
                .map_err(|_| "socket")?;
            Some(socket.try_clone().map_err(|_| "socket")?)
        } else {
            None
        };
        self.pending.lock().map_err(|_| "lock")?.insert(
            id.clone(),
            Pending {
                answer: tx,
                wake,
                inspection: Inspection::for_request(&msg),
            },
        );
        let result = emit(&msg).and_then(|_| {
            if !watch_disconnect {
                return rx.recv_timeout(timeout).map_err(|_| "timeout");
            }
            // EOF may be our wakeup, the user's Ctrl-C or a transport failure.
            // Only an already delivered reply authorizes continuation.
            let mut byte = [0_u8];
            let disconnected = loop {
                match socket.read(&mut byte) {
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
                        ) =>
                    {
                        break "timeout";
                    }
                    _ => break "disconnected",
                }
            };
            rx.try_recv().map_err(|_| {
                let _ = emit(&json!({"v":PROTOCOL,"event":"cancel_wait","id":id}));
                disconnected
            })
        });
        self.pending.lock().map_err(|_| "lock")?.remove(&id);
        let mut reply = result?;
        if terminal {
            return crate::terminal::project(reply);
        }
        if let Some(obj) = reply.as_object_mut() {
            obj.remove("terminalFrame");
            obj.remove("terminal");
        }
        Ok(reply)
    }

    fn listen(self: Arc<Self>, listener: Arc<UnixListener>) {
        for entry in listener.incoming() {
            let mut socket = match entry {
                Ok(socket) => socket,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            match self.request(&mut socket) {
                Ok(Some(value)) => reply(&mut socket, value),
                Err(code) => reply(&mut socket, error(code)),
                Ok(None) => {}
            }
        }
    }
}

// The settings page samples only this host. Never accept a caller-supplied
// process identifier or enumerate other processes.
#[cfg(target_os = "macos")]
fn usage() -> Option<(u64, i64)> {
    let mut task = std::mem::MaybeUninit::<libc::proc_taskinfo>::uninit();
    let size = size_of::<libc::proc_taskinfo>() as libc::c_int;
    // SAFETY: proc_pidinfo receives space for exactly one proc_taskinfo.
    let n = unsafe {
        libc::proc_pidinfo(
            std::process::id() as libc::pid_t,
            libc::PROC_PIDTASKINFO,
            0,
            task.as_mut_ptr().cast(),
            size,
        )
    };
    if n != size {
        return None;
    }
    let mut times = std::mem::MaybeUninit::<libc::rusage>::uninit();
    // SAFETY: the pointer is valid for one rusage, initialized on success.
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, times.as_mut_ptr()) } != 0 {
        return None;
    }
    // SAFETY: both calls above verified that the full structures were written.
    let (task, times) = unsafe { (task.assume_init(), times.assume_init()) };
    let micros = |time: libc::timeval| time.tv_sec * 1_000_000 + i64::from(time.tv_usec);
    Some((
        task.pti_resident_size,
        micros(times.ru_utime) + micros(times.ru_stime),
    ))
}

#[cfg(not(target_os = "macos"))]
fn usage() -> Option<(u64, i64)> {
    None
}

struct SocketFile(PathBuf);
impl Drop for SocketFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

// An explicit return from Chrome can arrive between CLI commands. Confirm
// only this profile's existing private grant. The driver consumes the same
// single-use ticket as a waiting CLI and rechecks the page before resuming.
fn return_receipt(dir: &Path, profile: &str, msg: &Value) -> Option<Value> {
    let task = msg["task"].as_str().filter(|s| wire::is_hex(s, 12))?;
    let ticket = msg["ticket"].as_str().filter(|s| wire::is_hex(s, 32))?;
    let grant = msg["grant"].as_str().filter(|s| wire::is_hex(s, 64))?;
    if files::read_private(&dir.join(format!("{profile}.{task}.task"))).ok()? != grant {
        return None;
    }
    Some(json!({
        "v": PROTOCOL, "op": "ack", "id": wire::random_hex(12).ok()?,
        "task": task, "grant": grant, "args": {"ticket": ticket}
    }))
}

pub fn run(client: &str) -> Result<()> {
    let dir = files::root()?;
    let mut input = io::stdin().lock();
    let hello = wire::receive(&mut input, 2048)?;
    if hello["v"] != PROTOCOL || hello["op"] != "hello" {
        emit(&json!({"event":"blocked","code":"version"}))?;
        return Err("version");
    }
    let p = hello["profile"].as_str().ok_or("profile")?;
    let path = files::socket(&dir, p)?;
    // Block maintenance from replacing the registration between verification
    // and publication of this profile's socket. Never wait for stdin under lock.
    let registration = files::registration_guard(&dir)?;
    files::verify_origin(&dir, client)?;
    let _profile = files::lock(&dir.join(format!("{p}.lock")))?;
    let pair = Pair::new(&dir, p, &hello).inspect_err(|code| {
        let _ = emit(&json!({"event":"blocked","code":code}));
    })?;
    let paired = pair.paired;
    let pair_request = pair.request.clone();
    if path
        .symlink_metadata()
        .is_ok_and(|s| s.file_type().is_socket())
    {
        fs::remove_file(&path).map_err(|_| "socket")?;
    }
    let listener = UnixListener::bind(&path).map_err(|_| "socket")?;
    let _cleanup = SocketFile(path.clone());
    fs::set_permissions(path, Permissions::from_mode(0o600)).map_err(|_| "socket")?;
    drop(registration);
    let state = Arc::new(Bridge {
        auth: Mutex::new(pair),
        cdp_click: hello["cdpClick"] == true,
        pending: Mutex::new(HashMap::new()),
        clients: Mutex::new(Clients {
            limit: client_limit(&hello).unwrap_or_default(),
            ..Clients::default()
        }),
    });
    let listener = Arc::new(listener);
    for _ in 0..CONTROL_RESERVE {
        let server = state.clone();
        let listener = listener.clone();
        thread::Builder::new()
            .name("admission".into())
            .spawn(move || server.listen(listener))
            .map_err(|_| "socket")?;
    }
    let started = Instant::now();
    emit(
        &json!({"event":"ready","v":PROTOCOL,"version":VERSION,"paired":paired,"pairRequest":pair_request,"language":language(),"metrics":true,"returnReceipt":true,"clientLimits":true}),
    )?;
    loop {
        let msg = wire::receive(&mut input, wire::LIMIT)?;
        // Deliberately absent from Bridge::request: neither a CLI command
        // nor a socket client can approve a new browser profile.
        if msg["v"] == PROTOCOL && msg["op"] == "confirmPair" {
            let mut pair = state.auth.lock().map_err(|_| "lock")?;
            if pair.paired {
                continue;
            }
            if let Err(code) = pair.confirm(msg["request"].as_str()) {
                emit(&json!({"event":"pair_failed","v":PROTOCOL,"code":code}))?;
            }
            continue;
        }
        if msg["v"] == PROTOCOL && msg["op"] == "limits" {
            if state.auth.lock().map_err(|_| "lock")?.paired
                && let Some(limit) = client_limit(&msg)
            {
                state.clients.lock().map_err(|_| "lock")?.limit = limit;
            }
            continue;
        }
        if msg["v"] == PROTOCOL && msg["op"] == "return" {
            if state.auth.lock().map_err(|_| "lock")?.paired
                && let Some(receipt) = return_receipt(&dir, p, &msg)
            {
                emit(&receipt)?;
            }
            continue;
        }
        if msg["v"] == PROTOCOL && msg["op"] == "metrics" {
            if state.auth.lock().map_err(|_| "lock")?.paired {
                let sample = usage();
                emit(&json!({
                    "event":"metrics", "v":PROTOCOL,
                    "rss":sample.map(|v| v.0), "cpuUs":sample.map(|v| v.1),
                    "elapsedMs":started.elapsed().as_millis() as u64,
                    "clients":state.clients.lock().map_err(|_| "lock")?.active,
                }))?;
            }
            continue;
        }
        let id = msg["id"].as_str().ok_or("request")?;
        if msg["v"] != PROTOCOL || !wire::is_hex(id, 24) || !msg["result"]["ok"].is_boolean() {
            return Err("request");
        }
        if let Some(tx) = state.pending.lock().map_err(|_| "lock")?.remove(id) {
            tx.complete(msg["result"].clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expired_pairing_request_does_not_persist_a_proof() {
        let dir = std::env::temp_dir().join(wire::random_hex(16).unwrap());
        std::fs::create_dir(&dir).unwrap();
        let mut pair = Pair::new(
            &dir,
            "aabbccddeeff",
            &json!({"proof":"a".repeat(64),"confirmPair":true}),
        )
        .unwrap();
        let request = pair.request.clone().unwrap();
        pair.until = Instant::now();
        assert_eq!(pair.confirm(Some(&request)), Err("pair_expired"));
        assert!(!pair.paired);
        assert!(!pair.key.exists());
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn ordinary_work_cannot_consume_control_capacity() {
        let mut clients = Clients {
            limit: 1,
            ..Clients::default()
        };
        assert_eq!(clients.admit(false, true), Ok(true));
        assert_eq!(clients.admit(false, true), Err("client_limit"));
        assert_eq!(clients.admit(true, true), Ok(true));
        clients.limit = 0;
        assert_eq!(clients.admit(false, true), Ok(true));
        assert_eq!(clients.admit(false, false), Err("client_limit"));
        // All regular workers are busy. Control can still run on a reader.
        assert_eq!(clients.admit(true, false), Ok(false));
        assert_eq!((clients.ordinary, clients.active), (2, 4));
    }
}
