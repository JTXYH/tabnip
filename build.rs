// Link the local, in-memory text recognizer into each architecture of the host.
// No OCR executable, model downloads or temporary image files at runtime.
use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=macos/TerminalOCR.m");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
        "aarch64" => "arm64",
        "x86_64" => "x86_64",
        _ => panic!("Unsupported macOS architecture"),
    };
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("TerminalOCR.o");
    let status = Command::new("/usr/bin/xcrun")
        .args([
            "--sdk",
            "macosx",
            "clang",
            "-arch",
            arch,
            "-mmacosx-version-min=13.0",
            "-Os",
            "-fobjc-arc",
            "-fvisibility=hidden",
            "-Wall",
            "-Werror",
            "-c",
            "macos/TerminalOCR.m",
            "-o",
        ])
        .arg(&out)
        .status()
        .expect("macOS SDK and clang required");
    assert!(status.success(), "Terminal OCR compilation failed");
    println!("cargo:rustc-link-arg={}", out.display());
    println!("cargo:rustc-link-lib=objc");
    for framework in ["Foundation", "CoreGraphics"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}
