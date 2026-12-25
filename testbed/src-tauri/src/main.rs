#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod secrets;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .manage(secrets::Session::default())
        .invoke_handler(tauri::generate_handler![
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete,
            files::save_file,
            files::save_folder
        ])
        .run(tauri::generate_context!())
        .expect("could not start the testbed");
}
