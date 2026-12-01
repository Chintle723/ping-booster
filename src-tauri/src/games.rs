use serde::Serialize;

#[cfg(target_os = "macos")]
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRangeConfig {
    pub protocol: &'static str,
    pub start: u16,
    pub end: u16,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRouteProfile {
    pub id: &'static str,
    pub name: &'static str,
    pub macos_process: &'static str,
    pub windows_process: &'static str,
    pub active_process_name: &'static str,
    pub port_range: PortRangeConfig,
    pub clusters: &'static [&'static str],
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameProcessStatus {
    pub game_id: String,
    pub process_name: String,
    pub os: String,
    pub running: bool,
    pub port_spec: String,
}

struct GameConfigDef {
    id: &'static str,
    name: &'static str,
    macos_process: &'static str,
    windows_process: &'static str,
    protocol: &'static str,
    port_start: u16,
    port_end: u16,
    clusters: &'static [&'static str],
}

const GAME_CONFIGS: [GameConfigDef; 7] = [
    GameConfigDef {
        id: "roblox",
        name: "Roblox",
        macos_process: "RobloxPlayer",
        windows_process: "RobloxPlayerBeta.exe",
        protocol: "UDP",
        port_start: 49152,
        port_end: 65535,
        clusters: &["singapore", "tokyo", "hong_kong"],
    },
    GameConfigDef {
        id: "valorant",
        name: "VALORANT",
        macos_process: "VALORANT",
        windows_process: "VALORANT-Win64-Shipping.exe",
        protocol: "UDP",
        port_start: 7000,
        port_end: 8400,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "lol",
        name: "League of Legends",
        macos_process: "LeagueofLegends",
        windows_process: "League of Legends.exe",
        protocol: "UDP",
        port_start: 5000,
        port_end: 5500,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "cs2",
        name: "Counter-Strike 2",
        macos_process: "cs2",
        windows_process: "cs2.exe",
        protocol: "UDP",
        port_start: 27015,
        port_end: 27050,
        clusters: &["hong_kong", "singapore", "tokyo"],
    },
    GameConfigDef {
        id: "apex",
        name: "Apex Legends",
        macos_process: "r5apex",
        windows_process: "r5apex.exe",
        protocol: "UDP",
        port_start: 37000,
        port_end: 38000,
        clusters: &["tokyo", "singapore", "hong_kong"],
    },
    GameConfigDef {
        id: "pubg",
        name: "PUBG: Battlegrounds",
        macos_process: "TslGame",
        windows_process: "TslGame.exe",
        protocol: "UDP",
        port_start: 7000,
        port_end: 7999,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "genshin",
        name: "Genshin Impact",
        macos_process: "GenshinImpact",
        windows_process: "GenshinImpact.exe",
        protocol: "UDP",
        port_start: 22101,
        port_end: 22102,
        clusters: &["tokyo", "singapore", "hong_kong"],
    },
];

fn current_os_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "linux"
    }
}

fn active_process_for_def(def: &GameConfigDef) -> &'static str {
    #[cfg(target_os = "windows")]
    {
        def.windows_process
    }
    #[cfg(not(target_os = "windows"))]
    {
        def.macos_process
    }
}

#[cfg(target_os = "macos")]
fn is_process_running_os(process_name: &str) -> bool {
    Command::new("pgrep")
        .args(["-x", process_name])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn is_process_running_os(process_name: &str) -> bool {
    let filter = format!("IMAGENAME eq {process_name}");
    let output = Command::new("tasklist")
        .args(["/FI", &filter, "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
            text.contains(&process_name.to_lowercase())
        }
        _ => false,
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn is_process_running_os(_process_name: &str) -> bool {
    false
}

fn find_game_def(game_id: &str) -> Option<&'static GameConfigDef> {
    GAME_CONFIGS.iter().find(|g| g.id == game_id)
}

#[tauri::command]
pub fn get_game_profiles() -> Vec<GameRouteProfile> {
    GAME_CONFIGS
        .iter()
        .map(|def| GameRouteProfile {
            id: def.id,
            name: def.name,
            macos_process: def.macos_process,
            windows_process: def.windows_process,
            active_process_name: active_process_for_def(def),
            port_range: PortRangeConfig {
                protocol: def.protocol,
                start: def.port_start,
                end: def.port_end,
            },
            clusters: def.clusters,
        })
        .collect()
}

#[tauri::command]
pub async fn detect_running_game(game_id: String) -> Result<GameProcessStatus, String> {
    let def = find_game_def(&game_id)
        .ok_or_else(|| format!("Không tìm thấy cấu hình game: {game_id}"))?;
    let process_name = active_process_for_def(def).to_string();
    let port_spec = format!("{} {}-{}", def.protocol, def.port_start, def.port_end);

    let running = tauri::async_runtime::spawn_blocking({
        let target = process_name.clone();
        move || is_process_running_os(&target)
    })
    .await
    .unwrap_or(false);

    Ok(GameProcessStatus {
        game_id,
        process_name,
        os: current_os_name().to_string(),
        running,
        port_spec,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_roblox_profile_configuration() {
        let profiles = get_game_profiles();
        let roblox = profiles
            .iter()
            .find(|p| p.id == "roblox")
            .expect("Roblox profile must exist");

        assert_eq!(roblox.name, "Roblox");
        assert_eq!(roblox.macos_process, "RobloxPlayer");
        assert_eq!(roblox.windows_process, "RobloxPlayerBeta.exe");
        assert_eq!(roblox.port_range.protocol, "UDP");
        assert_eq!(roblox.port_range.start, 49152);
        assert_eq!(roblox.port_range.end, 65535);
        assert_eq!(roblox.clusters, &["singapore", "tokyo", "hong_kong"]);
    }
}
