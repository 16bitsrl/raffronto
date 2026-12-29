#[cfg(debug_assertions)]
mod debug;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // window size and position are remembered between launches
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        // updates: offered by the page on the start screen (scripts/prepare-web.mjs), then the app restarts
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(debug_assertions)]
    let builder = debug::attach(builder);
    #[allow(unused_mut)]
    let mut app = builder.build(tauri::generate_context!()).expect("error while running Raffronto");
    #[cfg(debug_assertions)]
    debug::stay_in_background(&mut app);
    app.run(|_, _| {});
}
