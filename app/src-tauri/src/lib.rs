/// The app is the website's interface in a native shell. There are deliberately no commands or
/// plugins: a page that cannot call native code is easier to review and to approve.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("could not start the app");
}
