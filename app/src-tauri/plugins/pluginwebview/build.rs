const COMMANDS: &[&str] = &[
    "open",
    "close",
    "post_response",
    "post_event",
    "confirm_permission",
    "update_safe_area",
    "get_security_probe_html",
    "stage_abp_uri",
    "cleanup_staged_abp",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
