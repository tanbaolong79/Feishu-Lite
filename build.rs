fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["clear_cache", "notify_unread", "lite_log"])),
    )
    .expect("failed to run tauri-build");
}
