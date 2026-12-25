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
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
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
    code: Option<String>,
    until: Instant,
    attempts: u8,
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
        let code = hello["code"]
            .as_str()
            .filter(|c| c.len() == 8 && c.bytes().all(|b| b.is_ascii_digit()))
            .map(str::to_owned);
        Ok(Self {
            key,
            proof: proof.to_owned(),
            paired,
            code,
            attempts: 0,
            until: Instant::now() + Duration::from_secs(120),
        })
    }

    fn enter(&mut self, code: Option<&str>) -> Result<Value> {
        if self.paired || self.code.is_none() || self.attempts >= 5 || Instant::now() >= self.until
        {
            return Err("pair_expired");
        }
        self.attempts += 1;
        if self.code.as_deref() != code {
            return Err("pair_code");
        }
        files::save_new(&self.key, self.proof.as_bytes(), 0o600)?;
        self.paired = true;
        self.code = None;
        emit(&json!({"event":"paired","v":PROTOCOL}))?;
        Ok(json!({"ok":true,"code":"paired"}))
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
}
impl Pending {
    fn complete(self, value: Value) {
        let _ = self.answer.send(value);
        if let Some(socket) = self.wake {
            let _ = socket.shutdown(Shutdown::Read);
        }
    }
}

struct Bridge {
    auth: Mutex<Pair>,
    pending: Mutex<HashMap<String, Pending>>,
    clients: AtomicUsize,
}

impl Bridge {
    fn request(&self, socket: &mut UnixStream) -> Result<Value> {
        verify_peer(socket)?;
        let timeout = Some(Duration::from_secs(3));
        socket.set_read_timeout(timeout).map_err(|_| "socket")?;
        socket.set_write_timeout(timeout).map_err(|_| "socket")?;
        let mut msg = wire::receive(socket, 16 * 1024)?;
        if msg["v"] != PROTOCOL {
            return Err("version");
        }
        let op = msg["op"].as_str().ok_or("request")?;
        {
            let mut p = self.auth.lock().map_err(|_| "lock")?;
            if op == "pair" {
                return p.enter(msg["code"].as_str());
            }
            if !p.paired || msg["auth"].as_str() != Some(&p.proof) {
                return Err("unpaired");
            }
        }
        if op == "ping" {
            return Ok(
                json!({"ok":true,"code":"connected","hostVersion":VERSION,"protocol":PROTOCOL}),
            );
        }
        if !matches!(
            op,
            "start"
                | "status"
                | "wait"
                | "ack"
                | "read"
                | "open"
                | "click"
                | "fill"
                | "select"
                | "scroll"
                | "batch"
                | "handoff"
                | "expect"
                | "finish"
                | "stop"
        ) {
            return Err("request");
        }
        let waiting = matches!(op, "wait" | "handoff");
        let watch_disconnect = waiting || matches!(op, "batch" | "expect");
        let seconds = if waiting {
            msg["args"]["seconds"].as_u64().unwrap_or(600).clamp(1, 600)
        } else if op == "batch" {
            40
        } else if op == "expect" {
            35
        } else {
            15
        };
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
        self.pending
            .lock()
            .map_err(|_| "lock")?
            .insert(id.clone(), Pending { answer: tx, wake });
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
        result
    }

    fn listen(self: Arc<Self>, listener: UnixListener) {
        const MAX_CLIENTS: usize = 12;
        for entry in listener.incoming() {
            let Ok(mut client) = entry else { break };
            if self.clients.fetch_add(1, Ordering::AcqRel) >= MAX_CLIENTS {
                self.clients.fetch_sub(1, Ordering::AcqRel);
                continue;
            }
            let state = self.clone();
            if thread::Builder::new()
                .name("client".into())
                .spawn(move || {
                    let mut response = state.request(&mut client).unwrap_or_else(error);
                    // Carry the already resolved profile language on localized
                    // replies. Short-lived CLI processes can skip a system query.
                    if response["code"].is_string() {
                        response["hostLanguage"] = json!(language());
                    }
                    let _ = wire::send(&mut client, &response);
                    state.clients.fetch_sub(1, Ordering::AcqRel);
                })
                .is_err()
            {
                self.clients.fetch_sub(1, Ordering::AcqRel);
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
        pending: Mutex::new(HashMap::new()),
        clients: AtomicUsize::new(0),
    });
    let server = state.clone();
    thread::spawn(move || server.listen(listener));
    let started = Instant::now();
    emit(
        &json!({"event":"ready","v":PROTOCOL,"version":VERSION,"paired":paired,"language":language(),"metrics":true}),
    )?;
    loop {
        let msg = wire::receive(&mut input, wire::LIMIT)?;
        if msg["v"] == PROTOCOL && msg["op"] == "metrics" {
            if state.auth.lock().map_err(|_| "lock")?.paired {
                let sample = usage();
                emit(&json!({
                    "event":"metrics", "v":PROTOCOL,
                    "rss":sample.map(|v| v.0), "cpuUs":sample.map(|v| v.1),
                    "elapsedMs":started.elapsed().as_millis() as u64,
                    "clients":state.clients.load(Ordering::Relaxed),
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
