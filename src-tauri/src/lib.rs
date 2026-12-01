mod games;
mod network_opt;
mod ping;
mod system_opt;

use network_opt::NetworkBoostState;
use ping::PingMonitorState;
use system_opt::GamingModeState;
use tauri::{AppHandle, Manager};

fn perform_graceful_shutdown(app_handle: &AppHandle) {
    app_handle.state::<PingMonitorState>().stop();
    app_handle.state::<GamingModeState>().cleanup();
    app_handle.state::<NetworkBoostState>().cleanup();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(PingMonitorState::default())
        .manage(GamingModeState::default())
        .manage(NetworkBoostState::default())
        .on_window_event(|window, event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                perform_graceful_shutdown(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            games::get_game_profiles,
            games::detect_running_game,
            ping::ping_servers,
            ping::find_best_route,
            ping::run_bufferbloat_test,
            ping::start_ping_monitor,
            ping::stop_ping_monitor,
            network_opt::apply_network_boost,
            network_opt::restore_network_settings,
            system_opt::get_platform_os,
            system_opt::get_gaming_mode_status,
            system_opt::set_gaming_mode,
            system_opt::get_memory_status,
            system_opt::optimize_memory,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            perform_graceful_shutdown(app_handle);
        }
    });
}
