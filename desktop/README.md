# desktop — the Windows shell

The application lives in `../quotation.html` and `../assets`. Nothing in here reimplements any of
it; this folder only wraps it in a Windows program so that it runs at a real application address
where IndexedDB works, instead of as a `file://` page where the browser refuses it one.

```
package.json          the Tauri CLI and the three scripts below
dist/                 GENERATED — a copy of the app, made by ../make-desktop-dist.mjs
src-tauri/
  tauri.conf.json     window, icon, installer, content-security policy
  Cargo.toml          the Rust dependencies of the shell
  build.rs            re-stages dist/ whenever the real source changes
  src/main.rs         ~200 lines: two file dialogs and a self-check. No business logic.
  diag.js             the self-check that runs inside the packaged app (SSV_DIAG only)
  capabilities/       what the page is allowed to ask the shell for: the core, nothing else
  icons/              built from ../assets/ssv-logo.png with `tauri icon`
```

## Building

Needs [Node.js](https://nodejs.org), the [Rust toolchain](https://rustup.rs) and Visual Studio
Build Tools with the C++ workload (Windows needs the Microsoft linker).

```
npm install        once
npm run build      the program and the installer
npm run dev        run it without building an installer
npm run stage      refresh dist/ on its own
```

The installer lands in `src-tauri/target/release/bundle/nsis/`.

## The self-check

The packaged program can be asked to test itself and write down what it found:

```
set SSV_DIAG=C:\somewhere\report.json
set SSV_DIAG_OPTS={"import":true,"pdfDir":"C:\somewhere"}
"%LOCALAPPDATA%\SSV Quotations\ssv-quotations.exe"
```

It records the storage actually in use, the database name and version, the device identity, the
next number in each series, the record counts and a content fingerprint; and it can import the
archive, print the four templates to PDF, exercise the type-ahead, and create and save a document.
With `SSV_DIAG` unset — which is always, in normal use — none of it runs.

## Notes for whoever comes next

* `lto` is off in the release profile on purpose. With it on, the build fails with
  `can't find crate for 'tauri_macros'`, which is a long way from its cause.
* `webview2-com` and `windows` are pinned to the versions wry uses. A newer minor version resolves
  and then fails to compile.
* The Tauri CLI downloads NSIS on the first build. Behind a restrictive network, put
  `nsis-3.11.zip` into `%LOCALAPPDATA%\tauri\NSIS` yourself, contents at the top level.
* `dist/`, `node_modules/` and `src-tauri/target/` are all generated. None of them needs keeping.
