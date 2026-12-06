use base64::Engine;
use chrono::{Datelike, Local, TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod caldav;
mod info_runner;
mod window_state;

pub(crate) fn resolve_data_dir(custom_dir: Option<String>) -> PathBuf {
    if let Some(dir) = custom_dir {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    dirs::document_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ShibaPlan")
}

fn resolve_log_file(custom_dir: Option<String>) -> PathBuf {
    resolve_data_dir(custom_dir)
        .join("logs")
        .join("shibaplan.log")
}

pub(crate) fn write_log_line(
    level: &str,
    source: &str,
    message: &str,
    detail: Option<&str>,
    custom_dir: Option<String>,
) {
    let log_path = resolve_log_file(custom_dir);
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    // Rotate log file if larger than 2 MB
    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > 2 * 1024 * 1024 {
            let backup = log_path.with_extension("log.old");
            let _ = fs::rename(&log_path, backup);
        }
    }

    let ts = Local::now().format("%Y-%m-%d %H:%M:%S");
    let mut line = format!("[{}] [{}] [{}] {}", ts, level.to_uppercase(), source, message);
    if let Some(d) = detail {
        let trimmed = d.trim();
        if !trimmed.is_empty() {
            line.push_str("\n  ");
            line.push_str(&trimmed.replace('\n', "\n  "));
        }
    }
    line.push('\n');

    if let Ok(mut file) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        let _ = file.write_all(line.as_bytes());
    }
}

#[tauri::command]
async fn append_app_log(level: String, source: String, message: String, detail: Option<String>, custom_dir: Option<String>) -> Result<(), String> {
    run_blocking(move || append_app_log_impl(level, source, message, detail, custom_dir)).await
}

fn append_app_log_impl(
    level: String,
    source: String,
    message: String,
    detail: Option<String>,
    custom_dir: Option<String>,
) -> Result<(), String> {
    write_log_line(&level, &source, &message, detail.as_deref(), custom_dir);
    Ok(())
}

#[tauri::command]
async fn read_app_logs(limit: Option<usize>, custom_dir: Option<String>) -> Result<String, String> {
    run_blocking(move || read_app_logs_impl(limit, custom_dir)).await
}

fn read_app_logs_impl(
    limit: Option<usize>,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let log_path = resolve_log_file(custom_dir);
    if !log_path.is_file() {
        return Ok(String::new());
    }
    let content = fs::read_to_string(&log_path).map_err(|e| format!("读取日志失败: {}", e))?;
    let max_lines = limit.unwrap_or(300).min(2000);
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() <= max_lines {
        Ok(content)
    } else {
        Ok(lines[lines.len() - max_lines..].join("\n"))
    }
}

#[tauri::command]
async fn clear_app_logs(custom_dir: Option<String>) -> Result<(), String> {
    run_blocking(move || clear_app_logs_impl(custom_dir)).await
}

fn clear_app_logs_impl(custom_dir: Option<String>) -> Result<(), String> {
    let log_path = resolve_log_file(custom_dir);
    if log_path.is_file() {
        fs::write(&log_path, "").map_err(|e| format!("清空日志失败: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
async fn get_log_file_path(custom_dir: Option<String>) -> Result<String, String> {
    run_blocking(move || get_log_file_path_impl(custom_dir)).await
}

fn get_log_file_path_impl(custom_dir: Option<String>) -> Result<String, String> {
    let log_path = resolve_log_file(custom_dir);
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    Ok(log_path.to_string_lossy().to_string())
}

#[tauri::command]
fn get_default_data_dir() -> String {
    resolve_data_dir(None).to_string_lossy().to_string()
}

#[tauri::command]
async fn load_workspace_data(custom_dir: Option<String>) -> Result<Option<String>, String> {
    run_blocking(move || load_workspace_data_impl(custom_dir)).await
}

fn load_workspace_data_impl(custom_dir: Option<String>) -> Result<Option<String>, String> {
    let dir = resolve_data_dir(custom_dir);
    let file_path = dir.join("shibaplan-data.json");
    if !file_path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&file_path)
        .map(Some)
        .map_err(|e| format!("读取数据失败: {}", e))
}

#[derive(Serialize)]
struct WorkspaceSnapshotInfo {
    name: String,
    date: String,
    size: u64,
    path: String,
}

fn save_daily_snapshot_if_needed(dir: &PathBuf, data_json: &str) {
    let backups_dir = dir.join("backups");
    if fs::create_dir_all(&backups_dir).is_err() {
        return;
    }
    let today = Local::now().format("%Y-%m-%d").to_string();
    let snap_path = backups_dir.join(format!("workspace-{}.json", today));
    // Write today's snapshot once per day (or if empty)
    if !snap_path.is_file() {
        let _ = fs::write(&snap_path, data_json);
    }
    // Prune older snapshots, retaining the latest 7
    if let Ok(rd) = fs::read_dir(&backups_dir) {
        let mut files: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("workspace-") && n.ends_with(".json"))
                    .unwrap_or(false)
            })
            .collect();
        files.sort();
        if files.len() > 7 {
            for old in &files[..files.len() - 7] {
                let _ = fs::remove_file(old);
            }
        }
    }
}

#[tauri::command]
async fn save_workspace_data(app: AppHandle, data_json: String, custom_dir: Option<String>) -> Result<String, String> {
    run_blocking(move || save_workspace_data_impl(app, data_json, custom_dir)).await
}

fn save_workspace_data_impl(
    app: AppHandle,
    data_json: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let dir = resolve_data_dir(custom_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {}", e))?;
    let file_path = dir.join("shibaplan-data.json");
    fs::write(&file_path, &data_json).map_err(|e| format!("保存数据失败: {}", e))?;
    save_daily_snapshot_if_needed(&dir, &data_json);
    let _ = app.emit("workspace-updated", &data_json);
    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
async fn list_workspace_snapshots(custom_dir: Option<String>) -> Result<Vec<WorkspaceSnapshotInfo>, String> {
    run_blocking(move || list_workspace_snapshots_impl(custom_dir)).await
}

fn list_workspace_snapshots_impl(
    custom_dir: Option<String>,
) -> Result<Vec<WorkspaceSnapshotInfo>, String> {
    let backups_dir = resolve_data_dir(custom_dir).join("backups");
    if !backups_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut items: Vec<WorkspaceSnapshotInfo> = Vec::new();
    if let Ok(rd) = fs::read_dir(&backups_dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with("workspace-") || !name.ends_with(".json") {
                continue;
            }
            let date = name
                .trim_start_matches("workspace-")
                .trim_end_matches(".json")
                .to_string();
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            items.push(WorkspaceSnapshotInfo {
                name,
                date,
                size,
                path: path.to_string_lossy().to_string(),
            });
        }
    }
    items.sort_by(|a, b| b.date.cmp(&a.date));
    Ok(items)
}

#[tauri::command]
async fn restore_workspace_snapshot(snapshot_path: String) -> Result<String, String> {
    run_blocking(move || restore_workspace_snapshot_impl(snapshot_path)).await
}

fn restore_workspace_snapshot_impl(snapshot_path: String) -> Result<String, String> {
    let p = PathBuf::from(snapshot_path.trim());
    if !p.is_file() {
        return Err("快照文件不存在".to_string());
    }
    fs::read_to_string(&p).map_err(|e| format!("读取快照失败: {}", e))
}

#[tauri::command]
async fn save_pasted_image(base64_data: String, ext: String, custom_dir: Option<String>) -> Result<String, String> {
    run_blocking(move || save_pasted_image_impl(base64_data, ext, custom_dir)).await
}

fn save_pasted_image_impl(
    base64_data: String,
    ext: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let dir = resolve_data_dir(custom_dir).join("assets");
    fs::create_dir_all(&dir).map_err(|e| format!("创建图片目录失败: {}", e))?;

    let clean_b64 = base64_data
        .split(',')
        .last()
        .unwrap_or(&base64_data)
        .trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64)
        .map_err(|e| format!("解析图片失败: {}", e))?;

    let timestamp = Local::now().format("%Y%m%d_%H%M%S_%3f");
    let safe_ext = ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();
    let final_ext = if safe_ext.is_empty() {
        "png".to_string()
    } else {
        safe_ext
    };
    let file_path = dir.join(format!("shot_{}.{}", timestamp, final_ext));
    fs::write(&file_path, bytes).map_err(|e| format!("写入图片失败: {}", e))?;
    Ok(file_path.to_string_lossy().to_string())
}

fn resolve_memo_image_file(src: &str, custom_dir: Option<String>) -> Result<PathBuf, String> {
    let trimmed = src
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim();
    if trimmed.is_empty() {
        return Err("图片路径为空".to_string());
    }

    let slash_norm = trimmed.replace('\\', "/");
    let asset_rel = slash_norm
        .strip_prefix("./assets/")
        .or_else(|| slash_norm.strip_prefix("assets/"));

    let path_buf = if let Some(rel_name) = asset_rel {
        let decoded = rel_name.replace("%20", " ");
        let clean_name = decoded.trim();
        if clean_name.is_empty()
            || clean_name.contains('/')
            || clean_name.contains('\\')
            || clean_name.contains("..")
        {
            return Err("非法的资源文件名".to_string());
        }
        resolve_data_dir(custom_dir).join("assets").join(clean_name)
    } else if let Some(rest) = trimmed.strip_prefix("file://") {
        let raw = if rest.starts_with('/') && rest.chars().nth(2) == Some(':') {
            &rest[1..]
        } else {
            rest
        };
        PathBuf::from(raw.replace("%20", " "))
    } else {
        let cand = PathBuf::from(trimmed);
        if cand.is_absolute() {
            cand
        } else {
            resolve_data_dir(custom_dir).join(cand)
        }
    };

    let meta = fs::metadata(&path_buf).map_err(|_| "图片文件不存在".to_string())?;
    if !meta.is_file() {
        return Err("图片文件不存在".to_string());
    }
    if meta.len() > 30_000_000 {
        return Err("图片文件过大".to_string());
    }

    let ext = path_buf
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "avif" | "ico"
    ) {
        return Err("不支持的图片格式".to_string());
    }

    Ok(path_buf)
}

#[tauri::command]
async fn resolve_memo_image_path(
    src: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let p = resolve_memo_image_file(&src, custom_dir)?;
        Ok(p.to_string_lossy().to_string())
    })
    .await
}

#[tauri::command]
async fn read_memo_image_data_url(
    src: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let p = resolve_memo_image_file(&src, custom_dir)?;
        let ext = p
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            "svg" => "image/svg+xml",
            "avif" => "image/avif",
            "ico" => "image/x-icon",
            _ => "application/octet-stream",
        };
        let bytes = fs::read(&p).map_err(|e| format!("读取图片失败: {}", e))?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    })
    .await
}

#[tauri::command]
async fn export_idea_markdown(filename: String, content: String, custom_dir: Option<String>) -> Result<String, String> {
    run_blocking(move || export_idea_markdown_impl(filename, content, custom_dir)).await
}

fn export_idea_markdown_impl(
    filename: String,
    content: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let dir = resolve_data_dir(custom_dir).join("ideas");
    fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {}", e))?;

    let safe_name: String = filename
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || ('\u{4e00}'..='\u{9fff}').contains(&c)
            {
                c
            } else {
                '_'
            }
        })
        .collect();
    let final_name = if safe_name.trim_matches('_').is_empty() {
        format!("idea_{}", Local::now().format("%Y%m%d_%H%M%S"))
    } else {
        safe_name
    };

    let file_path = dir.join(format!("{}.md", final_name));
    fs::write(&file_path, content).map_err(|e| format!("导出 Markdown 失败: {}", e))?;
    Ok(file_path.to_string_lossy().to_string())
}

fn toggle_capture(app: &AppHandle) {
    static CAPTURE_WINDOW_LOCK: Mutex<()> = Mutex::new(());
    let _guard = CAPTURE_WINDOW_LOCK.lock().unwrap_or_else(|e| e.into_inner());

    if let Some(win) = app.get_webview_window("capture") {
        let is_visible = win.is_visible().unwrap_or(false);
        if is_visible {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
            let _ = app.emit("capture-opened", ());
        }
        return;
    }

    if let Ok(win) = WebviewWindowBuilder::new(
        app,
        "capture",
        WebviewUrl::App("index.html?window=capture".into()),
    )
    .title("ShibaPlan Quick Capture")
    .inner_size(620.0, 340.0)
    .center()
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .build()
    {
        #[cfg(target_os = "windows")]
        attach_webview2_drop_path_resolver(&win);
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit("capture-opened", ());
    }
}

fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        #[cfg(target_os = "windows")]
        {
            // Briefly toggle always-on-top so Windows reliably brings a tray-hidden window to foreground
            let _ = win.set_always_on_top(true);
            let _ = win.set_always_on_top(false);
        }
        let _ = win.set_focus();
    }
}

#[derive(Serialize, Clone)]
struct OsDragDropPayload {
    kind: String,
    paths: Vec<String>,
    x: f64,
    y: f64,
}

#[derive(Serialize, Clone)]
struct PathInfo {
    path: String,
    name: String,
    is_dir: bool,
}

#[derive(Serialize, Clone)]
struct ResolvedDropPathsPayload {
    #[serde(rename = "requestId")]
    req_id: String,
    items: Vec<PathInfo>,
}

#[cfg(target_os = "windows")]
fn attach_webview2_drop_path_resolver(win: &tauri::WebviewWindow) {
    let win_for_emit = win.clone();
    let _ = win.with_webview(move |webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2File, ICoreWebView2FileSystemHandle,
            ICoreWebView2WebMessageReceivedEventArgs2,
        };
        use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
        use windows_core::{Interface, PWSTR};

        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let mut token = 0i64;
            let emit_win = win_for_emit.clone();
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                let mut json_pwstr = PWSTR::null();
                if args.WebMessageAsJson(&mut json_pwstr).is_err() {
                    return Ok(());
                }
                let json_str = take_pwstr(json_pwstr);
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&json_str) else {
                    return Ok(());
                };
                let Some(req_id) = val.get("__shibaResolvePaths").and_then(|v| v.as_str()) else {
                    return Ok(());
                };

                let mut items: Vec<PathInfo> = Vec::new();
                let mut obj_count = 0u32;
                if let Ok(args2) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>() {
                    if let Ok(collection) = args2.AdditionalObjects() {
                        if collection.Count(&mut obj_count).is_ok() {
                            for i in 0..obj_count {
                                if let Ok(obj) = collection.GetValueAtIndex(i) {
                                    let raw_path_opt = if let Ok(fs_handle) =
                                        obj.cast::<ICoreWebView2FileSystemHandle>()
                                    {
                                        let mut path_pwstr = PWSTR::null();
                                        if fs_handle.Path(&mut path_pwstr).is_ok() {
                                            Some(take_pwstr(path_pwstr))
                                        } else {
                                            None
                                        }
                                    } else if let Ok(file) = obj.cast::<ICoreWebView2File>() {
                                        let mut path_pwstr = PWSTR::null();
                                        if file.Path(&mut path_pwstr).is_ok() {
                                            Some(take_pwstr(path_pwstr))
                                        } else {
                                            None
                                        }
                                    } else {
                                        None
                                    };

                                    if let Some(raw_path) = raw_path_opt {
                                        if let Ok(info) = inspect_path_impl(raw_path) {
                                            items.push(info);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if items.is_empty() {
                    write_log_line(
                        "WARN",
                        "drop",
                        &format!(
                            "WebView2 drop path resolver returned 0 items (additionalObjects={})",
                            obj_count
                        ),
                        None,
                        None,
                    );
                }

                let _ = emit_win.emit(
                    "shiba-resolved-drop-paths",
                    ResolvedDropPathsPayload {
                        req_id: req_id.to_string(),
                        items,
                    },
                );
                Ok(())
            }));
            let _ = core.add_WebMessageReceived(&handler, &mut token);
        }
    });
}

#[derive(Serialize)]
struct FolderEntry {
    name: String,
    path: String,
    is_dir: bool,
}

#[derive(Serialize)]
struct ExplorerEntry {
    name: String,
    path: String,
    is_dir: bool,
    ext: String,
    size: u64,
    modified_ms: u64,
}

#[derive(Serialize, Deserialize, Clone)]
struct ArchiveScanEntry {
    name: String,
    path: String,
    root_path: String,
    relative_path: String,
    is_dir: bool,
    is_project: bool,
    ext: String,
    size: u64,
    modified_ms: u64,
    context_year: Option<i32>,
    context_month: Option<u32>,
    child_count: usize,
    thumbnail_path: Option<String>,
    #[serde(default)]
    real_date_ms: Option<u64>,
    /// Change signature of a project subtree (count / max mtime / total size of
    /// its indexed descendants). Used to skip re-analysis on incremental scans.
    #[serde(default)]
    sig: Option<u64>,
    /// Transient: analysis already filled in (reused from previous cache).
    #[serde(skip)]
    analyzed: bool,
}

#[derive(Serialize, Deserialize)]
struct ArchiveIndexCache {
    roots: Vec<String>,
    updated_at_ms: u64,
    entries: Vec<ArchiveScanEntry>,
}

/// Borrowed view used to write the cache without cloning every entry.
#[derive(Serialize)]
struct ArchiveIndexCacheRef<'a> {
    roots: &'a [String],
    updated_at_ms: u64,
    entries: &'a [ArchiveScanEntry],
}

fn is_preview_image_ext(ext: &str) -> bool {
    matches!(ext, "jpg" | "jpeg" | "png" | "webp" | "bmp" | "gif" | "svg" | "avif")
}

fn score_thumbnail_candidate(name: &str, ext: &str, size: u64, depth: usize) -> i32 {
    if !is_preview_image_ext(ext) || size < 1_024 || size > 15_000_000 {
        return -1;
    }
    let lower = name.to_lowercase();
    let mut score: i32 = match depth {
        0 => 40,
        1 => 25,
        _ => 10,
    };
    if matches!(ext, "jpg" | "jpeg" | "png" | "webp") {
        score += 15;
    }
    for kw in [
        "cover", "thumb", "preview", "final", "render", "poster", "logo", "main",
        "封面", "效果", "成品", "海报", "主图", "展示", "定稿", "终稿", "渲染",
    ] {
        if lower.contains(kw) {
            score += 80;
            break;
        }
    }
    if lower.starts_with("._") || lower.contains("backup") || lower.contains("tmp") {
        score -= 50;
    }
    score
}

fn deliverable_file_weight(name: &str, ext: &str) -> u32 {
    if name.starts_with("~$") || matches!(ext, "tmp" | "bak" | "lnk" | "ini" | "db" | "log") {
        return 0;
    }
    if matches!(
        ext,
        "psd" | "ai" | "cdr" | "indd" | "fig" | "sketch" | "xd" | "c4d" | "blend"
            | "stl" | "step" | "stp" | "dwg" | "dxf" | "obj" | "fbx" | "3dm" | "skp"
            | "prproj" | "aep" | "pptx" | "ppt" | "docx" | "doc" | "xlsx" | "xls"
            | "pdf" | "png" | "jpg" | "jpeg" | "webp" | "svg" | "tif" | "tiff"
            | "mp4" | "mov" | "avi" | "zip" | "rar" | "7z" | "ino" | "ts" | "tsx"
            | "js" | "py" | "rs" | "c" | "cpp" | "iss" | "ppam"
    ) {
        3
    } else {
        1
    }
}

/// Single combined walk of a project folder (depth <= 2, <= 200 entries) that
/// yields child count, best thumbnail candidate and inferred real date at once,
/// instead of reading the same directories three separate times.
fn analyze_project_dir(dir: &PathBuf) -> (usize, Option<String>, Option<u64>) {
    let mut best: Option<(i32, String)> = None;
    let mut buckets: HashMap<(i32, u32), (u32, u64)> = HashMap::new();
    let mut visited = 0usize;
    let mut child_count = 0usize;
    analyze_project_dir_inner(
        dir,
        0,
        &mut best,
        &mut buckets,
        &mut visited,
        &mut child_count,
    );
    let real_ms = buckets
        .into_iter()
        .max_by(|(k1, (w1, max1)), (k2, (w2, max2))| {
            w1.cmp(w2).then_with(|| k1.cmp(k2)).then_with(|| max1.cmp(max2))
        })
        .map(|(_, (_, latest_ms))| latest_ms);
    (child_count, best.map(|(_, p)| p), real_ms)
}

fn analyze_project_dir_inner(
    dir: &PathBuf,
    depth: usize,
    best: &mut Option<(i32, String)>,
    buckets: &mut HashMap<(i32, u32), (u32, u64)>,
    visited: &mut usize,
    child_count: &mut usize,
) {
    const MAX_VISITED: usize = 200;
    if depth > 2 || *visited > MAX_VISITED {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs: Vec<PathBuf> = Vec::new();
    for entry in read_dir.flatten() {
        if depth == 0 {
            *child_count += 1;
            if *child_count >= MAX_VISITED {
                break;
            }
        }
        *visited += 1;
        if *visited > MAX_VISITED {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if should_skip_archive_name(&name) || name == "__MACOSX" {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            if depth < 2 {
                subdirs.push(path);
            }
            continue;
        }
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        // Thumbnail candidate scoring
        let s = score_thumbnail_candidate(&name, &ext, meta.len(), depth);
        if s > 0 {
            let replace = match best {
                Some((cur, _)) => s > *cur,
                None => true,
            };
            if replace {
                *best = Some((s, path.to_string_lossy().to_string()));
            }
        }

        // Weighted month-cluster date inference
        let weight = deliverable_file_weight(&name, &ext);
        if weight == 0 {
            continue;
        }
        let Some(ms) = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
        else {
            continue;
        };
        if let Some(dt) = Local.timestamp_millis_opt(ms as i64).single() {
            let y = dt.year();
            if (1995..=2099).contains(&y) {
                let bucket = buckets.entry((y, dt.month())).or_insert((0, 0));
                bucket.0 += weight;
                if ms > bucket.1 {
                    bucket.1 = ms;
                }
            }
        }
    }
    for sub in subdirs {
        analyze_project_dir_inner(&sub, depth + 1, best, buckets, visited, child_count);
    }
}

/// Runs `analyze_project_dir` for every project entry using a small worker
/// pool. Disk / network-share latency dominates, so parallel IO gives a large
/// speedup on NAS or mapped drives.
fn analyze_projects_parallel(out: &mut [ArchiveScanEntry]) {
    use std::sync::atomic::{AtomicUsize, Ordering};

    let jobs: Vec<(usize, PathBuf)> = out
        .iter()
        .enumerate()
        .filter(|(_, e)| e.is_project && e.is_dir && !e.analyzed)
        .map(|(i, e)| (i, PathBuf::from(&e.path)))
        .collect();
    if jobs.is_empty() {
        return;
    }
    let workers = std::thread::available_parallelism()
        .map(|n| n.get() * 2)
        .unwrap_or(8)
        .clamp(2, 16)
        .min(jobs.len());
    let next = AtomicUsize::new(0);

    let results: Vec<(usize, (usize, Option<String>, Option<u64>))> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                s.spawn(|| {
                    let mut local = Vec::new();
                    loop {
                        let k = next.fetch_add(1, Ordering::Relaxed);
                        let Some((idx, path)) = jobs.get(k) else {
                            break;
                        };
                        local.push((*idx, analyze_project_dir(path)));
                    }
                    local
                })
            })
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap_or_default())
            .collect()
    });

    for (idx, (count, thumb, real_ms)) in results {
        let e = &mut out[idx];
        e.child_count = count;
        e.thumbnail_path = thumb;
        e.real_date_ms = real_ms;
    }
}

fn parse_pure_year_folder(name: &str) -> Option<i32> {
    let trimmed = name.trim().trim_start_matches('#').trim_end_matches('年').trim();
    if trimmed.len() == 4 && trimmed.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(y) = trimmed.parse::<i32>() {
            if (1990..=2099).contains(&y) {
                return Some(y);
            }
        }
    }
    None
}

fn parse_pure_month_folder(name: &str) -> Option<u32> {
    let trimmed = name.trim().trim_start_matches('#').trim();
    let stripped = trimmed
        .strip_suffix('月')
        .or_else(|| trimmed.strip_suffix("月份"))
        .unwrap_or(trimmed)
        .trim();
    if (1..=2).contains(&stripped.len()) && stripped.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(m) = stripped.parse::<u32>() {
            if (1..=12).contains(&m) {
                return Some(m);
            }
        }
    }
    // Also support YYYY-MM or YYYY.MM as month container
    if trimmed.len() == 7 {
        let bytes = trimmed.as_bytes();
        if (bytes[4] == b'-' || bytes[4] == b'.' || bytes[4] == b'_')
            && trimmed[0..4].chars().all(|c| c.is_ascii_digit())
            && trimmed[5..7].chars().all(|c| c.is_ascii_digit())
        {
            if let Ok(m) = trimmed[5..7].parse::<u32>() {
                if (1..=12).contains(&m) {
                    return Some(m);
                }
            }
        }
    }
    None
}

fn should_skip_archive_name(name: &str) -> bool {
    matches!(
        name,
        ".DS_Store"
            | "Thumbs.db"
            | "desktop.ini"
            | "$RECYCLE.BIN"
            | "System Volume Information"
            | ".git"
            | "node_modules"
            | ".svn"
            | "__pycache__"
    )
}

fn scan_archive_recursive(
    dir: &PathBuf,
    root: &PathBuf,
    root_str: &str,
    depth: usize,
    inside_project: bool,
    ctx_year: Option<i32>,
    ctx_month: Option<u32>,
    out: &mut Vec<ArchiveScanEntry>,
    max_entries: usize,
) {
    if out.len() >= max_entries || depth > 5 {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };

    let entries: Vec<fs::DirEntry> = read_dir.flatten().collect();

    // Network / NAS drives are latency-bound: walk the top organizational
    // levels (root children, year folders) in parallel, one thread per
    // subdirectory, then concatenate in the original order so each project
    // entry is still immediately followed by its descendants.
    if depth <= 1 && !inside_project && entries.len() > 1 {
        let chunks: Vec<Vec<ArchiveScanEntry>> = std::thread::scope(|s| {
            let handles: Vec<_> = entries
                .into_iter()
                .map(|entry| {
                    s.spawn(move || {
                        let mut local = Vec::new();
                        scan_archive_entry(
                            entry, root, root_str, depth, inside_project, ctx_year, ctx_month,
                            &mut local, max_entries,
                        );
                        local
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().unwrap_or_default())
                .collect()
        });
        for chunk in chunks {
            if out.len() >= max_entries {
                break;
            }
            out.extend(chunk);
        }
        out.truncate(max_entries);
        return;
    }

    for entry in entries {
        if out.len() >= max_entries {
            break;
        }
        scan_archive_entry(
            entry, root, root_str, depth, inside_project, ctx_year, ctx_month, out, max_entries,
        );
    }
}

#[allow(clippy::too_many_arguments)]
fn scan_archive_entry(
    entry: fs::DirEntry,
    root: &PathBuf,
    root_str: &str,
    depth: usize,
    inside_project: bool,
    ctx_year: Option<i32>,
    ctx_month: Option<u32>,
    out: &mut Vec<ArchiveScanEntry>,
    max_entries: usize,
) {
    let name = entry.file_name().to_string_lossy().to_string();
    if should_skip_archive_name(&name) {
        return;
    }
    let path = entry.path();
    let Ok(meta) = entry.metadata() else {
        return;
    };
    let is_dir = meta.is_dir();
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let relative_path = path
        .strip_prefix(root)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| name.clone());

    if is_dir {
        // Check if this folder is purely an organizational Year or Month container (when not yet inside a project)
        if !inside_project {
            if let Some(y) = parse_pure_year_folder(&name) {
                scan_archive_recursive(
                    &path,
                    root,
                    root_str,
                    depth + 1,
                    false,
                    Some(y),
                    None,
                    out,
                    max_entries,
                );
                return;
            }
            if let Some(m) = parse_pure_month_folder(&name) {
                let next_year = if name.len() == 7 {
                    name[0..4].parse::<i32>().ok().or(ctx_year)
                } else {
                    ctx_year
                };
                scan_archive_recursive(
                    &path,
                    root,
                    root_str,
                    depth + 1,
                    false,
                    next_year,
                    Some(m),
                    out,
                    max_entries,
                );
                return;
            }
        }

        let is_project = !inside_project;
        // Heavy per-project analysis (child count, thumbnail, real date) is
        // deferred to `analyze_projects_parallel` after the directory walk.
        let (child_count, thumbnail_path, real_date_ms) = (0, None, None);

        out.push(ArchiveScanEntry {
            name,
            path: path.to_string_lossy().to_string(),
            root_path: root_str.to_string(),
            relative_path,
            is_dir: true,
            is_project,
            ext: String::new(),
            size: 0,
            modified_ms,
            context_year: ctx_year,
            context_month: ctx_month,
            child_count,
            thumbnail_path,
            real_date_ms,
            sig: None,
            analyzed: false,
        });

        // Also index up to 2 levels inside each project for Everything-style instant file search
        if depth < 4 {
            scan_archive_recursive(
                &path,
                root,
                root_str,
                depth + 1,
                true,
                ctx_year,
                ctx_month,
                out,
                max_entries,
            );
        }
    } else {
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let path_str = path.to_string_lossy().to_string();
        let thumbnail_path = if is_preview_image_ext(&ext) && meta.len() <= 15_000_000 {
            Some(path_str.clone())
        } else {
            None
        };
        out.push(ArchiveScanEntry {
            name,
            path: path_str,
            root_path: root_str.to_string(),
            relative_path,
            is_dir: false,
            is_project: !inside_project,
            ext,
            size: meta.len(),
            modified_ms,
            context_year: ctx_year,
            context_month: ctx_month,
            child_count: 0,
            thumbnail_path,
            real_date_ms: if modified_ms > 0 { Some(modified_ms) } else { None },
            sig: None,
            analyzed: false,
        });
    }
}

// NOTE: In Tauri 2, synchronous (non-async) commands execute on the main
// thread, which blocks the window message loop and makes Windows mark the app
// as "Not Responding" during heavy disk IO. All filesystem-heavy commands
// below are therefore exposed as async wrappers that delegate to a blocking
// worker thread via `spawn_blocking`.
pub(crate) async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("后台任务执行失败: {}", e))?
}

#[tauri::command]
async fn scan_project_archive_roots(
    roots: Vec<String>,
    custom_dir: Option<String>,
    full: Option<bool>,
) -> Result<Vec<ArchiveScanEntry>, String> {
    run_blocking(move || {
        scan_project_archive_roots_impl(roots, custom_dir, full.unwrap_or(false))
    })
    .await
}

/// Computes a cheap change signature for each project from the entries that
/// the directory walk already collected (DFS order: a project dir entry is
/// immediately followed by its indexed descendants).
fn compute_project_signatures(out: &mut [ArchiveScanEntry]) {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let mut i = 0;
    while i < out.len() {
        if !(out[i].is_project && out[i].is_dir) {
            i += 1;
            continue;
        }
        let prefix_a = format!("{}\\", out[i].path);
        let prefix_b = format!("{}/", out[i].path);
        let mut count: u64 = 0;
        let mut max_mtime = out[i].modified_ms;
        let mut total_size: u64 = 0;
        let mut j = i + 1;
        while j < out.len() {
            let e = &out[j];
            if e.is_project || !(e.path.starts_with(&prefix_a) || e.path.starts_with(&prefix_b)) {
                break;
            }
            count += 1;
            max_mtime = max_mtime.max(e.modified_ms);
            total_size = total_size.wrapping_add(e.size);
            j += 1;
        }
        let mut h = DefaultHasher::new();
        (count, max_mtime, total_size, out[i].modified_ms).hash(&mut h);
        out[i].sig = Some(h.finish());
        i = j;
    }
}

/// Copies analysis results from the previous cache for projects whose
/// signature did not change. Returns how many projects were reused.
fn reuse_previous_analysis(out: &mut [ArchiveScanEntry], prev: &[ArchiveScanEntry]) -> usize {
    let prev_map: HashMap<&str, &ArchiveScanEntry> = prev
        .iter()
        .filter(|e| e.is_project && e.is_dir && e.sig.is_some())
        .map(|e| (e.path.as_str(), e))
        .collect();
    let mut reused = 0;
    for e in out.iter_mut().filter(|e| e.is_project && e.is_dir) {
        if let Some(p) = prev_map.get(e.path.as_str()) {
            if p.sig == e.sig {
                e.child_count = p.child_count;
                e.thumbnail_path = p.thumbnail_path.clone();
                e.real_date_ms = p.real_date_ms;
                e.analyzed = true;
                reused += 1;
            }
        }
    }
    reused
}

fn scan_project_archive_roots_impl(
    roots: Vec<String>,
    custom_dir: Option<String>,
    full: bool,
) -> Result<Vec<ArchiveScanEntry>, String> {
    let mut results: Vec<ArchiveScanEntry> = Vec::new();
    let max_entries = 18_000;
    let mut normalized_roots: Vec<String> = Vec::new();

    for raw_root in roots {
        let clean = raw_root.trim().trim_matches('"');
        if clean.is_empty() {
            continue;
        }
        normalized_roots.push(clean.to_string());
        let root_path = PathBuf::from(clean);
        if !root_path.is_dir() {
            continue;
        }
        let root_str = root_path.to_string_lossy().to_string();
        let root_name = root_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let initial_year = parse_pure_year_folder(&root_name);

        scan_archive_recursive(
            &root_path,
            &root_path,
            &root_str,
            0,
            false,
            initial_year,
            None,
            &mut results,
            max_entries,
        );
    }

    compute_project_signatures(&mut results);
    if !full {
        if let Ok(Some(prev)) = load_project_archive_cache_impl(custom_dir.clone()) {
            reuse_previous_analysis(&mut results, &prev.entries);
        }
    }
    analyze_projects_parallel(&mut results);

    // Persist index cache to disk for instant startup & Everything-style search
    let data_dir = resolve_data_dir(custom_dir);
    if fs::create_dir_all(&data_dir).is_ok() {
        let cache_file = data_dir.join("project_archive_cache.json");
        let updated_at_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let cache = ArchiveIndexCacheRef {
            roots: &normalized_roots,
            updated_at_ms,
            entries: &results,
        };
        // Write to a temp file then rename, so a crash never leaves a torn cache.
        let tmp_file = data_dir.join("project_archive_cache.json.tmp");
        if let Ok(file) = fs::File::create(&tmp_file) {
            let mut writer = std::io::BufWriter::new(file);
            if serde_json::to_writer(&mut writer, &cache).is_ok() && writer.flush().is_ok() {
                drop(writer);
                let _ = fs::rename(&tmp_file, &cache_file);
            }
        }
    }

    Ok(results)
}

#[tauri::command]
async fn load_project_archive_cache(
    custom_dir: Option<String>,
) -> Result<Option<ArchiveIndexCache>, String> {
    run_blocking(move || load_project_archive_cache_impl(custom_dir)).await
}

fn load_project_archive_cache_impl(
    custom_dir: Option<String>,
) -> Result<Option<ArchiveIndexCache>, String> {
    let cache_file = resolve_data_dir(custom_dir).join("project_archive_cache.json");
    if !cache_file.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&cache_file).map_err(|e| e.to_string())?;
    let parsed: ArchiveIndexCache = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    Ok(Some(parsed))
}

#[tauri::command]
async fn pick_folder_path(app: AppHandle) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择项目归档文件夹")
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("打开文件夹选择器失败: {}", e))?;

    Ok(picked.and_then(|fp| fp.into_path().ok()).map(|p| p.to_string_lossy().to_string()))
}

fn hash_thumb_key(path: &str, mtime_ms: u64) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    mtime_ms.hash(&mut h);
    format!("{:016x}", h.finish())
}

#[tauri::command]
async fn read_archive_thumbnail(
    path: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    run_blocking(move || read_archive_thumbnail_impl(path, custom_dir)).await
}

/// Returns a local *file path* for the thumbnail (original small image or a
/// disk-cached 360px JPEG). The frontend loads it through the asset protocol
/// (`convertFileSrc`), avoiding base64 inflation and IPC JSON overhead.
#[tauri::command]
async fn resolve_archive_thumbnail(
    path: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    run_blocking(move || resolve_archive_thumbnail_impl(path, custom_dir)).await
}

fn resolve_archive_thumbnail_impl(path: String, custom_dir: Option<String>) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    let meta = fs::metadata(&p).map_err(|_| "缩略图文件不存在".to_string())?;
    if !meta.is_file() {
        return Err("缩略图文件不存在".to_string());
    }
    if meta.len() > 20_000_000 {
        return Err("图片过大".to_string());
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if ext == "svg" || meta.len() <= 80_000 {
        return Ok(p.to_string_lossy().to_string());
    }
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let thumbs_dir = resolve_data_dir(custom_dir).join("thumbs");
    let cache_file = thumbs_dir.join(format!("{}.jpg", hash_thumb_key(path.trim(), mtime_ms)));
    if cache_file.is_file() {
        return Ok(cache_file.to_string_lossy().to_string());
    }
    if let Ok(img) = image::open(&p) {
        let thumb = img.thumbnail(360, 360);
        if fs::create_dir_all(&thumbs_dir).is_ok() {
            let tmp = cache_file.with_extension("jpg.tmp");
            if let Ok(file) = fs::File::create(&tmp) {
                let mut writer = std::io::BufWriter::new(file);
                let ok = thumb
                    .to_rgb8()
                    .write_to(&mut writer, image::ImageFormat::Jpeg)
                    .is_ok()
                    && writer.flush().is_ok();
                drop(writer);
                if ok && fs::rename(&tmp, &cache_file).is_ok() {
                    return Ok(cache_file.to_string_lossy().to_string());
                }
                let _ = fs::remove_file(&tmp);
            }
        }
    }
    // Decoding failed (e.g. unsupported variant): let the webview try the original.
    Ok(p.to_string_lossy().to_string())
}

fn read_archive_thumbnail_impl(path: String, custom_dir: Option<String>) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file() {
        return Err("缩略图文件不存在".to_string());
    }
    let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
    if meta.len() > 20_000_000 {
        return Err("图片过大".to_string());
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    // SVG and small images (< 80 KB) are already fast without transcoding
    if ext == "svg" || meta.len() <= 80_000 {
        let bytes = fs::read(&p).map_err(|e| e.to_string())?;
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            "svg" => "image/svg+xml",
            "avif" => "image/avif",
            _ => "application/octet-stream",
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(format!("data:{};base64,{}", mime, encoded));
    }

    // Disk-cached compressed 360px JPEG thumbnail for fast cold startup & low RAM
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let thumbs_dir = resolve_data_dir(custom_dir).join("thumbs");
    let cache_file = thumbs_dir.join(format!("{}.jpg", hash_thumb_key(path.trim(), mtime_ms)));

    if cache_file.is_file() {
        if let Ok(cached_bytes) = fs::read(&cache_file) {
            let encoded = base64::engine::general_purpose::STANDARD.encode(cached_bytes);
            return Ok(format!("data:image/jpeg;base64,{}", encoded));
        }
    }

    // Generate & save 360px JPEG thumbnail on first miss
    if let Ok(img) = image::open(&p) {
        let thumb = img.thumbnail(360, 360);
        let mut out_bytes: Vec<u8> = Vec::new();
        let mut cursor = std::io::Cursor::new(&mut out_bytes);
        if thumb
            .to_rgb8()
            .write_to(&mut cursor, image::ImageFormat::Jpeg)
            .is_ok()
        {
            if fs::create_dir_all(&thumbs_dir).is_ok() {
                let _ = fs::write(&cache_file, &out_bytes);
            }
            let encoded = base64::engine::general_purpose::STANDARD.encode(out_bytes);
            return Ok(format!("data:image/jpeg;base64,{}", encoded));
        }
    }

    // Fallback to raw bytes if image decoding fails (e.g. unsupported avif variant)
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", mime, encoded))
}

#[tauri::command]
async fn inspect_path(path: String) -> Result<PathInfo, String> {
    run_blocking(move || inspect_path_impl(path)).await
}

#[cfg(target_os = "windows")]
mod win_shell_icon {
    use base64::Engine;
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    const SHGFI_ICON: u32 = 0x000000100;
    const SHGFI_LARGEICON: u32 = 0x000000000;
    const SHGFI_USEFILEATTRIBUTES: u32 = 0x000000010;
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x00000010;
    const FILE_ATTRIBUTE_NORMAL: u32 = 0x00000080;
    const DIB_RGB_COLORS: u32 = 0;
    const BI_RGB: u32 = 0;

    #[repr(C)]
    struct ShFileInfoW {
        h_icon: isize,
        i_icon: i32,
        dw_attributes: u32,
        sz_display_name: [u16; 260],
        sz_type_name: [u16; 80],
    }

    #[repr(C)]
    struct IconInfo {
        f_icon: i32,
        x_hotspot: u32,
        y_hotspot: u32,
        hbm_mask: isize,
        hbm_color: isize,
    }

    #[repr(C)]
    struct Bitmap {
        bm_type: i32,
        bm_width: i32,
        bm_height: i32,
        bm_width_bytes: i32,
        bm_planes: u16,
        bm_bits_pixel: u16,
        bm_bits: *mut c_void,
    }

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct BitmapInfo {
        bmi_header: BitmapInfoHeader,
        bmi_colors: [u32; 1],
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHGetFileInfoW(
            psz_path: *const u16,
            dw_file_attributes: u32,
            psfi: *mut ShFileInfoW,
            cb_file_info: u32,
            u_flags: u32,
        ) -> usize;
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetIconInfo(h_icon: isize, piconinfo: *mut IconInfo) -> i32;
        fn DestroyIcon(h_icon: isize) -> i32;
        fn GetDC(hwnd: isize) -> isize;
        fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn GetObjectW(h: isize, c: i32, pv: *mut c_void) -> i32;
        fn GetDIBits(
            hdc: isize,
            hbm: isize,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
        fn DeleteObject(ho: isize) -> i32;
    }

    pub fn extract_icon_png_data_url(raw_path: &str, is_dir: bool) -> Option<String> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return None;
        }
        let path_obj = Path::new(trimmed);
        let exists = path_obj.exists();
        let wide: Vec<u16> = std::ffi::OsStr::new(trimmed)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let mut shfi: ShFileInfoW = unsafe { std::mem::zeroed() };
        let attrs = if is_dir {
            FILE_ATTRIBUTE_DIRECTORY
        } else {
            FILE_ATTRIBUTE_NORMAL
        };
        let flags = if exists {
            SHGFI_ICON | SHGFI_LARGEICON
        } else {
            SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES
        };

        let res = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                attrs,
                &mut shfi,
                std::mem::size_of::<ShFileInfoW>() as u32,
                flags,
            )
        };
        if res == 0 || shfi.h_icon == 0 {
            return None;
        }
        let h_icon = shfi.h_icon;

        let png_result = unsafe { hicon_to_png_data_url(h_icon) };
        unsafe {
            DestroyIcon(h_icon);
        }
        png_result
    }

    unsafe fn hicon_to_png_data_url(h_icon: isize) -> Option<String> {
        let mut icon_info: IconInfo = std::mem::zeroed();
        if GetIconInfo(h_icon, &mut icon_info) == 0 {
            return None;
        }

        let out = (|| -> Option<String> {
            let hbm_color = icon_info.hbm_color;
            let hbm_mask = icon_info.hbm_mask;
            let target_bm = if hbm_color != 0 { hbm_color } else { hbm_mask };
            if target_bm == 0 {
                return None;
            }

            let mut bm: Bitmap = std::mem::zeroed();
            if GetObjectW(
                target_bm,
                std::mem::size_of::<Bitmap>() as i32,
                (&mut bm as *mut Bitmap) as *mut c_void,
            ) == 0
            {
                return None;
            }

            let w = bm.bm_width.clamp(1, 256) as u32;
            let h = (if hbm_color != 0 {
                bm.bm_height
            } else {
                bm.bm_height / 2
            })
            .clamp(1, 256) as u32;

            let hdc = GetDC(0);
            if hdc == 0 {
                return None;
            }

            let mut bmi = BitmapInfo {
                bmi_header: BitmapInfoHeader {
                    bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                    bi_width: w as i32,
                    bi_height: -(h as i32), // top-down DIB
                    bi_planes: 1,
                    bi_bit_count: 32,
                    bi_compression: BI_RGB,
                    bi_size_image: 0,
                    bi_x_pels_per_meter: 0,
                    bi_y_pels_per_meter: 0,
                    bi_clr_used: 0,
                    bi_clr_important: 0,
                },
                bmi_colors: [0],
            };

            let mut bgra = vec![0u8; (w * h * 4) as usize];
            let got = GetDIBits(
                hdc,
                target_bm,
                0,
                h,
                bgra.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );

            // Check if alpha channel is all-zero (legacy icon using hbmMask)
            let has_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
            let mut mask_bgra: Option<Vec<u8>> = None;
            if !has_alpha && hbm_mask != 0 && hbm_color != 0 {
                let mut m_buf = vec![0u8; (w * h * 4) as usize];
                let mut m_bmi = bmi;
                if GetDIBits(
                    hdc,
                    hbm_mask,
                    0,
                    h,
                    m_buf.as_mut_ptr() as *mut c_void,
                    &mut m_bmi,
                    DIB_RGB_COLORS,
                ) > 0
                {
                    mask_bgra = Some(m_buf);
                }
            }

            ReleaseDC(0, hdc);
            if got == 0 {
                return None;
            }

            let mut rgba = vec![0u8; (w * h * 4) as usize];
            for i in 0..(w * h) as usize {
                let idx = i * 4;
                rgba[idx] = bgra[idx + 2]; // R
                rgba[idx + 1] = bgra[idx + 1]; // G
                rgba[idx + 2] = bgra[idx]; // B
                rgba[idx + 3] = if has_alpha {
                    bgra[idx + 3]
                } else if let Some(ref m) = mask_bgra {
                    if m[idx] == 0 { 255 } else { 0 }
                } else {
                    255
                };
            }

            let img = image::RgbaImage::from_raw(w, h, rgba)?;
            let mut png_bytes: Vec<u8> = Vec::new();
            let mut cursor = std::io::Cursor::new(&mut png_bytes);
            img.write_to(&mut cursor, image::ImageFormat::Png).ok()?;
            let encoded = base64::engine::general_purpose::STANDARD.encode(png_bytes);
            Some(format!("data:image/png;base64,{}", encoded))
        })();

        if icon_info.hbm_color != 0 {
            DeleteObject(icon_info.hbm_color);
        }
        if icon_info.hbm_mask != 0 {
            DeleteObject(icon_info.hbm_mask);
        }
        out
    }
}

#[tauri::command]
async fn get_file_icon_data_url(path: String, is_dir: bool) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        return run_blocking(move || Ok(win_shell_icon::extract_icon_png_data_url(&path, is_dir)))
            .await;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, is_dir);
        Ok(None)
    }
}

fn inspect_path_impl(path: String) -> Result<PathInfo, String> {
    let clean = path.trim().trim_matches('"');
    let p = PathBuf::from(clean);
    if !p.exists() {
        return Err("路径不存在".to_string());
    }
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| clean.to_string());
    Ok(PathInfo {
        path: p.to_string_lossy().to_string(),
        name,
        is_dir: p.is_dir(),
    })
}

#[tauri::command]
async fn list_folder_entries(folder_path: String) -> Result<Vec<FolderEntry>, String> {
    run_blocking(move || list_folder_entries_impl(folder_path)).await
}

fn list_folder_entries_impl(folder_path: String) -> Result<Vec<FolderEntry>, String> {
    let p = PathBuf::from(folder_path.trim());
    if !p.is_dir() {
        return Err("不是有效的文件夹路径".to_string());
    }
    let read_dir = fs::read_dir(&p).map_err(|e| format!("读取文件夹失败: {}", e))?;
    let mut entries: Vec<FolderEntry> = Vec::new();

    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".DS_Store" || name == "Thumbs.db" || name == "desktop.ini" {
            continue;
        }
        let path = entry.path();
        let is_dir = path.is_dir();
        entries.push(FolderEntry {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(80);
    Ok(entries)
}

#[tauri::command]
async fn list_project_explorer_entries(
    folder_path: String,
) -> Result<Vec<ExplorerEntry>, String> {
    run_blocking(move || list_project_explorer_entries_impl(folder_path)).await
}

fn list_project_explorer_entries_impl(folder_path: String) -> Result<Vec<ExplorerEntry>, String> {
    let p = PathBuf::from(folder_path.trim());
    if !p.is_dir() {
        return Err("不是有效的文件夹路径".to_string());
    }
    let read_dir = fs::read_dir(&p).map_err(|e| format!("读取目录失败: {}", e))?;
    let mut entries: Vec<ExplorerEntry> = Vec::new();

    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if should_skip_archive_name(&name) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let is_dir = meta.is_dir();
        let ext = if is_dir {
            String::new()
        } else {
            path.extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default()
        };
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        entries.push(ExplorerEntry {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir,
            ext,
            size: if is_dir { 0 } else { meta.len() },
            modified_ms,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(300);
    Ok(entries)
}

#[tauri::command]
async fn read_file_text_preview(path: String) -> Result<String, String> {
    run_blocking(move || read_file_text_preview_impl(path)).await
}

fn read_file_text_preview_impl(path: String) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file() {
        return Err("文件不存在".to_string());
    }
    let mut file = fs::File::open(&p).map_err(|e| format!("打开文件失败: {}", e))?;
    let mut buf = vec![0u8; 128 * 1024];
    let n = file.read(&mut buf).map_err(|e| format!("读取文件失败: {}", e))?;
    buf.truncate(n);
    Ok(String::from_utf8_lossy(&buf).to_string())
}

#[cfg(target_os = "windows")]
mod win_seer {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    const WM_COPYDATA: u32 = 0x004A;
    const SEER_INVOKE_W32: usize = 5000;

    #[repr(C)]
    struct CopyDataStruct {
        dw_data: usize,
        cb_data: u32,
        lp_data: *const c_void,
    }

    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(lp_class_name: *const u16, lp_window_name: *const u16) -> isize;
        fn SendMessageTimeoutW(
            hwnd: isize,
            msg: u32,
            wparam: usize,
            lparam: isize,
            flags: u32,
            timeout_ms: u32,
            result: *mut usize,
        ) -> isize;
    }

    /// Official Seer third-party integration protocol (1218.io):
    /// FindWindowW("SeerWindowClass") + SendMessageW(WM_COPYDATA, dwData = 5000 / SEER_INVOKE_W32)
    pub fn invoke_seer_w32(path: &Path) -> bool {
        let class_name: Vec<u16> = "SeerWindowClass"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        let hwnd = unsafe { FindWindowW(class_name.as_ptr(), std::ptr::null()) };
        if hwnd == 0 {
            return false;
        }

        let wide_path: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let cds = CopyDataStruct {
            dw_data: SEER_INVOKE_W32,
            cb_data: (wide_path.len() * std::mem::size_of::<u16>()) as u32,
            lp_data: wide_path.as_ptr() as *const c_void,
        };

        // SMTO_ABORTIFHUNG (0x0002): never block if Seer's UI thread is hung.
        const SMTO_ABORTIFHUNG: u32 = 0x0002;
        let mut _result: usize = 0;
        let ok = unsafe {
            SendMessageTimeoutW(
                hwnd,
                WM_COPYDATA,
                0,
                (&cds as *const CopyDataStruct) as isize,
                SMTO_ABORTIFHUNG,
                1500,
                &mut _result,
            )
        };
        ok != 0
    }
}

#[tauri::command]
async fn trigger_seer_preview(target_path: String) -> Result<String, String> {
    run_blocking(move || trigger_seer_preview_impl(target_path)).await
}

fn trigger_seer_preview_impl(target_path: String) -> Result<String, String> {
    let p = PathBuf::from(target_path.trim());
    if !p.exists() {
        return Err("目标路径不存在".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        // 1. Official Seer Win32 IPC protocol: FindWindowW("SeerWindowClass") + WM_COPYDATA (dwData = 5000)
        if win_seer::invoke_seer_w32(&p) {
            return Ok("seer".to_string());
        }

        // 2. Fallback: QuickLook CLI if installed
        let mut ql_candidates: Vec<PathBuf> = Vec::new();
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            ql_candidates.push(
                PathBuf::from(&local_app)
                    .join("Programs")
                    .join("QuickLook")
                    .join("QuickLook.exe"),
            );
        }
        if let Ok(prog_files) = std::env::var("ProgramFiles") {
            ql_candidates.push(
                PathBuf::from(&prog_files)
                    .join("QuickLook")
                    .join("QuickLook.exe"),
            );
        }
        for exe in ql_candidates {
            if exe.is_file() && Command::new(&exe).arg(&p).spawn().is_ok() {
                return Ok("quicklook".to_string());
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if Command::new("qlmanage")
            .args(["-p", &p.to_string_lossy()])
            .spawn()
            .is_ok()
        {
            return Ok("quicklook".to_string());
        }
    }

    Ok("builtin".to_string())
}

#[tauri::command]
async fn reveal_path_in_os(target_path: String) -> Result<(), String> {
    run_blocking(move || reveal_path_in_os_impl(target_path)).await
}

fn reveal_path_in_os_impl(target_path: String) -> Result<(), String> {
    let p = PathBuf::from(target_path.trim());
    if !p.exists() {
        return Err("目标路径不存在".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", p.to_string_lossy()))
            .spawn()
            .map_err(|e| format!("定位文件失败: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &p.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("定位文件失败: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = p.parent().unwrap_or(&p);
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| format!("打开目录失败: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
async fn open_path_in_os(target_path: String) -> Result<(), String> {
    run_blocking(move || open_path_in_os_impl(target_path)).await
}

fn open_path_in_os_impl(target_path: String) -> Result<(), String> {
    let trimmed = target_path.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        #[cfg(target_os = "windows")]
        {
            Command::new("cmd")
                .args(["/C", "start", "", trimmed])
                .spawn()
                .map_err(|e| format!("打开链接失败: {}", e))?;
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("open")
                .arg(trimmed)
                .spawn()
                .map_err(|e| format!("打开链接失败: {}", e))?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("xdg-open")
                .arg(trimmed)
                .spawn()
                .map_err(|e| format!("打开链接失败: {}", e))?;
        }
        return Ok(());
    }

    let p = PathBuf::from(trimmed);
    if !p.exists() {
        return Err("目标路径不存在".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        if p.is_dir() {
            Command::new("explorer")
                .arg(&p)
                .spawn()
                .map_err(|e| format!("打开文件夹失败: {}", e))?;
        } else {
            Command::new("cmd")
                .args(["/C", "start", "", &p.to_string_lossy()])
                .spawn()
                .map_err(|e| format!("打开文件失败: {}", e))?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("打开失败: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("打开失败: {}", e))?;
    }

    Ok(())
}

#[derive(Serialize, Clone)]
struct LanInterface {
    name: String,
    ip: String,
}

#[derive(Serialize, Clone)]
struct LanServerInfo {
    running: bool,
    ip: String,
    port: u16,
    url: String,
    interfaces: Vec<LanInterface>,
}

fn is_valid_lan_ipv4(ip: &str) -> bool {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    let nums: Vec<u8> = match parts.iter().map(|p| p.parse::<u8>()).collect() {
        Ok(v) => v,
        Err(_) => return false,
    };
    if nums[0] == 127 || (nums[0] == 169 && nums[1] == 254) || nums[0] == 0 {
        return false;
    }
    true
}

fn list_lan_interfaces() -> Vec<LanInterface> {
    let mut list: Vec<LanInterface> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        // Use PowerShell Get-NetIPAddress for clean UTF-8 adapter names + IPv4 without console flash
        if let Ok(output) = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-Command",
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { \"$($_.InterfaceAlias)|$($_.IPAddress)\" }",
            ])
            .output()
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                for line in text.lines() {
                    if let Some((name, ip)) = line.trim().split_once('|') {
                        let clean_ip = ip.trim().to_string();
                        let clean_name = name.trim().to_string();
                        if is_valid_lan_ipv4(&clean_ip) && seen.insert(clean_ip.clone()) {
                            list.push(LanInterface {
                                name: if clean_name.is_empty() {
                                    "网络适配器".to_string()
                                } else {
                                    clean_name
                                },
                                ip: clean_ip,
                            });
                        }
                    }
                }
            }
        }
    }

    let primary = detect_lan_ip();
    if is_valid_lan_ipv4(&primary) && seen.insert(primary.clone()) {
        list.insert(
            0,
            LanInterface {
                name: "默认网卡".to_string(),
                ip: primary.clone(),
            },
        );
    }

    // Sort primary detected IP first, then non-virtual LAN IPs (192.168 / 10.x) ahead of virtual 172.x
    list.sort_by(|a, b| {
        let score = |iface: &LanInterface| -> i32 {
            let mut s = 0;
            if iface.ip == primary {
                s += 100;
            }
            let low = iface.name.to_lowercase();
            if low.contains("wlan") || low.contains("wi-fi") || low.contains("以太网") || low.contains("ethernet") {
                s += 40;
            }
            if low.contains("vethernet") || low.contains("wsl") || low.contains("docker") || low.contains("vmware") || low.contains("hyper-v") {
                s -= 50;
            }
            if iface.ip.starts_with("192.168.") || iface.ip.starts_with("10.") {
                s += 20;
            }
            s
        };
        score(b).cmp(&score(a))
    });

    if list.is_empty() {
        list.push(LanInterface {
            name: "本机".to_string(),
            ip: primary,
        });
    }
    list
}

struct LanServerState {
    running: Arc<AtomicBool>,
    port: Mutex<u16>,
    custom_dir: Mutex<Option<String>>,
}

impl Default for LanServerState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            port: Mutex::new(18420),
            custom_dir: Mutex::new(None),
        }
    }
}

pub(crate) fn detect_lan_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

fn guess_mime(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") || path.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".jpg") || path.ends_with(".jpeg") {
        "image/jpeg"
    } else if path.ends_with(".webp") {
        "image/webp"
    } else if path.ends_with(".gif") {
        "image/gif"
    } else if path.ends_with(".bmp") {
        "image/bmp"
    } else if path.ends_with(".avif") {
        "image/avif"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else if path.ends_with(".woff") {
        "font/woff"
    } else if path.ends_with(".yaml") || path.ends_with(".yml") {
        "text/yaml; charset=utf-8"
    } else if path.ends_with(".ico") {
        "image/x-icon"
    } else if path.ends_with(".json") {
        "application/json; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

fn send_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_lan_client(mut stream: TcpStream, app: AppHandle, custom_dir: Option<String>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut header_end = None;
    let mut content_length: usize = 0;

    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let headers_str = String::from_utf8_lossy(&buf[..pos]);
                        for line in headers_str.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_length = v.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(end) = header_end {
                    if buf.len() >= end + content_length {
                        break;
                    }
                }
                if buf.len() > 20 * 1024 * 1024 {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let Some(end) = header_end else {
        return;
    };
    let head_str = String::from_utf8_lossy(&buf[..end]);
    let first_line = head_str.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");
    let path_only = raw_target.split('?').next().unwrap_or("/");

    if method == "OPTIONS" {
        send_http_response(&mut stream, "204 No Content", "text/plain", b"");
        return;
    }

    if path_only == "/api/workspace" {
        let dir = resolve_data_dir(custom_dir.clone());
        let file_path = dir.join("shibaplan-data.json");

        if method == "GET" {
            match fs::read(&file_path) {
                Ok(bytes) => {
                    send_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &bytes);
                }
                Err(_) => {
                    send_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", b"null");
                }
            }
            return;
        }

        if method == "POST" {
            let body_bytes = &buf[end..buf.len().min(end + content_length)];
            if let Ok(body_str) = std::str::from_utf8(body_bytes) {
                let _ = fs::create_dir_all(&dir);
                if fs::write(&file_path, body_str).is_ok() {
                    let _ = app.emit("workspace-updated", body_str);
                    send_http_response(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        b"{\"ok\":true}",
                    );
                    return;
                }
            }
            send_http_response(&mut stream, "500 Internal Server Error", "text/plain", b"save failed");
            return;
        }
    }

    if path_only == "/api/assets" && method == "POST" {
        let body_bytes = &buf[end..buf.len().min(end + content_length)];
        if let Ok(val) = serde_json::from_slice::<serde_json::Value>(body_bytes) {
            let b64 = val
                .get("base64Data")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let ext = val
                .get("ext")
                .and_then(|v| v.as_str())
                .unwrap_or("png")
                .to_string();
            if !b64.is_empty() {
                if let Ok(saved_path) = save_pasted_image_impl(b64, ext, custom_dir.clone()) {
                    let file_name = PathBuf::from(&saved_path)
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let resp = serde_json::json!({
                        "ok": true,
                        "path": saved_path,
                        "relativePath": format!("assets/{}", file_name),
                    });
                    send_http_response(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        resp.to_string().as_bytes(),
                    );
                    return;
                }
            }
        }
        send_http_response(
            &mut stream,
            "400 Bad Request",
            "application/json; charset=utf-8",
            b"{\"ok\":false}",
        );
        return;
    }

    if let Some(raw_name) = path_only.strip_prefix("/api/assets/") {
        if method == "GET" {
            let clean_name = raw_name.replace("%20", " ");
            if !clean_name.is_empty()
                && !clean_name.contains('/')
                && !clean_name.contains('\\')
                && !clean_name.contains("..")
            {
                let asset_path = resolve_data_dir(custom_dir).join("assets").join(&clean_name);
                if let Ok(bytes) = fs::read(&asset_path) {
                    let lower = clean_name.to_lowercase();
                    send_http_response(&mut stream, "200 OK", guess_mime(&lower), &bytes);
                    return;
                }
            }
            send_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
            return;
        }
    }

    // Serve static frontend assets (bundled Tauri assets first, then ../dist fallback for dev)
    let clean_rel_owned: String = if path_only == "/" {
        "index.html".to_string()
    } else if path_only == "/docs" {
        "docs/index.html".to_string()
    } else if path_only.starts_with("/docs/") && path_only.ends_with('/') {
        format!("{}index.html", path_only.trim_start_matches('/'))
    } else {
        path_only.trim_start_matches('/').to_string()
    };
    let clean_rel = clean_rel_owned.as_str();

    if let Some(asset) = app.asset_resolver().get(clean_rel.to_string()) {
        send_http_response(&mut stream, "200 OK", &asset.mime_type, &asset.bytes);
        return;
    }

    // Fallback: serve from ../dist when running under `tauri dev`
    let dev_dist = PathBuf::from("../dist").join(clean_rel);
    if dev_dist.is_file() {
        if let Ok(bytes) = fs::read(&dev_dist) {
            send_http_response(&mut stream, "200 OK", guess_mime(clean_rel), &bytes);
            return;
        }
    }

    // SPA fallback to index.html
    if let Some(asset) = app.asset_resolver().get("index.html".to_string()) {
        send_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &asset.bytes);
        return;
    }
    let dev_index = PathBuf::from("../dist/index.html");
    if let Ok(bytes) = fs::read(&dev_index) {
        send_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &bytes);
        return;
    }

    send_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
}

#[tauri::command]
fn get_lan_server_info(state: tauri::State<'_, LanServerState>) -> LanServerInfo {
    let running = state.running.load(Ordering::SeqCst);
    let port = *state.port.lock().unwrap();
    let interfaces = list_lan_interfaces();
    let ip = interfaces
        .first()
        .map(|i| i.ip.clone())
        .unwrap_or_else(detect_lan_ip);
    LanServerInfo {
        running,
        url: format!("http://{}:{}", ip, port),
        ip,
        port,
        interfaces,
    }
}

#[tauri::command]
fn start_lan_server(
    app: AppHandle,
    state: tauri::State<'_, LanServerState>,
    port: Option<u16>,
    custom_dir: Option<String>,
) -> Result<LanServerInfo, String> {
    let target_port = port.unwrap_or(18420);
    *state.custom_dir.lock().unwrap() = custom_dir.clone();

    if state.running.load(Ordering::SeqCst) {
        let cur_port = *state.port.lock().unwrap();
        let interfaces = list_lan_interfaces();
        let ip = interfaces
            .first()
            .map(|i| i.ip.clone())
            .unwrap_or_else(detect_lan_ip);
        return Ok(LanServerInfo {
            running: true,
            url: format!("http://{}:{}", ip, cur_port),
            ip,
            port: cur_port,
            interfaces,
        });
    }

    let listener = TcpListener::bind(("0.0.0.0", target_port))
        .map_err(|e| format!("启动局域网服务失败（端口 {}）: {}", target_port, e))?;
    let _ = listener.set_nonblocking(true);

    *state.port.lock().unwrap() = target_port;
    state.running.store(true, Ordering::SeqCst);

    let running_flag = state.running.clone();
    let app_clone = app.clone();

    thread::spawn(move || {
        while running_flag.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let app_inner = app_clone.clone();
                    let dir_inner = custom_dir.clone();
                    thread::spawn(move || {
                        handle_lan_client(stream, app_inner, dir_inner);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(60));
                }
                Err(_) => break,
            }
        }
    });

    let interfaces = list_lan_interfaces();
    let ip = interfaces
        .first()
        .map(|i| i.ip.clone())
        .unwrap_or_else(detect_lan_ip);
    Ok(LanServerInfo {
        running: true,
        url: format!("http://{}:{}", ip, target_port),
        ip,
        port: target_port,
        interfaces,
    })
}

#[tauri::command]
fn stop_lan_server(state: tauri::State<'_, LanServerState>) -> Result<LanServerInfo, String> {
    state.running.store(false, Ordering::SeqCst);
    let port = *state.port.lock().unwrap();
    let interfaces = list_lan_interfaces();
    let ip = interfaces
        .first()
        .map(|i| i.ip.clone())
        .unwrap_or_else(detect_lan_ip);
    Ok(LanServerInfo {
        running: false,
        url: format!("http://{}:{}", ip, port),
        ip,
        port,
        interfaces,
    })
}

#[derive(Serialize)]
struct AiHttpResponse {
    ok: bool,
    status: u16,
    body: String,
    error: Option<String>,
}

#[tauri::command]
async fn ai_http_request(url: String, method: String, headers: HashMap<String, String>, body: Option<String>) -> Result<AiHttpResponse, String> {
    run_blocking(move || ai_http_request_impl(url, method, headers, body)).await
}

fn ai_http_request_impl(
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<AiHttpResponse, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("无效的接口 URL".to_string());
    }

    let curl_bin = if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    };

    let mut cmd = std::process::Command::new(curl_bin);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let http_method = if method.eq_ignore_ascii_case("GET") {
        "GET"
    } else {
        "POST"
    };

    cmd.arg("-sS")
        .arg("--max-time")
        .arg("60")
        .arg("-X")
        .arg(http_method);

    for (k, v) in headers {
        cmd.arg("-H").arg(format!("{}: {}", k, v));
    }

    let has_body = http_method == "POST" && body.as_ref().map(|b| !b.is_empty()).unwrap_or(false);
    if has_body {
        cmd.arg("--data-binary").arg("@-");
    }

    cmd.arg("-w")
        .arg("\n__SHIBA_HTTP_STATUS__%{http_code}")
        .arg(trimmed)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 HTTP 请求客户端: {}", e))?;

    if has_body {
        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            let _ = stdin.write_all(body.unwrap_or_default().as_bytes());
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("等待网络响应失败: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Ok(AiHttpResponse {
            ok: false,
            status: 0,
            body: String::new(),
            error: Some(if stderr.is_empty() {
                "网络连接失败".to_string()
            } else {
                stderr
            }),
        });
    }

    let raw_out = String::from_utf8_lossy(&output.stdout).to_string();
    let marker = "\n__SHIBA_HTTP_STATUS__";
    let (resp_body, status_code) = if let Some(idx) = raw_out.rfind(marker) {
        let b = raw_out[..idx].to_string();
        let code_str = raw_out[idx + marker.len()..].trim();
        let code = code_str.parse::<u16>().unwrap_or(0);
        (b, code)
    } else {
        (raw_out, 0)
    };

    Ok(AiHttpResponse {
        ok: (200..300).contains(&status_code),
        status: status_code,
        body: resp_body,
        error: None,
    })
}

#[tauri::command]
fn hide_capture_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("capture") {
        let _ = win.hide();
    }
}

#[tauri::command]
async fn open_capture_window(app: AppHandle) -> Result<(), String> {
    run_blocking(move || {
        toggle_capture(&app);
        Ok(())
    })
    .await
}

fn percent_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn resolve_docs_request_path(raw_target: &str) -> Option<String> {
    let without_fragment = raw_target.split('#').next().unwrap_or("");
    let raw_path = without_fragment.split('?').next().unwrap_or("");
    let decoded = percent_decode_path(raw_path);
    if decoded.contains("..") || decoded.contains('\\') || decoded.contains('\0') {
        return None;
    }

    if decoded == "/" || decoded == "/docs" || decoded == "/docs/" {
        return Some("docs/index.html".to_string());
    }
    if decoded == "/favicon.ico" {
        return Some("docs/logo.png".to_string());
    }
    if !decoded.starts_with("/docs/") {
        return None;
    }
    if decoded.ends_with('/') {
        Some(format!("{}index.html", decoded.trim_start_matches('/')))
    } else {
        Some(decoded.trim_start_matches('/').to_string())
    }
}

fn load_docs_asset(app: &AppHandle, rel: &str) -> Option<(String, Vec<u8>)> {
    let mut candidates = vec![rel.to_string()];
    let last_seg = rel.rsplit('/').next().unwrap_or(rel);
    if !last_seg.is_empty() && !last_seg.contains('.') {
        candidates.push(format!("{}.html", rel));
        candidates.push(format!("{}/index.html", rel));
    }

    let dev_roots = [
        PathBuf::from("../public"),
        PathBuf::from("../dist"),
        PathBuf::from("public"),
        PathBuf::from("dist"),
    ];

    for candidate in candidates {
        if let Some(asset) = app.asset_resolver().get(candidate.clone()) {
            let guessed = guess_mime(&candidate);
            let mime = if guessed == "application/octet-stream" && !asset.mime_type.is_empty() {
                asset.mime_type.clone()
            } else {
                guessed.to_string()
            };
            return Some((mime, asset.bytes.to_vec()));
        }

        for root in &dev_roots {
            let p = root.join(&candidate);
            if p.is_file() {
                if let Ok(bytes) = fs::read(&p) {
                    return Some((guess_mime(&candidate).to_string(), bytes));
                }
            }
        }
    }

    None
}

fn send_docs_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    include_body: bool,
    extra_headers: &str,
) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\n{}Connection: close\r\n\r\n",
        status,
        content_type,
        body.len(),
        extra_headers
    );
    let _ = stream.write_all(header.as_bytes());
    if include_body && !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn handle_docs_client(mut stream: TcpStream, app: AppHandle) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];

    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() >= 16384 {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let raw_req = String::from_utf8_lossy(&buf);
    let first_line = raw_req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    if method != "GET" && method != "HEAD" {
        send_docs_http_response(
            &mut stream,
            "405 Method Not Allowed",
            "text/plain; charset=utf-8",
            b"Method Not Allowed",
            false,
            "",
        );
        return;
    }

    let include_body = method == "GET";
    let raw_path = target.split('#').next().unwrap_or("").split('?').next().unwrap_or("");
    if raw_path == "/" || raw_path == "/docs" {
        send_docs_http_response(
            &mut stream,
            "302 Found",
            "text/plain; charset=utf-8",
            b"",
            false,
            "Location: /docs/\r\n",
        );
        return;
    }

    if let Some(rel) = resolve_docs_request_path(target) {
        if let Some((mime, bytes)) = load_docs_asset(&app, &rel) {
            send_docs_http_response(
                &mut stream,
                "200 OK",
                &mime,
                &bytes,
                include_body,
                "Cache-Control: no-cache\r\n",
            );
            return;
        }
    }

    if let Some((mime, bytes)) = load_docs_asset(&app, "docs/404.html") {
        send_docs_http_response(
            &mut stream,
            "404 Not Found",
            &mime,
            &bytes,
            include_body,
            "Cache-Control: no-cache\r\n",
        );
        return;
    }

    send_docs_http_response(
        &mut stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        b"Not Found",
        include_body,
        "",
    );
}

fn ensure_local_docs_server(app: &AppHandle) -> Result<u16, String> {
    static DOCS_SERVER_PORT: Mutex<Option<u16>> = Mutex::new(None);
    let mut guard = DOCS_SERVER_PORT.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(port) = *guard {
        return Ok(port);
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("启动本地离线文档服务失败: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("获取离线文档端口失败: {}", e))?
        .port();
    let app_handle = app.clone();

    thread::spawn(move || {
        for incoming in listener.incoming() {
            match incoming {
                Ok(stream) => {
                    let app_clone = app_handle.clone();
                    thread::spawn(move || handle_docs_client(stream, app_clone));
                }
                Err(_) => break,
            }
        }
    });

    write_log_line(
        "INFO",
        "docs",
        &format!("Started offline docs server on http://127.0.0.1:{}/docs/", port),
        None,
        None,
    );
    *guard = Some(port);
    Ok(port)
}

fn open_docs_window_internal(app: &AppHandle, subpath: Option<String>) -> Result<(), String> {
    static DOCS_WINDOW_LOCK: Mutex<()> = Mutex::new(());
    let _guard = DOCS_WINDOW_LOCK.lock().unwrap_or_else(|e| e.into_inner());

    let raw = subpath.unwrap_or_else(|| "index.html".to_string());
    let cleaned = raw
        .trim()
        .trim_start_matches('/')
        .trim_start_matches("docs/")
        .trim_start_matches('/');
    let rel = if cleaned.is_empty() {
        "index.html".to_string()
    } else if cleaned.ends_with('/') {
        format!("{}index.html", cleaned)
    } else {
        cleaned.to_string()
    };
    let app_rel = format!("docs/{}", rel);

    let port = ensure_local_docs_server(app)?;
    let url = format!("http://127.0.0.1:{}/{}", port, app_rel);
    open_external_url_impl(url)
}

#[tauri::command]
async fn open_docs_window(app: AppHandle, subpath: Option<String>) -> Result<(), String> {
    run_blocking(move || open_docs_window_internal(&app, subpath)).await
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    run_blocking(move || open_external_url_impl(url)).await
}

fn open_external_url_impl(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("仅支持打开 http/https 链接".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("打开外部链接失败: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开外部链接失败: {}", e))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开外部链接失败: {}", e))?;
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Capture any unexpected native Rust panic into logs/shibaplan.log
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        write_log_line("ERROR", "rust-panic", &info.to_string(), None, None);
        default_hook(info);
    }));

    write_log_line("INFO", "app", "ShibaPlan desktop starting", None, None);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(LanServerState::default())
        .manage(info_runner::InfoRunnerState::default())
        .manage(info_runner::InfoPushServerState::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let app_handle = app.clone();
                        thread::spawn(move || {
                            toggle_capture(&app_handle);
                        });
                    }
                })
                .build(),
        )
        .setup(|app| {
            eprintln!("[ShibaPlan] setup started");
            // Register global shortcut: Alt+Space (fallback to Ctrl+Shift+Space if occupied)
            let primary = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let fallback = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);

            let shortcut_manager = app.global_shortcut();
            match shortcut_manager.register(primary) {
                Ok(_) => write_log_line("INFO", "hotkey", "Registered Alt+Space", None, None),
                Err(e) => {
                    write_log_line(
                        "WARN",
                        "hotkey",
                        &format!("Alt+Space occupied ({}), trying Ctrl+Shift+Space", e),
                        None,
                        None,
                    );
                    if let Err(e2) = shortcut_manager.register(fallback) {
                        write_log_line(
                            "ERROR",
                            "hotkey",
                            &format!("Fallback Ctrl+Shift+Space failed: {}", e2),
                            None,
                            None,
                        );
                    }
                }
            }

            // Build system tray menu
            let open_main_item = MenuItem::with_id(app, "open_main", "打开 ShibaPlan", true, None::<&str>)?;
            let capture_item = MenuItem::with_id(app, "quick_capture", "快速记录灵感 (Alt+Space)", true, None::<&str>)?;
            let docs_item = MenuItem::with_id(app, "open_docs", "使用说明与接口文档", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_main_item, &capture_item, &docs_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("ShibaPlan - 设计/开发/评测节奏工作台")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_main" => show_main(app),
                    "quick_capture" => {
                        let app_handle = app.clone();
                        thread::spawn(move || {
                            toggle_capture(&app_handle);
                        });
                    }
                    "open_docs" => {
                        let app_handle = app.clone();
                        thread::spawn(move || {
                            if let Err(e) = open_docs_window_internal(&app_handle, None) {
                                write_log_line("ERROR", "docs", &e, None, None);
                            }
                        });
                    }
                    "quit" => {
                        if let Some(mgr) = app.try_state::<window_state::WindowStateManager>() {
                            let main_win = app.get_webview_window("main");
                            mgr.flush_main_window(main_win.as_ref());
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;
            eprintln!("[ShibaPlan] tray built");

            let win_state = window_state::WindowStateManager::new(app.handle());
            app.manage(win_state);

            if let Some(win) = app.get_webview_window("main") {
                eprintln!("[ShibaPlan] main window exists, restoring state and showing...");
                #[cfg(target_os = "windows")]
                attach_webview2_drop_path_resolver(&win);
                app.state::<window_state::WindowStateManager>()
                    .restore_and_show_main(&win);
                eprintln!("[ShibaPlan] main window visible={:?}", win.is_visible());
            } else {
                eprintln!("[ShibaPlan] ERROR: main window NOT FOUND!");
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Resized(_)
            | WindowEvent::Moved(_)
            | WindowEvent::ScaleFactorChanged { .. } => {
                if window.label() == "main" {
                    if let Some(mgr) = window.try_state::<window_state::WindowStateManager>() {
                        if let Some(web_win) = window.app_handle().get_webview_window("main") {
                            mgr.record_main_window(&web_win);
                        }
                    }
                }
            }
            WindowEvent::CloseRequested { api, .. } => {
                if window.label() == "main" {
                    if let Some(mgr) = window.try_state::<window_state::WindowStateManager>() {
                        let web_win = window.app_handle().get_webview_window("main");
                        mgr.flush_main_window(web_win.as_ref());
                    }
                }
                // In release builds, hide to system tray instead of exiting so global shortcut stays active.
                // In debug builds, let the main window exit cleanly so it doesn't silently block the installed app via single-instance.
                #[cfg(not(debug_assertions))]
                if window.label() == "main" || window.label() == "capture" {
                    let _ = window.hide();
                    api.prevent_close();
                }
                #[cfg(debug_assertions)]
                if window.label() == "capture" {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
            WindowEvent::Destroyed => {
                if window.label() == "main" {
                    if let Some(mgr) = window.try_state::<window_state::WindowStateManager>() {
                        mgr.flush_main_window(None);
                    }
                }
            }
            WindowEvent::DragDrop(drag_event) => {
                if window.label() != "main" {
                    return;
                }
                let payload = match drag_event {
                    tauri::DragDropEvent::Enter { paths, position } => Some(OsDragDropPayload {
                        kind: "enter".into(),
                        paths: paths.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                        x: position.x,
                        y: position.y,
                    }),
                    tauri::DragDropEvent::Over { position } => Some(OsDragDropPayload {
                        kind: "over".into(),
                        paths: vec![],
                        x: position.x,
                        y: position.y,
                    }),
                    tauri::DragDropEvent::Drop { paths, position } => Some(OsDragDropPayload {
                        kind: "drop".into(),
                        paths: paths.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                        x: position.x,
                        y: position.y,
                    }),
                    tauri::DragDropEvent::Leave => Some(OsDragDropPayload {
                        kind: "leave".into(),
                        paths: vec![],
                        x: 0.0,
                        y: 0.0,
                    }),
                    _ => None,
                };
                if let Some(p) = payload {
                    let _ = window.emit("os-drag-drop", p);
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_default_data_dir,
            load_workspace_data,
            save_workspace_data,
            list_workspace_snapshots,
            restore_workspace_snapshot,
            save_pasted_image,
            resolve_memo_image_path,
            read_memo_image_data_url,
            export_idea_markdown,
            inspect_path,
            get_file_icon_data_url,
            list_folder_entries,
            list_project_explorer_entries,
            read_file_text_preview,
            trigger_seer_preview,
            scan_project_archive_roots,
            load_project_archive_cache,
            pick_folder_path,
            read_archive_thumbnail,
            resolve_archive_thumbnail,
            append_app_log,
            read_app_logs,
            clear_app_logs,
            get_log_file_path,
            reveal_path_in_os,
            open_path_in_os,
            open_external_url,
            get_lan_server_info,
            start_lan_server,
            stop_lan_server,
            ai_http_request,
            hide_capture_window,
            open_capture_window,
            open_docs_window,
            info_runner::run_info_source,
            info_runner::cancel_info_run,
            info_runner::load_info_cache,
            info_runner::save_info_cache,
            info_runner::get_info_scripts_dir,
            info_runner::read_script_file,
            info_runner::write_script_file,
            info_runner::pick_script_file,
            info_runner::open_in_code_editor,
            info_runner::get_info_push_server_status,
            info_runner::start_info_push_server,
            info_runner::stop_info_push_server,
            info_runner::sync_info_push_rules,
            info_runner::fetch_web_metadata,
            info_runner::get_bundled_extension_dir,
            caldav::caldav_list_calendars,
            caldav::caldav_create_calendar,
            caldav::caldav_sync_events,
            caldav::export_calendar_ics,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ShibaPlan");
}

#[cfg(test)]
mod docs_server_tests {
    use super::resolve_docs_request_path;

    #[test]
    fn resolves_valid_docs_paths() {
        assert_eq!(
            resolve_docs_request_path("/").as_deref(),
            Some("docs/index.html")
        );
        assert_eq!(
            resolve_docs_request_path("/docs").as_deref(),
            Some("docs/index.html")
        );
        assert_eq!(
            resolve_docs_request_path("/docs/").as_deref(),
            Some("docs/index.html")
        );
        assert_eq!(
            resolve_docs_request_path("/docs/en/").as_deref(),
            Some("docs/en/index.html")
        );
        assert_eq!(
            resolve_docs_request_path("/docs/api/push-webhook.html?foo=1#bar").as_deref(),
            Some("docs/api/push-webhook.html")
        );
    }

    #[test]
    fn rejects_traversal_and_non_docs_paths() {
        assert_eq!(resolve_docs_request_path("/docs/../secret.txt"), None);
        assert_eq!(resolve_docs_request_path("/docs/%2e%2e/secret.txt"), None);
        assert_eq!(resolve_docs_request_path("/api/workspace"), None);
    }
}
