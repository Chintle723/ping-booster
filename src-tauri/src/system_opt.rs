use serde::Serialize;
use std::sync::Mutex;
use tauri::State;

#[cfg(target_os = "macos")]
use std::process::{Child, Command, Stdio};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(target_os = "windows")]
const WINDOWS_HIGH_PERFORMANCE_GUID: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
#[cfg(target_os = "windows")]
const WINDOWS_BALANCED_GUID: &str = "381b4222-f694-41f0-9a85-ff5bb260df2e";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GamingModeStatus {
    pub enabled: bool,
    pub os: String,
    pub pid: Option<u32>,
    pub detail: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOptimizeResult {
    pub os: String,
    pub total_mb: Option<u64>,
    pub available_before_mb: Option<u64>,
    pub available_after_mb: Option<u64>,
    pub freed_mb: Option<i64>,
    pub requires_elevation: bool,
    pub detail: String,
}

#[derive(Default)]
struct GamingModeInner {
    enabled: bool,
    #[cfg(target_os = "macos")]
    child: Option<Child>,
    #[cfg(target_os = "windows")]
    previous_scheme: Option<String>,
}

#[derive(Default)]
pub struct GamingModeState {
    inner: Mutex<GamingModeInner>,
}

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

#[cfg(target_os = "windows")]
fn run_hidden_command(program: &str, args: &[&str]) -> std::io::Result<std::process::Output> {
    Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
}

#[cfg(target_os = "windows")]
fn read_active_power_scheme() -> Option<String> {
    let output = run_hidden_command("powercfg", &["/getactivescheme"]).ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.split_whitespace()
        .find(|token| token.len() == 36 && token.chars().filter(|&c| c == '-').count() == 4)
        .map(|s| s.to_string())
}

impl GamingModeState {
    pub fn cleanup(&self) {
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };

        #[cfg(target_os = "macos")]
        if let Some(mut child) = guard.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }

        #[cfg(target_os = "windows")]
        if guard.enabled {
            let target = guard
                .previous_scheme
                .take()
                .unwrap_or_else(|| WINDOWS_BALANCED_GUID.to_string());
            let _ = run_hidden_command("powercfg", &["/setactive", &target]);
        }

        guard.enabled = false;
    }
}

#[tauri::command]
pub fn get_platform_os() -> String {
    current_os_name().to_string()
}

#[tauri::command]
pub fn get_gaming_mode_status(state: State<'_, GamingModeState>) -> GamingModeStatus {
    #[cfg(target_os = "macos")]
    let mut guard = state.inner.lock().expect("gaming mode mutex poisoned");
    #[cfg(not(target_os = "macos"))]
    let guard = state.inner.lock().expect("gaming mode mutex poisoned");

    #[cfg(target_os = "macos")]
    {
        if let Some(child) = guard.child.as_mut() {
            match child.try_wait() {
                Ok(Some(_)) | Err(_) => {
                    guard.child = None;
                    guard.enabled = false;
                }
                Ok(None) => {
                    guard.enabled = true;
                }
            }
        }
        let pid = guard.child.as_ref().map(|c| c.id());
        let detail = if guard.enabled {
            format!(
                "Đang chạy tiến trình nền caffeinate -disu (PID: {}) chống ngủ & giảm xung.",
                pid.unwrap_or(0)
            )
        } else {
            "Sẵn sàng kích hoạt caffeinate để giữ CPU/mạng ổn định trên macOS.".to_string()
        };
        GamingModeStatus {
            enabled: guard.enabled,
            os: current_os_name().to_string(),
            pid,
            detail,
        }
    }

    #[cfg(target_os = "windows")]
    {
        let detail = if guard.enabled {
            "Đã kích hoạt High Performance power plan trên Windows.".to_string()
        } else {
            "Sẵn sàng chuyển sang chế độ High Performance khi chơi game.".to_string()
        };
        GamingModeStatus {
            enabled: guard.enabled,
            os: current_os_name().to_string(),
            pid: None,
            detail,
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let detail = if guard.enabled {
            "Gaming Mode đang bật.".to_string()
        } else {
            "Gaming Mode đang tắt.".to_string()
        };
        GamingModeStatus {
            enabled: guard.enabled,
            os: current_os_name().to_string(),
            pid: None,
            detail,
        }
    }
}

#[tauri::command]
pub fn set_gaming_mode(
    enable: bool,
    state: State<'_, GamingModeState>,
) -> Result<GamingModeStatus, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Không thể truy cập trạng thái Gaming Mode".to_string())?;

    #[cfg(target_os = "macos")]
    {
        if enable {
            if let Some(child) = guard.child.as_mut()
                && child.try_wait().ok().flatten().is_none()
            {
                let pid = child.id();
                guard.enabled = true;
                return Ok(GamingModeStatus {
                    enabled: true,
                    os: "macos".to_string(),
                    pid: Some(pid),
                    detail: format!(
                        "Đang chạy tiến trình nền caffeinate -disu (PID: {}).",
                        pid
                    ),
                });
            }

            let child = Command::new("caffeinate")
                .args(["-d", "-i", "-s", "-u"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Không thể khởi chạy caffeinate: {e}"))?;

            let pid = child.id();
            guard.child = Some(child);
            guard.enabled = true;

            Ok(GamingModeStatus {
                enabled: true,
                os: "macos".to_string(),
                pid: Some(pid),
                detail: format!(
                    "Đã bật Gaming Mode: caffeinate -disu đang chạy ngầm (PID: {}).",
                    pid
                ),
            })
        } else {
            if let Some(mut child) = guard.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            guard.enabled = false;
            Ok(GamingModeStatus {
                enabled: false,
                os: "macos".to_string(),
                pid: None,
                detail: "Đã tắt Gaming Mode và dừng tiến trình caffeinate.".to_string(),
            })
        }
    }

    #[cfg(target_os = "windows")]
    {
        if enable {
            if guard.previous_scheme.is_none() {
                guard.previous_scheme = read_active_power_scheme();
            }
            let output =
                run_hidden_command("powercfg", &["/setactive", WINDOWS_HIGH_PERFORMANCE_GUID])
                    .map_err(|e| format!("Không thể chạy powercfg: {e}"))?;

            if !output.status.success() {
                let err = String::from_utf8_lossy(&output.stderr);
                return Err(format!("powercfg thất bại: {}", err.trim()));
            }

            guard.enabled = true;
            Ok(GamingModeStatus {
                enabled: true,
                os: "windows".to_string(),
                pid: None,
                detail: "Đã bật High Performance trên Windows (powercfg).".to_string(),
            })
        } else {
            let restore_guid = guard
                .previous_scheme
                .take()
                .unwrap_or_else(|| WINDOWS_BALANCED_GUID.to_string());
            let output = run_hidden_command("powercfg", &["/setactive", &restore_guid])
                .map_err(|e| format!("Không thể khôi phục power plan: {e}"))?;

            if !output.status.success() {
                let err = String::from_utf8_lossy(&output.stderr);
                return Err(format!("Không thể khôi phục powercfg: {}", err.trim()));
            }

            guard.enabled = false;
            Ok(GamingModeStatus {
                enabled: false,
                os: "windows".to_string(),
                pid: None,
                detail: "Đã tắt Gaming Mode và khôi phục power plan ban đầu.".to_string(),
            })
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        guard.enabled = enable;
        Ok(GamingModeStatus {
            enabled: enable,
            os: current_os_name().to_string(),
            pid: None,
            detail: if enable {
                "Gaming Mode đã bật (chế độ tương thích Linux).".to_string()
            } else {
                "Gaming Mode đã tắt.".to_string()
            },
        })
    }
}

#[cfg(target_os = "macos")]
fn read_macos_memory_mb() -> (Option<u64>, Option<u64>) {
    let total_mb = Command::new("sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|bytes| bytes / (1024 * 1024));

    let vm_out = Command::new("vm_stat").output().ok();
    let available_mb = vm_out.and_then(|out| {
        let text = String::from_utf8(out.stdout).ok()?;
        let mut page_size: u64 = 16384;
        let mut free_pages: u64 = 0;
        let mut inactive_pages: u64 = 0;
        let mut speculative_pages: u64 = 0;

        for line in text.lines() {
            if let Some(rest) = line.split("page size of ").nth(1)
                && let Some(num) = rest.split_whitespace().next()
                && let Ok(parsed) = num.parse::<u64>()
            {
                page_size = parsed;
            } else if let Some((k, v)) = line.split_once(':') {
                let count = v.trim().trim_end_matches('.').parse::<u64>().unwrap_or(0);
                match k.trim() {
                    "Pages free" => free_pages = count,
                    "Pages inactive" => inactive_pages = count,
                    "Pages speculative" => speculative_pages = count,
                    _ => {}
                }
            }
        }

        let avail_bytes = (free_pages + inactive_pages + speculative_pages) * page_size;
        Some(avail_bytes / (1024 * 1024))
    });

    (total_mb, available_mb)
}

#[cfg(target_os = "windows")]
fn read_windows_memory_mb() -> (Option<u64>, Option<u64>) {
    let output = run_hidden_command(
        "powershell",
        &[
            "-NoProfile",
            "-Command",
            "$os = Get-CimInstance Win32_OperatingSystem; Write-Output \"$($os.TotalVisibleMemorySize),$($os.FreePhysicalMemory)\"",
        ],
    )
    .ok();

    if let Some(out) = output
        && out.status.success()
        && let Ok(text) = String::from_utf8(out.stdout)
        && let Some((total_kb_s, free_kb_s)) = text.trim().split_once(',')
    {
        let total_mb = total_kb_s.trim().parse::<u64>().ok().map(|kb| kb / 1024);
        let free_mb = free_kb_s.trim().parse::<u64>().ok().map(|kb| kb / 1024);
        return (total_mb, free_mb);
    }

    (None, None)
}

#[tauri::command]
pub async fn get_memory_status() -> MemoryOptimizeResult {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        {
            let (total_mb, available_mb) = read_macos_memory_mb();
            MemoryOptimizeResult {
                os: "macos".to_string(),
                total_mb,
                available_before_mb: available_mb,
                available_after_mb: available_mb,
                freed_mb: None,
                requires_elevation: false,
                detail: "Đã đọc thông số bộ nhớ thực tế qua sysctl & vm_stat.".to_string(),
            }
        }

        #[cfg(target_os = "windows")]
        {
            let (total_mb, available_mb) = read_windows_memory_mb();
            MemoryOptimizeResult {
                os: "windows".to_string(),
                total_mb,
                available_before_mb: available_mb,
                available_after_mb: available_mb,
                freed_mb: None,
                requires_elevation: false,
                detail: "Đã đọc thông số RAM qua Win32_OperatingSystem.".to_string(),
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            MemoryOptimizeResult {
                os: current_os_name().to_string(),
                total_mb: None,
                available_before_mb: None,
                available_after_mb: None,
                freed_mb: None,
                requires_elevation: false,
                detail: "Chế độ tương thích Linux.".to_string(),
            }
        }
    })
    .await
    .unwrap_or_else(|_| MemoryOptimizeResult {
        os: current_os_name().to_string(),
        total_mb: None,
        available_before_mb: None,
        available_after_mb: None,
        freed_mb: None,
        requires_elevation: false,
        detail: "Không thể đọc thông số bộ nhớ.".to_string(),
    })
}

#[tauri::command]
pub async fn optimize_memory() -> MemoryOptimizeResult {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        {
            let (total_mb, before_mb) = read_macos_memory_mb();
            let purge_result = Command::new("purge").output();

            match purge_result {
                Ok(out) if out.status.success() => {
                    let (_, after_mb) = read_macos_memory_mb();
                    let freed = match (before_mb, after_mb) {
                        (Some(b), Some(a)) => Some(a as i64 - b as i64),
                        _ => None,
                    };
                    MemoryOptimizeResult {
                        os: "macos".to_string(),
                        total_mb,
                        available_before_mb: before_mb,
                        available_after_mb: after_mb,
                        freed_mb: freed,
                        requires_elevation: false,
                        detail: "Đã chạy lệnh purge làm sạch disk cache / inactive RAM trên macOS."
                            .to_string(),
                    }
                }
                _ => {
                    let (_, after_mb) = read_macos_memory_mb();
                    MemoryOptimizeResult {
                        os: "macos".to_string(),
                        total_mb,
                        available_before_mb: before_mb,
                        available_after_mb: after_mb,
                        freed_mb: Some(0),
                        requires_elevation: true,
                        detail: "macOS yêu cầu quyền Administrator (sudo purge) để giải phóng disk cache cấp hệ thống. Đã cập nhật số liệu RAM khả dụng mới nhất."
                            .to_string(),
                    }
                }
            }
        }

        #[cfg(target_os = "windows")]
        {
            let (total_mb, before_mb) = read_windows_memory_mb();
            let _ = run_hidden_command("rundll32.exe", &["advapi32.dll,ProcessIdleTasks"]);
            let _ = run_hidden_command(
                "powershell",
                &[
                    "-NoProfile",
                    "-Command",
                    "[System.GC]::Collect(); [System.GC]::WaitForPendingFinalizers()",
                ],
            );
            let (_, after_mb) = read_windows_memory_mb();
            let freed = match (before_mb, after_mb) {
                (Some(b), Some(a)) => Some(a as i64 - b as i64),
                _ => None,
            };

            MemoryOptimizeResult {
                os: "windows".to_string(),
                total_mb,
                available_before_mb: before_mb,
                available_after_mb: after_mb,
                freed_mb: freed,
                requires_elevation: false,
                detail: "Đã kích hoạt ProcessIdleTasks & thu gọn bộ nhớ nền trên Windows."
                    .to_string(),
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            MemoryOptimizeResult {
                os: current_os_name().to_string(),
                total_mb: None,
                available_before_mb: None,
                available_after_mb: None,
                freed_mb: None,
                requires_elevation: false,
                detail: "Tối ưu RAM chưa được hỗ trợ trên nền tảng này.".to_string(),
            }
        }
    })
    .await
    .unwrap_or_else(|_| MemoryOptimizeResult {
        os: current_os_name().to_string(),
        total_mb: None,
        available_before_mb: None,
        available_after_mb: None,
        freed_mb: None,
        requires_elevation: false,
        detail: "Không thể tối ưu bộ nhớ.".to_string(),
    })
}
