// SSV Quotations — the Windows shell.
//
// This file is deliberately small. The application is the same HTML, CSS and JavaScript
// that quotation.html has always run; all this does is give it a window, a proper
// application origin so that IndexedDB works, and two native things a web page cannot do
// for itself:
//
//   save_backup   a real Save dialog, so a backup lands where the user puts it
//   open_backup   a real Open dialog for restoring one
//
// Plus a self-check (diag_*) which is NOT part of the application: it runs only when the
// SSV_DIAG environment variable names a file to write, and it exists so that what the
// packaged application does can be recorded from inside it rather than asserted.
//
// Nothing else native is exposed. There is no filesystem plugin on the page, no shell,
// no http client, no server, no network of any kind. Neither command below can touch a
// path the user has not chosen in a dialog.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/* ---------------------------------------------------------
   Backup and restore

   The web version downloads a blob and reads a file input, which is all a browser can
   do. In a desktop application the user expects the ordinary Save and Open dialogs, and
   a file they can put in Drive — so these two commands do that, and nothing else.

   Both open their dialog on a thread of their own. The blocking form is the readable
   one, and it must not run on the main thread: that is the thread drawing the window.
   --------------------------------------------------------- */
#[tauri::command]
async fn save_backup(app: tauri::AppHandle, name: String, contents: String)
    -> Result<Option<String>, String>
{
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    std::thread::spawn(move || {
        let picked = app.dialog()
            .file()
            .set_title("Save backup")
            .set_file_name(&name)
            .add_filter("Backup file", &["json"])
            .blocking_save_file();
        let _ = tx.blocking_send(picked);
    });

    let Some(file) = rx.recv().await.flatten() else { return Ok(None) };   // cancelled
    let path = file.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[derive(serde::Serialize)]
struct OpenedFile {
    name: String,
    contents: String,
}

#[tauri::command]
async fn open_backup(app: tauri::AppHandle) -> Result<Option<OpenedFile>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    std::thread::spawn(move || {
        let picked = app.dialog()
            .file()
            .set_title("Restore from backup")
            .add_filter("Backup file", &["json"])
            .blocking_pick_file();
        let _ = tx.blocking_send(picked);
    });

    let Some(file) = rx.recv().await.flatten() else { return Ok(None) };   // cancelled
    let path = file.into_path().map_err(|e| e.to_string())?;
    let contents = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "backup.json".into());
    Ok(Some(OpenedFile { name, contents }))
}

/* ---------------------------------------------------------
   The self-check

   Off unless SSV_DIAG names a file. It then drives the real application inside the real
   window — the same code path a person uses — and writes down what actually happened:
   which storage opened, the database name and version, the migration state, the device
   identity, the next invoice number, the record counts and the content fingerprint.

   It exists because "IndexedDB works in the desktop build" ought to be evidence rather
   than an assumption.
   --------------------------------------------------------- */
#[tauri::command]
fn diag_write(path: String, json: String) -> Result<(), String> {
    fs::write(path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn diag_exit(app: tauri::AppHandle) {
    app.exit(0);
}

/// Print the page exactly as it stands to an A4 PDF, using WebView2's own printer — the
/// same engine that draws it on screen. This is how the four templates are compared
/// against the browser's output, page for page and word for word.
#[cfg(windows)]
#[tauri::command]
async fn diag_pdf(window: tauri::WebviewWindow, path: String) -> Result<bool, String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_2, ICoreWebView2_7,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{Interface, HSTRING, PCWSTR};

    let (tx, mut rx) = tauri::async_runtime::channel::<Result<bool, String>>(1);
    let out = path.clone();

    window
        .with_webview(move |webview| unsafe {
            let done = tx.clone();
            let fail = |e: String| {
                let _ = tx.blocking_send(Err(e));
            };

            let core = match webview.controller().CoreWebView2() {
                Ok(c) => c,
                Err(e) => return fail(e.to_string()),
            };
            let core2: ICoreWebView2_2 = match core.cast() {
                Ok(c) => c,
                Err(e) => return fail(e.to_string()),
            };
            let env = match core2.Environment() {
                Ok(e) => e,
                Err(e) => return fail(e.to_string()),
            };
            let env6: ICoreWebView2Environment6 = match env.cast() {
                Ok(e) => e,
                Err(e) => return fail(e.to_string()),
            };
            let settings = match env6.CreatePrintSettings() {
                Ok(s) => s,
                Err(e) => return fail(e.to_string()),
            };
            /* A4 in inches, no printer margins, no header or footer: the page's own
               @page rules and .sheet padding decide the layout, exactly as they do in
               the browser. Backgrounds on, or the letterhead prints white. */
            let _ = settings.SetPageWidth(8.27);
            let _ = settings.SetPageHeight(11.69);
            let _ = settings.SetMarginTop(0.0);
            let _ = settings.SetMarginBottom(0.0);
            let _ = settings.SetMarginLeft(0.0);
            let _ = settings.SetMarginRight(0.0);
            let _ = settings.SetShouldPrintBackgrounds(true);
            let _ = settings.SetShouldPrintHeaderAndFooter(false);

            let core7: ICoreWebView2_7 = match core.cast() {
                Ok(c) => c,
                Err(e) => return fail(e.to_string()),
            };
            let file = HSTRING::from(out.as_str());
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |err, ok| {
                let _ = done.blocking_send(match err {
                    Ok(()) => Ok(ok),
                    Err(e) => Err(e.to_string()),
                });
                Ok(())
            }));
            if let Err(e) = core7.PrintToPdf(PCWSTR(file.as_ptr()), &settings, &handler) {
                let _ = tx.blocking_send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;

    rx.recv()
        .await
        .unwrap_or_else(|| Err("the printer never answered".into()))
}

#[cfg(not(windows))]
#[tauri::command]
async fn diag_pdf(_window: tauri::WebviewWindow, _path: String) -> Result<bool, String> {
    Err("printing to PDF is implemented for Windows only".into())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            save_backup,
            open_backup,
            diag_write,
            diag_exit,
            diag_pdf
        ])
        .setup(|app| {
            /* The application proper needs nothing from here. This only wakes the
               self-check, and only when it has been asked for. */
            if let Ok(target) = std::env::var("SSV_DIAG") {
                let window = app
                    .get_webview_window("main")
                    .ok_or("the main window is missing")?;
                /* Which steps to run, as JSON: {"import":true,"pdfDir":"…"}. Anything
                   unparseable means "just write the report". */
                let opts = std::env::var("SSV_DIAG_OPTS").unwrap_or_else(|_| "{}".into());
                let opts = match serde_json::from_str::<serde_json::Value>(&opts) {
                    Ok(v) => v.to_string(),
                    Err(_) => "{}".to_string(),
                };
                let script = include_str!("../diag.js")
                    .replace("__SSV_DIAG_TARGET__", &target.replace('\\', "\\\\"))
                    .replace("__SSV_DIAG_OPTIONS__", &opts);
                std::thread::spawn(move || {
                    /* The page boots asynchronously — it opens the store and may move a
                       database before it is ready. The script waits for that too; this
                       is only to let the window exist first. */
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let _ = window.eval(&script);
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("SSV Quotations could not start");
}
