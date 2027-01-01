#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartManager};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_opener::OpenerExt;

const HOME_URL: &str = "https://h0neu1oaum5.feishu.cn/next/messenger/";
const INJECT_JS: &str = include_str!("../inject.js");
const SHORTCUT: &str = "Ctrl+Alt+F";
const TRAY_ID: &str = "feishu-lite-tray";
// 注意：显式传入会覆盖 wry 默认参数，默认项（禁用迷你菜单/智能屏幕 + 自动播放）需一并保留
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";

static QUITTING: AtomicBool = AtomicBool::new(false);
static TRAY_FLASHING: AtomicBool = AtomicBool::new(false);
static LAST_UNREAD: AtomicU32 = AtomicU32::new(u32::MAX);
static APP_START: OnceLock<Instant> = OnceLock::new();

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn show_main(app: &AppHandle) {
    TRAY_FLASHING.store(false, Ordering::SeqCst);
    if let Some(w) = main_window(app) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let visible = w.is_visible().unwrap_or(false);
        let minimized = w.is_minimized().unwrap_or(false);
        if visible && !minimized && w.is_focused().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_main(app);
        }
    }
}

fn open_settings(app: &AppHandle) {
    show_main(app);
    if let Some(w) = main_window(app) {
        let _ = w.eval("window.__liteOpenSettings && window.__liteOpenSettings()");
    }
}

fn is_feishu_host(host: &str) -> bool {
    host == "feishu.cn"
        || host.ends_with(".feishu.cn")
        || host == "larksuite.com"
        || host.ends_with(".larksuite.com")
}

fn log_line(app: &AppHandle, msg: &str) {
    if let Ok(dir) = app.path().app_config_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let file = dir.join("lite.log");
        if let Ok(meta) = std::fs::metadata(&file) {
            if meta.len() > 512 * 1024 {
                let _ = std::fs::remove_file(&file);
            }
        }
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file)
        {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let _ = writeln!(f, "[{secs}] {msg}");
        }
    }
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0;
    if let Ok(rd) = std::fs::read_dir(path) {
        for e in rd.flatten() {
            let p = e.path();
            if let Ok(md) = e.metadata() {
                if md.is_dir() {
                    total += dir_size(&p);
                } else {
                    total += md.len();
                }
            }
        }
    }
    total
}

// 只清理纯缓存目录（不掉登录、不丢侧栏设置），见 README 的缓存说明
fn cache_targets(eb: &Path) -> Vec<PathBuf> {
    let names = [
        "GPUCache",
        "ShaderCache",
        "DawnGraphiteCache",
        "DawnWebGPUCache",
        "GPUPersistentCache",
    ];
    let mut targets = vec![eb.join("Default").join("Cache"), eb.join("Default").join("Code Cache")];
    for n in names {
        targets.push(eb.join(n));
        targets.push(eb.join("Default").join(n));
    }
    targets
}

// 返回 (本次释放的字节数, 是否仍有被占用未能删除的部分)
fn clean_cache_dirs(eb: &Path) -> (u64, bool) {
    let mut freed = 0u64;
    let mut pending = false;
    for t in cache_targets(eb) {
        if !t.exists() {
            continue;
        }
        let before = dir_size(&t);
        let _ = std::fs::remove_dir_all(&t);
        let after = if t.exists() { dir_size(&t) } else { 0 };
        freed += before.saturating_sub(after);
        if after > 0 || t.exists() {
            pending = true;
        }
    }
    (freed, pending)
}

fn ebwebview_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let local = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("无法定位应用数据目录: {e}"))?;
    Ok(local.join("EBWebView"))
}

fn pending_marker_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("clean_cache_pending"))
}

#[tauri::command]
fn clear_cache(app: AppHandle) -> Result<serde_json::Value, String> {
    let eb = ebwebview_dir(&app)?;
    let (freed, pending) = clean_cache_dirs(&eb);
    if pending {
        if let Some(marker) = pending_marker_path(&app) {
            if let Some(parent) = marker.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::write(&marker, "1");
        }
    }
    log_line(&app, &format!("clear_cache: freed={freed}, pending={pending}"));
    Ok(serde_json::json!({ "freed": freed, "pending": pending }))
}

// 页面脚本写日志到 lite.log，便于排查（内容截断到 500 字符）
#[tauri::command]
fn lite_log(app: AppHandle, msg: String) {
    let clean: String = msg.chars().filter(|c| *c != '\r' && *c != '\n').take(500).collect();
    log_line(&app, &format!("[page] {clean}"));
}

// 从网页标题解析未读数：只认 "消息 - 飞书"（0 条）和 "消息 - 飞书 (N)"（N 条）
fn unread_from_title(title: &str) -> Option<u32> {
    let t = title.trim();
    if t == "消息 - 飞书" {
        return Some(0);
    }
    let end = t.strip_suffix(')')?;
    let (head, num) = end.rsplit_once('(')?;
    if head.trim_end() != "消息 - 飞书" {
        return None;
    }
    if num.is_empty() || !num.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    num.parse::<u32>().ok()
}

fn window_hidden_or_unfocused(app: &AppHandle) -> bool {
    match main_window(app) {
        Some(w) => {
            let visible = w.is_visible().unwrap_or(false);
            let minimized = w.is_minimized().unwrap_or(false);
            let focused = w.is_focused().unwrap_or(false);
            !visible || minimized || !focused
        }
        None => true,
    }
}

// 统一处理未读数变化：增加且窗口隐藏/最小化/失焦 → 提示音 + 托盘闪烁；减少 → 停止闪烁
fn handle_unread(app: &AppHandle, count: u32) {
    let prev = LAST_UNREAD.swap(count, Ordering::SeqCst);
    if prev == u32::MAX {
        log_line(app, &format!("unread baseline: {count}"));
        return;
    }
    // 启动后前几秒读数还在跳变（0 -> 184 -> 1），跳过告警避免误报
    let warmed = APP_START
        .get()
        .map(|t| t.elapsed().as_secs() >= 8)
        .unwrap_or(true);
    if count > prev {
        if warmed && window_hidden_or_unfocused(app) {
            TRAY_FLASHING.store(true, Ordering::SeqCst);
            play_native_ding(app);
            log_line(app, &format!("unread alert: {prev} -> {count}"));
        } else {
            log_line(
                app,
                &format!("unread increase ignored: {prev} -> {count}, warmed={warmed}"),
            );
        }
    } else if count < prev {
        TRAY_FLASHING.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
fn notify_unread(app: AppHandle, count: u32) {
    handle_unread(&app, count);
}

// 在原图标右上角画一个红点（带白边）作为提醒图标
fn make_alert_icon(base: &Image<'_>) -> Image<'static> {
    let w = base.width();
    let h = base.height();
    let mut px = base.rgba().to_vec();
    let cx = w as f32 * 0.74;
    let cy = h as f32 * 0.26;
    let r = w as f32 * 0.28;
    let ring = (w as f32 * 0.07).max(1.0);
    for y in 0..h {
        for x in 0..w {
            let dx = x as f32 + 0.5 - cx;
            let dy = y as f32 + 0.5 - cy;
            let d = (dx * dx + dy * dy).sqrt();
            if d > r {
                continue;
            }
            let idx = ((y * w + x) * 4) as usize;
            if d >= r - ring {
                px[idx] = 255;
                px[idx + 1] = 255;
                px[idx + 2] = 255;
            } else {
                px[idx] = 255;
                px[idx + 1] = 59;
                px[idx + 2] = 48;
            }
            px[idx + 3] = 255;
        }
    }
    Image::new_owned(px, w, h)
}

// 用 Windows 系统音频播放程序合成的两音提示音，不依赖 WebView2 的音频输出
#[cfg(target_os = "windows")]
fn build_ding_wav() -> Vec<u8> {
    let sample_rate = 44100u32;
    let mut samples: Vec<i16> = Vec::new();
    for (freq, offset) in [(1318.51f32, 0.0f32), (1760.0f32, 0.16f32)] {
        let start = (offset * sample_rate as f32) as usize;
        let dur = (0.5 * sample_rate as f32) as usize;
        for i in 0..dur {
            let idx = start + i;
            let env = (-5.0 * (i as f32 / dur as f32)).exp();
            let s = (std::f32::consts::TAU * freq * idx as f32 / sample_rate as f32).sin() * env * 0.7;
            let v = (s * 32767.0) as i16;
            if idx >= samples.len() {
                samples.resize(idx + 1, 0);
            }
            samples[idx] = samples[idx].saturating_add(v);
        }
    }
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

#[cfg(target_os = "windows")]
fn ensure_ding_wav(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_cache_dir().ok()?;
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("ding.wav");
    if !path.exists() {
        std::fs::write(&path, build_ding_wav()).ok()?;
    }
    Some(path)
}

#[cfg(target_os = "windows")]
fn play_native_ding(app: &AppHandle) {
    use windows_sys::Win32::Media::Multimedia::mciSendStringW;
    fn mci(cmd: &str) -> u32 {
        let wide: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe { mciSendStringW(wide.as_ptr(), std::ptr::null_mut(), 0, std::ptr::null_mut()) }
    }
    if let Some(path) = ensure_ding_wav(app) {
        // 先关闭可能残留的别名（失败忽略），再打开并从 0 播放；MCI 走默认媒体设备
        let close = mci("close liteDing");
        let open_cmd = format!(
            "open \"{}\" type waveaudio alias liteDing",
            path.to_string_lossy()
        );
        let open = mci(&open_cmd);
        let play = mci("play liteDing from 0");
        log_line(app, &format!("mci close={close} open={open} play={play}"));
    }
}

fn spawn_tray_flash(handle: AppHandle, normal_icon: Image<'static>, alert_icon: Image<'static>) {
    std::thread::Builder::new()
        .name("tray-flash".into())
        .spawn(move || {
            let mut showing_alert = false;
            loop {
                std::thread::sleep(Duration::from_millis(500));
                let flash = TRAY_FLASHING.load(Ordering::SeqCst);
                if flash {
                    showing_alert = !showing_alert;
                    if let Some(tray) = handle.tray_by_id(TRAY_ID) {
                        let icon = if showing_alert {
                            alert_icon.clone()
                        } else {
                            normal_icon.clone()
                        };
                        let _ = tray.set_icon(Some(icon));
                    }
                } else if showing_alert {
                    showing_alert = false;
                    if let Some(tray) = handle.tray_by_id(TRAY_ID) {
                        let _ = tray.set_icon(Some(normal_icon.clone()));
                    }
                }
            }
        })
        .ok();
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![clear_cache, notify_unread, lite_log])
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        toggle_main(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = APP_START.set(Instant::now());
            log_line(&handle, "app started");

            // 上次清理缓存时若还有文件被占用，此时 WebView 尚未创建、没有锁，补删干净
            if let Some(marker) = pending_marker_path(&handle) {
                if marker.exists() {
                    if let Ok(eb) = ebwebview_dir(&handle) {
                        let (freed, pending) = clean_cache_dirs(&eb);
                        log_line(
                            &handle,
                            &format!("startup cache clean: freed={freed}, pending={pending}"),
                        );
                        if !pending {
                            let _ = std::fs::remove_file(&marker);
                        }
                    }
                }
            }

            let shortcut: Result<tauri_plugin_global_shortcut::Shortcut, _> = SHORTCUT.parse();
            match shortcut {
                Ok(s) => {
                    if let Err(e) = handle.global_shortcut().register(s) {
                        log_line(&handle, &format!("register shortcut failed: {e}"));
                    }
                }
                Err(e) => log_line(&handle, &format!("parse shortcut failed: {e}")),
            }

            // 首次运行默认开启开机自启；之后以托盘菜单里的勾选状态为准
            if let Ok(dir) = app.path().app_config_dir() {
                let _ = std::fs::create_dir_all(&dir);
                let marker = dir.join(".initialized");
                if !marker.exists() {
                    let _ = app.autolaunch().enable();
                    let _ = std::fs::write(&marker, "1");
                }
            }
            let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);

            let toggle_item = MenuItem::with_id(app, "toggle", "显示 / 隐藏", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "settings", "侧栏设置…", true, None::<&str>)?;
            let open_log_item = MenuItem::with_id(app, "open_log", "打开日志", true, None::<&str>)?;
            let test_item =
                MenuItem::with_id(app, "test_notify", "测试提醒（声音 + 闪烁）", true, None::<&str>)?;
            let autostart_item = CheckMenuItem::with_id(
                app,
                "autostart",
                "开机自启",
                true,
                autostart_on,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &settings_item,
                    &open_log_item,
                    &test_item,
                    &sep1,
                    &autostart_item,
                    &sep2,
                    &quit_item,
                ],
            )?;

            let autostart_for_menu = autostart_item.clone();
            let normal_icon: Image<'static> = {
                let base = app
                    .default_window_icon()
                    .ok_or("missing default window icon")?;
                Image::new_owned(base.rgba().to_vec(), base.width(), base.height())
            };
            let alert_icon = make_alert_icon(&normal_icon);
            TrayIconBuilder::with_id(TRAY_ID)
                .icon(normal_icon.clone())
                .tooltip("飞书精简版")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "toggle" => toggle_main(app),
                    "settings" => open_settings(app),
                    "open_log" => {
                        if let Ok(dir) = app.path().app_config_dir() {
                            let _ = std::fs::create_dir_all(&dir);
                            let file = dir.join("lite.log");
                            if !file.exists() {
                                let _ = std::fs::write(&file, "");
                            }
                            if let Err(e) = app
                                .opener()
                                .open_path(file.to_string_lossy().to_string(), None::<&str>)
                            {
                                log_line(app, &format!("open_log failed: {e}"));
                            }
                        }
                    }
                    "autostart" => {
                        if autostart_for_menu.is_checked().unwrap_or(false) {
                            if let Err(e) = app.autolaunch().enable() {
                                log_line(app, &format!("enable autostart failed: {e}"));
                            }
                        } else if let Err(e) = app.autolaunch().disable() {
                            log_line(app, &format!("disable autostart failed: {e}"));
                        }
                    }
                    "test_notify" => {
                        // 手动验证提醒链路：播放提示音，并让托盘闪烁约 6 秒
                        TRAY_FLASHING.store(true, Ordering::SeqCst);
                        play_native_ding(app);
                        log_line(app, "test_notify");
                        std::thread::spawn(|| {
                            std::thread::sleep(Duration::from_secs(6));
                            TRAY_FLASHING.store(false, Ordering::SeqCst);
                        });
                    }
                    "quit" => {
                        QUITTING.store(true, Ordering::SeqCst);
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
                        toggle_main(tray.app_handle());
                    }
                })
                .build(app)?;

            spawn_tray_flash(handle.clone(), normal_icon, alert_icon);

            let start_hidden = std::env::args().any(|a| a == "--hidden");

            let url: tauri::Url = HOME_URL.parse()?;
            let new_window_handle = handle.clone();
            let page_load_handle = handle.clone();
            let title_handle = handle.clone();
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("飞书精简版")
                .inner_size(1200.0, 800.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .additional_browser_args(BROWSER_ARGS)
                .initialization_script(INJECT_JS)
                .on_new_window(move |url, _features| {
                    // 只处理顶层新窗口请求（window.open / target=_blank），不会影响页面内 iframe
                    let scheme = url.scheme();
                    if scheme != "http" && scheme != "https" {
                        return NewWindowResponse::Allow;
                    }
                    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
                    if is_feishu_host(&host) {
                        return NewWindowResponse::Allow;
                    }
                    log_line(&new_window_handle, &format!("new-window external -> browser: {url}"));
                    let _ = new_window_handle
                        .opener()
                        .open_url(url.as_str(), None::<&str>);
                    NewWindowResponse::Deny
                })
                .on_page_load(move |_webview, payload| {
                    let ev = match payload.event() {
                        PageLoadEvent::Started => "started",
                        PageLoadEvent::Finished => "finished",
                    };
                    log_line(&page_load_handle, &format!("page load {ev}: {}", payload.url()));
                })
                .on_document_title_changed(move |_webview, title| {
                    let t: String = title.chars().take(80).collect();
                    log_line(&title_handle, &format!("title: {t}"));
                    if let Some(count) = unread_from_title(&title) {
                        handle_unread(&title_handle, count);
                    }
                })
                .build()?;

            if start_hidden {
                let _ = win.hide();
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if !QUITTING.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                WindowEvent::Focused(true) => {
                    TRAY_FLASHING.store(false, Ordering::SeqCst);
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running feishu-lite");
}
