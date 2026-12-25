use crate::Result;
use serde_json::Value;
use std::io::{Read, Write};

pub const LIMIT: usize = 256 * 1024;

// Native Messaging specifies native-endian 32-bit lengths. Reuse this framing
// on local sockets so a large length is rejected before allocating the body.
pub fn receive(reader: &mut impl Read, limit: usize) -> Result<Value> {
    let mut header = [0; 4];
    reader.read_exact(&mut header).map_err(|_| "disconnected")?;
    let n = u32::from_ne_bytes(header) as usize;
    if n == 0 || n > limit.min(LIMIT) {
        return Err("frame_size");
    }
    let mut payload = vec![0; n];
    reader.read_exact(&mut payload).map_err(|_| "truncated")?;
    let obj: Value = serde_json::from_slice(&payload).map_err(|_| "invalid_json")?;
    if !obj.is_object() {
        return Err("invalid_frame");
    }
    Ok(obj)
}

pub fn send(writer: &mut impl Write, obj: &Value) -> Result<()> {
    let payload = serde_json::to_vec(obj).map_err(|_| "invalid_json")?;
    if payload.len() > LIMIT {
        return Err("frame_size");
    }
    writer
        .write_all(&(payload.len() as u32).to_ne_bytes())
        .and_then(|_| writer.write_all(&payload))
        .and_then(|_| writer.flush())
        .map_err(|_| "disconnected")
}

pub fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|x| matches!(x, b'a'..=b'f' | b'0'..=b'9'))
}

pub fn random_hex(bytes: usize) -> Result<String> {
    let mut buf = vec![0; bytes];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut buf))
        .map_err(|_| "random")?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn framing_and_unicode() {
        let input = json!({"q":"中文 🚲"});
        let mut buf = Vec::new();
        send(&mut buf, &input).unwrap();
        send(&mut buf, &input).unwrap();
        let mut reader = buf.as_slice();
        assert_eq!(receive(&mut reader, LIMIT), Ok(input.clone()));
        assert_eq!(receive(&mut reader, LIMIT), Ok(input));
        assert_eq!(receive(&mut reader, LIMIT), Err("disconnected"));
    }

    #[test]
    fn malformed_and_excessive() {
        for len in [0u32, LIMIT as u32 + 1, u32::MAX] {
            assert_eq!(
                receive(&mut len.to_ne_bytes().as_slice(), LIMIT),
                Err("frame_size")
            );
        }
        for (text, err) in [
            ("null", "invalid_frame"),
            ("[]", "invalid_frame"),
            ("bad", "invalid_json"),
        ] {
            let mut buf = (text.len() as u32).to_ne_bytes().to_vec();
            buf.extend(text.as_bytes());
            assert_eq!(receive(&mut buf.as_slice(), LIMIT), Err(err));
        }
        assert_eq!(
            receive(&mut 1234u32.to_ne_bytes().as_slice(), LIMIT),
            Err("truncated")
        );
        assert_eq!(
            send(&mut vec![], &json!({"a":"x".repeat(LIMIT)})),
            Err("frame_size")
        );
    }

    #[test]
    fn strict_identifier() {
        assert!(is_hex("012345abcdef", 12));
        for id in ["../secrets", "ABCD", "zzzz", "F00a", "💻"] {
            assert!(!is_hex(id, 4));
        }
        assert_ne!(random_hex(32), random_hex(32));
    }
}
