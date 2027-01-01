//! Only the CLI receives local paths. Each acknowledged frame is bound to the
//! same task, view and action. The page selects files only on the final frame.
use crate::{Result, wire};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
    time::UNIX_EPOCH,
};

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
        // Keep one open file description. A renamed, replaced or edited
        // source must not cause a mixed stream to reach the selection frame.
        let fingerprint = |m: &std::fs::Metadata| {
            (
                m.dev(),
                m.ino(),
                m.len(),
                m.mtime(),
                m.mtime_nsec(),
                m.ctime(),
                m.ctime_nsec(),
            )
        };
        let mut remaining = meta.len();
        // Empty files also produce one frame so names and order are preserved.
        loop {
            let size = remaining.min(CHUNK as u64) as usize;
            file.read_exact(&mut buffer[..size]).map_err(|_| "file")?;
            if remaining == size as u64
                && (fingerprint(&file.metadata().map_err(|_| "file")?) != fingerprint(&meta)
                    || fingerprint(&std::fs::metadata(path).map_err(|_| "file")?)
                        != fingerprint(&meta))
            {
                return Err("file");
            }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, fs};

    #[test]
    fn a_same_size_replacement_cannot_reach_the_final_selection_frame() {
        let root = std::env::temp_dir().join(format!("tabnip-stream-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let path = root.join("example.dat");
        fs::write(&path, vec![0; CHUNK + 1]).unwrap();
        let frames = Cell::new(0);
        let result = stream(&[path.to_str().unwrap()], &mut json!({"args":{}}), |msg| {
            frames.set(frames.get() + 1);
            assert_eq!(msg["args"]["chunk"]["last"], false);
            fs::rename(&path, root.join("original")).unwrap();
            fs::write(&path, vec![1; CHUNK + 1]).unwrap();
            Ok(json!({"ok":true}))
        });
        fs::remove_dir_all(root).unwrap();
        assert_eq!(result, Err("file"));
        assert_eq!(frames.get(), 1);
    }
}
