//! Only the CLI receives local paths. Each acknowledged frame is bound to the
//! same task, view and action. The page selects files only on the final frame.
use crate::{Result, wire};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{fs::File, io::Read, os::unix::fs::OpenOptionsExt, path::Path, time::UNIX_EPOCH};

// Base64 needs four bytes for every three bytes. Leave space for the envelope.
const CHUNK: usize = (wire::LIMIT - 4096) / 4 * 3;

pub fn stream(
    paths: &[&str],
    message: &mut Value,
    send: impl Fn(&Value) -> Result<Value>,
) -> Result<Value> {
    let mut buffer = vec![0; CHUNK];
    let mut sequence = 0_u64;
    for (index, path) in paths.iter().enumerate() {
        let path = Path::new(path);
        let name = path.file_name().and_then(|s| s.to_str()).ok_or("file")?;
        // Avoid hanging on a FIFO when the selected path isn't a regular file.
        let mut file = File::options()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(path)
            .map_err(|_| "file")?;
        let meta = file.metadata().map_err(|_| "file")?;
        if !meta.is_file() {
            return Err("file");
        }
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64);
        let mut remaining = meta.len();
        // Empty files also produce one frame so names and order are preserved.
        loop {
            let size = remaining.min(CHUNK as u64) as usize;
            file.read_exact(&mut buffer[..size]).map_err(|_| "file")?;
            let last = remaining == size as u64 && index + 1 == paths.len();
            let mut chunk = json!({
                "sequence": sequence,
                "data": STANDARD.encode(&buffer[..size]),
                "last": last,
            });
            if remaining == meta.len() {
                chunk["file"] = json!({"name":name,"size":meta.len(),"modified":modified});
            }
            message["args"]["chunk"] = chunk;
            let reply = send(message)?;
            if reply["ok"] != true || last {
                return Ok(reply);
            }
            sequence += 1;
            remaining -= size as u64;
            if remaining == 0 {
                break;
            }
        }
    }
    Err("usage")
}
