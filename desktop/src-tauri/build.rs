fn main() {
    // The frontend is bundled INTO the binary at compile time, so a stale desktop/dist
    // produces an executable running last week's application while the source on disk
    // looks right. That is a genuinely confusing failure — it cost an afternoon once —
    // so the staging step runs here, and cargo re-runs it whenever the real source
    // changes. `npm run build` also stages; this covers a bare `cargo build`.
    println!("cargo:rerun-if-changed=../../quotation.html");
    println!("cargo:rerun-if-changed=../../assets");
    println!("cargo:rerun-if-changed=../../make-desktop-dist.mjs");

    match std::process::Command::new("node")
        .arg("../../make-desktop-dist.mjs")
        .status()
    {
        Ok(s) if s.success() => {}
        // Node is not required to compile — the CLI stages before `tauri build` too —
        // but a failure has to be visible rather than silently shipping stale files.
        Ok(s) => println!("cargo:warning=staging the frontend failed ({s}); desktop/dist may be stale"),
        Err(e) => println!("cargo:warning=could not run node to stage the frontend ({e}); desktop/dist may be stale"),
    }

    tauri_build::build()
}
