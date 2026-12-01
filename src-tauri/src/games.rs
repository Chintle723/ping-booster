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
    pub windows_processes: &'static [&'static str],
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
    windows_processes: &'static [&'static str],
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
        windows_processes: &["RobloxPlayerBeta.exe"],
        protocol: "UDP",
        port_start: 49152,
        port_end: 65535,
        clusters: &["singapore", "tokyo", "hong_kong"],
    },
    GameConfigDef {
        id: "valorant",
        name: "VALORANT",
        macos_process: "VALORANT",
        windows_processes: &["valorant-win64-shipping.exe", "valorant.exe"],
        protocol: "UDP",
        port_start: 7000,
        port_end: 8400,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "lol",
        name: "League of Legends",
        macos_process: "LeagueofLegends",
        windows_processes: &["League of Legends.exe"],
        protocol: "UDP",
        port_start: 5000,
        port_end: 5500,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "cs2",
        name: "Counter-Strike 2",
        macos_process: "cs2",
        windows_processes: &["cs2.exe"],
        protocol: "UDP",
        port_start: 27015,
        port_end: 27050,
        clusters: &["hong_kong", "singapore", "tokyo"],
    },
    GameConfigDef {
        id: "apex",
        name: "Apex Legends",
        macos_process: "r5apex",
        windows_processes: &["r5apex.exe"],
        protocol: "UDP",
        port_start: 37000,
        port_end: 38000,
        clusters: &["tokyo", "singapore", "hong_kong"],
    },
    GameConfigDef {
        id: "pubg",
        name: "PUBG: Battlegrounds",
        macos_process: "TslGame",
        windows_processes: &["TslGame.exe"],
        protocol: "UDP",
        port_start: 7000,
        port_end: 7999,
        clusters: &["singapore", "hong_kong", "tokyo"],
    },
    GameConfigDef {
        id: "genshin",
        name: "Genshin Impact",
        macos_process: "GenshinImpact",
        windows_processes: &["GenshinImpact.exe"],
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
        def.windows_processes[0]
    }
    #[cfg(not(target_os = "windows"))]
    {
        def.macos_process
    }
}

/// Parses `tasklist /FO CSV /NH` output and compares the image name column
/// case-insensitively against any candidate process name.
#[cfg(any(target_os = "windows", test))]
pub fn find_matching_process_in_tasklist_csv(
    csv_output: &str,
    candidates: &[&str],
) -> Option<String> {
    for line in csv_output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // `tasklist /FO CSV /NH` formats lines as: "Image Name","PID","Session Name","Session#","Mem Usage"
        let image_name = if let Some(rest) = trimmed.strip_prefix('"') {
            match rest.split_once('"') {
                Some((name, _)) => name,
                None => continue,
            }
        } else {
            trimmed.split(',').next().unwrap_or("")
        };

        let image_lower = image_name.trim().to_ascii_lowercase();
        for &candidate in candidates {
            if image_lower == candidate.to_ascii_lowercase() {
                return Some(image_name.trim().to_string());
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn detect_process_os(def: &GameConfigDef) -> Option<String> {
    let running = Command::new("pgrep")
        .args(["-x", def.macos_process])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false);
    if running {
        Some(def.macos_process.to_string())
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn detect_process_os(def: &GameConfigDef) -> Option<String> {
    let output = Command::new("tasklist")
        .args(["/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;

    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    find_matching_process_in_tasklist_csv(&text, def.windows_processes)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_process_os(_def: &GameConfigDef) -> Option<String> {
    None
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
            windows_process: def.windows_processes[0],
            windows_processes: def.windows_processes,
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
    let default_process_name = active_process_for_def(def).to_string();
    let port_spec = format!("{} {}-{}", def.protocol, def.port_start, def.port_end);

    let detected = tauri::async_runtime::spawn_blocking(move || detect_process_os(def))
        .await
        .ok()
        .flatten();

    let (running, process_name) = match detected {
        Some(matched_name) => (true, matched_name),
        None => (false, default_process_name),
    };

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

    #[test]
    fn test_valorant_profile_configuration() {
        let profiles = get_game_profiles();
        let valorant = profiles
            .iter()
            .find(|p| p.id == "valorant")
            .expect("VALORANT profile must exist");

        assert_eq!(
            valorant.windows_processes,
            &["valorant-win64-shipping.exe", "valorant.exe"]
        );
    }

    #[test]
    fn test_tasklist_csv_matches_valorant_case_insensitive() {
        let sample_shipping = "\
\"System Idle Process\",\"0\",\"Services\",\"0\",\"8 K\"
\"VALORANT-Win64-Shipping.exe\",\"14280\",\"Console\",\"1\",\"2,450,120 K\"
\"RiotClientServices.exe\",\"8120\",\"Console\",\"1\",\"120,400 K\"";

        let matched = find_matching_process_in_tasklist_csv(
            sample_shipping,
            &["valorant-win64-shipping.exe", "valorant.exe"],
        );
        assert_eq!(matched.as_deref(), Some("VALORANT-Win64-Shipping.exe"));

        let sample_launcher = "\
\"explorer.exe\",\"4020\",\"Console\",\"1\",\"85,000 K\"
\"Valorant.EXE\",\"9920\",\"Console\",\"1\",\"310,200 K\"";
        let matched_launcher = find_matching_process_in_tasklist_csv(
            sample_launcher,
            &["valorant-win64-shipping.exe", "valorant.exe"],
        );
        assert_eq!(matched_launcher.as_deref(), Some("Valorant.EXE"));

        let sample_false_positive = "\"not-valorant.exe\",\"1234\",\"Console\",\"1\",\"10,000 K\"";
        let no_match = find_matching_process_in_tasklist_csv(
            sample_false_positive,
            &["valorant-win64-shipping.exe", "valorant.exe"],
        );
        assert!(no_match.is_none());
    }
}
