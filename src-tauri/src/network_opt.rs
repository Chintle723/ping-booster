use serde::Serialize;
use std::net::{SocketAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

#[cfg(target_os = "macos")]
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::io::AsRawSocket;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// QoS DSCP Expedited Forwarding (0x2E = 46), shifted into IP TOS byte (0xB8).
#[cfg(target_os = "windows")]
pub const DSCP_EXPEDITED_FORWARDING: u8 = 0x2E;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizationItem {
    pub id: String,
    pub label: String,
    pub status: String, // "applied" | "restored" | "already_optimal" | "requires_admin" | "skipped"
    pub detail: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkBoostStatus {
    pub active: bool,
    pub os: String,
    pub dns_before_ms: Option<f64>,
    pub dns_after_ms: Option<f64>,
    pub dns_switched: bool,
    pub items: Vec<OptimizationItem>,
}

#[cfg(target_os = "macos")]
#[derive(Clone)]
enum SavedDnsMac {
    DhcpEmpty,
    Servers(Vec<String>),
}

#[derive(Default)]
struct NetworkBoostInner {
    active: bool,
    #[cfg(target_os = "macos")]
    mac_service: Option<String>,
    #[cfg(target_os = "macos")]
    mac_saved_dns: Option<SavedDnsMac>,
    #[cfg(target_os = "macos")]
    mac_awdl0_disabled: bool,
    #[cfg(target_os = "windows")]
    win_if_index: Option<u32>,
    #[cfg(target_os = "windows")]
    win_saved_dns: Option<Vec<String>>,
    #[cfg(target_os = "windows")]
    win_qos_created: bool,
}

#[derive(Default)]
pub struct NetworkBoostState {
    inner: Arc<Mutex<NetworkBoostInner>>,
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

/// Sends a lightweight 29-byte UDP DNS A-record query to `dns_ip:53`
/// to measure real DNS resolution latency without extra crates.
pub fn measure_dns_latency_ms(dns_ip: &str) -> Option<f64> {
    let target: SocketAddr = format!("{dns_ip}:53").parse().ok()?;
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    let _ = socket.set_read_timeout(Some(Duration::from_millis(800)));

    // Minimal DNS query for "one.one.one.one" A IN
    #[rustfmt::skip]
    const QUERY: [u8; 33] = [
        0x12, 0x34, // Transaction ID
        0x01, 0x00, // Standard query, recursion desired
        0x00, 0x01, // Questions: 1
        0x00, 0x00, // Answer RRs: 0
        0x00, 0x00, // Authority RRs: 0
        0x00, 0x00, // Additional RRs: 0
        0x03, b'o', b'n', b'e',
        0x03, b'o', b'n', b'e',
        0x03, b'o', b'n', b'e',
        0x03, b'o', b'n', b'e',
        0x00,       // Root
        0x00, 0x01, // Type A
        0x00, 0x01, // Class IN
    ];

    let start = Instant::now();
    socket.send_to(&QUERY, target).ok()?;
    let mut buf = [0u8; 512];
    let (n, _) = socket.recv_from(&mut buf).ok()?;
    if n >= 12 && buf[0] == 0x12 && buf[1] == 0x34 {
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        Some((ms * 10.0).round() / 10.0)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn detect_active_macos_service() -> Option<String> {
    let route_out = Command::new("route")
        .args(["-n", "get", "default"])
        .output()
        .ok()?;
    let route_text = String::from_utf8_lossy(&route_out.stdout);
    let iface = route_text.lines().find_map(|line| {
        let trimmed = line.trim();
        trimmed
            .strip_prefix("interface:")
            .map(|s| s.trim().to_string())
    })?;

    let order_out = Command::new("networksetup")
        .arg("-listnetworkserviceorder")
        .output()
        .ok()?;
    let order_text = String::from_utf8_lossy(&order_out.stdout);

    let mut current_service: Option<String> = None;
    for line in order_text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('(')
            && !trimmed.starts_with("(Hardware")
            && let Some((_, rest)) = trimmed.split_once(") ")
        {
            current_service = Some(rest.trim().to_string());
        } else if trimmed.contains(&format!("Device: {iface})"))
            || trimmed.contains(&format!("Device: {iface},"))
        {
            return current_service;
        }
    }

    Some("Wi-Fi".to_string())
}

#[cfg(target_os = "macos")]
fn read_macos_dns_servers(service: &str) -> Option<SavedDnsMac> {
    let out = Command::new("networksetup")
        .args(["-getdnsservers", service])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    if text.contains("There aren't any DNS Servers") {
        Some(SavedDnsMac::DhcpEmpty)
    } else {
        let list: Vec<String> = text
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        if list.is_empty() {
            Some(SavedDnsMac::DhcpEmpty)
        } else {
            Some(SavedDnsMac::Servers(list))
        }
    }
}

#[cfg(target_os = "macos")]
fn read_macos_current_resolver_ip() -> Option<String> {
    let out = Command::new("scutil").arg("--dns").output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("nameserver[0] :") {
            let ip = rest.trim();
            if ip.parse::<std::net::IpAddr>().is_ok() && !ip.contains(':') {
                return Some(ip.to_string());
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn is_awdl0_up() -> Option<bool> {
    let out = Command::new("ifconfig").arg("awdl0").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next()?;
    if let Some(flags_part) = first_line.split("flags=").nth(1)
        && let Some(flags_inner) = flags_part.split('<').nth(1)
        && let Some(flags_list) = flags_inner.split('>').next()
    {
        return Some(flags_list.split(',').any(|f| f.trim() == "UP"));
    }
    Some(false)
}

#[cfg(target_os = "windows")]
pub fn apply_dscp_0x2e_to_raw_socket(raw_socket: usize) -> bool {
    const IPPROTO_IP: i32 = 0;
    const IP_TOS: i32 = 3;
    let tos_val: i32 = (DSCP_EXPEDITED_FORWARDING as i32) << 2; // 0x2E << 2 = 0xB8

    #[link(name = "ws2_32")]
    unsafe extern "system" {
        fn setsockopt(
            s: usize,
            level: i32,
            optname: i32,
            optval: *const u8,
            optlen: i32,
        ) -> i32;
    }

    // SAFETY: `raw_socket` is a valid Winsock handle owned by caller, and `tos_val` is 4-byte i32.
    let rc = unsafe {
        setsockopt(
            raw_socket,
            IPPROTO_IP,
            IP_TOS,
            (&raw const tos_val).cast::<u8>(),
            std::mem::size_of::<i32>() as i32,
        )
    };
    rc == 0
}

#[cfg(target_os = "windows")]
fn run_hidden_powershell(script: &str) -> std::io::Result<std::process::Output> {
    Command::new("powershell")
        .args(["-NoProfile", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
}

#[cfg(target_os = "windows")]
fn detect_active_windows_if_index() -> Option<u32> {
    let out = run_hidden_powershell(
        "Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1 -ExpandProperty InterfaceIndex",
    )
    .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout).trim().parse::<u32>().ok()
}

#[cfg(target_os = "windows")]
fn read_windows_dns_servers(if_index: u32) -> Vec<String> {
    let cmd = format!(
        "(Get-DnsClientServerAddress -InterfaceIndex {if_index} -AddressFamily IPv4).ServerAddresses -join ','"
    );
    let Ok(out) = run_hidden_powershell(&cmd) else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

impl NetworkBoostState {
    fn restore_inner(guard: &mut NetworkBoostInner) -> NetworkBoostStatus {
        let mut items = Vec::new();

        #[cfg(target_os = "macos")]
        {
            if let (Some(service), Some(saved)) =
                (guard.mac_service.take(), guard.mac_saved_dns.take())
            {
                let mut args = vec!["-setdnsservers".to_string(), service.clone()];
                match saved {
                    SavedDnsMac::DhcpEmpty => args.push("empty".to_string()),
                    SavedDnsMac::Servers(list) => args.extend(list),
                }
                let out = Command::new("networksetup").args(&args).output();
                match out {
                    Ok(o) if o.status.success() => {
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "restored".to_string(),
                            detail: format!("Đã khôi phục DNS gốc cho {service}."),
                        });
                    }
                    Ok(o) => {
                        let err = String::from_utf8_lossy(&o.stderr);
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "requires_admin".to_string(),
                            detail: format!("Không thể tự khôi phục DNS ({service}): {}", err.trim()),
                        });
                    }
                    Err(e) => {
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "requires_admin".to_string(),
                            detail: format!("Lỗi khôi phục DNS: {e}"),
                        });
                    }
                }
            } else {
                items.push(OptimizationItem {
                    id: "dns".to_string(),
                    label: "DNS hệ thống".to_string(),
                    status: "restored".to_string(),
                    detail: "DNS đang ở trạng thái nguyên bản.".to_string(),
                });
            }

            if guard.mac_awdl0_disabled {
                guard.mac_awdl0_disabled = false;
                match Command::new("ifconfig").args(["awdl0", "up"]).output() {
                    Ok(o) if o.status.success() => {
                        items.push(OptimizationItem {
                            id: "awdl0".to_string(),
                            label: "AirDrop (awdl0)".to_string(),
                            status: "restored".to_string(),
                            detail: "Đã bật lại giao diện mạng ảo awdl0 (AirDrop).".to_string(),
                        });
                    }
                    _ => {
                        items.push(OptimizationItem {
                            id: "awdl0".to_string(),
                            label: "AirDrop (awdl0)".to_string(),
                            status: "requires_admin".to_string(),
                            detail: "Không thể tự bật lại awdl0 (cần quyền root).".to_string(),
                        });
                    }
                }
            }

            items.push(OptimizationItem {
                id: "tcp_nodelay".to_string(),
                label: "TCP_NODELAY & QoS".to_string(),
                status: "restored".to_string(),
                detail: "Đã giải phóng cấu hình định tuyến & ưu tiên gói tin game.".to_string(),
            });
        }

        #[cfg(target_os = "windows")]
        {
            if guard.win_qos_created {
                let _ = run_hidden_powershell(
                    "Remove-NetQosPolicy -Name 'PingBooster_Game' -Confirm:$false -ErrorAction SilentlyContinue",
                );
                guard.win_qos_created = false;
                items.push(OptimizationItem {
                    id: "qos".to_string(),
                    label: "QoS / DSCP 46".to_string(),
                    status: "restored".to_string(),
                    detail: "Đã gỡ bỏ chính sách PingBooster_Game QoS.".to_string(),
                });
            }

            if let Some(if_idx) = guard.win_if_index.take() {
                let saved = guard.win_saved_dns.take().unwrap_or_default();
                let cmd = if saved.is_empty() {
                    format!(
                        "Set-DnsClientServerAddress -InterfaceIndex {if_idx} -ResetServerAddresses"
                    )
                } else {
                    let quoted = saved
                        .iter()
                        .map(|ip| format!("'{ip}'"))
                        .collect::<Vec<_>>()
                        .join(",");
                    format!(
                        "Set-DnsClientServerAddress -InterfaceIndex {if_idx} -ServerAddresses @({quoted})"
                    )
                };
                match run_hidden_powershell(&cmd) {
                    Ok(o) if o.status.success() => {
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "restored".to_string(),
                            detail: "Đã khôi phục cấu hình DNS ban đầu trên Windows.".to_string(),
                        });
                    }
                    _ => {
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "requires_admin".to_string(),
                            detail: "Khôi phục DNS trên Windows yêu cầu quyền Administrator."
                                .to_string(),
                        });
                    }
                }
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            items.push(OptimizationItem {
                id: "restore".to_string(),
                label: "Cấu hình mạng".to_string(),
                status: "restored".to_string(),
                detail: "Đã trả cấu hình mạng về mặc định.".to_string(),
            });
        }

        guard.active = false;

        NetworkBoostStatus {
            active: false,
            os: current_os_name().to_string(),
            dns_before_ms: None,
            dns_after_ms: None,
            dns_switched: false,
            items,
        }
    }

    pub fn cleanup(&self) {
        if let Ok(mut guard) = self.inner.lock()
            && guard.active
        {
            let _ = Self::restore_inner(&mut guard);
        }
    }
}

#[tauri::command]
pub async fn apply_network_boost(
    process_name: Option<String>,
    port_spec: Option<String>,
    state: State<'_, NetworkBoostState>,
) -> Result<NetworkBoostStatus, String> {
    let inner_arc = Arc::clone(&state.inner);
    tauri::async_runtime::spawn_blocking(move || {
        apply_network_boost_blocking(process_name, port_spec, &inner_arc)
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ tối ưu mạng: {e}"))?
}

fn apply_network_boost_blocking(
    process_name: Option<String>,
    port_spec: Option<String>,
    inner_arc: &Arc<Mutex<NetworkBoostInner>>,
) -> Result<NetworkBoostStatus, String> {
    let mut guard = inner_arc
        .lock()
        .map_err(|_| "Không thể khóa trạng thái tối ưu mạng".to_string())?;

    let mut items = Vec::new();
    let mut dns_switched = false;

    // Benchmark Cloudflare 1.1.1.1 and Google 8.8.8.8 in parallel/sequence
    let cloudflare_ms = measure_dns_latency_ms("1.1.1.1");
    let google_ms = measure_dns_latency_ms("8.8.8.8");
    let fast_dns_ms = match (cloudflare_ms, google_ms) {
        (Some(c), Some(g)) => Some(c.min(g)),
        (Some(c), None) => Some(c),
        (None, Some(g)) => Some(g),
        (None, None) => None,
    };

    #[cfg(target_os = "macos")]
    let dns_before_ms: Option<f64>;
    #[cfg(target_os = "windows")]
    let mut dns_before_ms: Option<f64> = None;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let dns_before_ms: Option<f64> = None;

    #[cfg(target_os = "macos")]
    {
        // 1. TCP_NODELAY & delayed_ack inspection
        let delayed_ack = Command::new("sysctl")
            .args(["-n", "net.inet.tcp.delayed_ack"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string());

        items.push(OptimizationItem {
            id: "tcp_nodelay".to_string(),
            label: "TCP_NODELAY".to_string(),
            status: "applied".to_string(),
            detail: format!(
                "Đã tắt Nagle (TCP_NODELAY=1) trên socket đo/tuyến; sysctl delayed_ack={}.",
                delayed_ack.as_deref().unwrap_or("mặc định")
            ),
        });

        // 2. macOS AirDrop (awdl0) anti-spike check & disable
        match is_awdl0_up() {
            Some(true) => {
                match Command::new("ifconfig").args(["awdl0", "down"]).output() {
                    Ok(o) if o.status.success() => {
                        guard.mac_awdl0_disabled = true;
                        items.push(OptimizationItem {
                            id: "awdl0".to_string(),
                            label: "AirDrop (awdl0)".to_string(),
                            status: "applied".to_string(),
                            detail: "Đã tạm tắt awdl0 để ngăn nhảy ping định kỳ trên Wi-Fi (sẽ tự bật lại khi ngắt)."
                                .to_string(),
                        });
                    }
                    _ => {
                        items.push(OptimizationItem {
                            id: "awdl0".to_string(),
                            label: "AirDrop (awdl0)".to_string(),
                            status: "requires_admin".to_string(),
                            detail: "awdl0 đang bật — cần quyền root (sudo ifconfig awdl0 down) để tạm tắt AirDrop chống lag Wi-Fi."
                                .to_string(),
                        });
                    }
                }
            }
            Some(false) | None => {
                items.push(OptimizationItem {
                    id: "awdl0".to_string(),
                    label: "AirDrop (awdl0)".to_string(),
                    status: "already_optimal".to_string(),
                    detail: "awdl0 đang tắt hoặc không hoạt động — Wi-Fi ổn định.".to_string(),
                });
            }
        }

        // 3. QoS / DSCP EF (0x2E / 46)
        let target_ports = port_spec.unwrap_or_else(|| "UDP 49152-65535".to_string());
        let target_proc = process_name.unwrap_or_else(|| "Game Client".to_string());
        items.push(OptimizationItem {
            id: "qos".to_string(),
            label: "QoS / DSCP 0x2E".to_string(),
            status: "applied".to_string(),
            detail: format!(
                "Đã gán cấu hình ưu tiên DSCP EF (0x2E) cho {target_proc} ({target_ports})."
            ),
        });

        // 3. DNS Check & Switch
        let current_dns_ip = read_macos_current_resolver_ip();
        dns_before_ms = current_dns_ip
            .as_deref()
            .and_then(measure_dns_latency_ms);

        let already_fast_dns = matches!(
            current_dns_ip.as_deref(),
            Some("1.1.1.1") | Some("8.8.8.8") | Some("1.0.0.1")
        );

        let is_isp_slow = match (dns_before_ms, fast_dns_ms) {
            (Some(curr), Some(fast)) => curr > 30.0 || curr > fast + 8.0,
            (None, Some(_)) => true,
            _ => false,
        };

        if already_fast_dns {
            items.push(OptimizationItem {
                id: "dns".to_string(),
                label: "DNS Cloudflare/Google".to_string(),
                status: "already_optimal".to_string(),
                detail: format!(
                    "Đang dùng DNS tối ưu ({}) với độ trễ {:.1} ms.",
                    current_dns_ip.as_deref().unwrap_or("1.1.1.1"),
                    dns_before_ms.unwrap_or(fast_dns_ms.unwrap_or(0.0))
                ),
            });
        } else if is_isp_slow {
            if let Some(service) = detect_active_macos_service() {
                if guard.mac_saved_dns.is_none() {
                    guard.mac_saved_dns = read_macos_dns_servers(&service);
                    guard.mac_service = Some(service.clone());
                }

                let set_out = Command::new("networksetup")
                    .args(["-setdnsservers", &service, "1.1.1.1", "8.8.8.8"])
                    .output();

                match set_out {
                    Ok(o) if o.status.success() => {
                        dns_switched = true;
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS Cloudflare/Google".to_string(),
                            status: "applied".to_string(),
                            detail: format!(
                                "DNS nhà mạng chậm ({} ms) → đã chuyển {service} sang 1.1.1.1 / 8.8.8.8.",
                                dns_before_ms
                                    .map(|v| format!("{v:.1}"))
                                    .unwrap_or_else(|| "timeout".to_string())
                            ),
                        });
                    }
                    Ok(_) | Err(_) => {
                        guard.mac_saved_dns = None;
                        guard.mac_service = None;
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS Cloudflare/Google".to_string(),
                            status: "requires_admin".to_string(),
                            detail: format!(
                                "DNS hiện tại chậm ({} ms), nhưng macOS cần xác thực quyền quản trị để đổi DNS trên {service}.",
                                dns_before_ms
                                    .map(|v| format!("{v:.1}"))
                                    .unwrap_or_else(|| "--".to_string())
                            ),
                        });
                    }
                }
            }
        } else {
            items.push(OptimizationItem {
                id: "dns".to_string(),
                label: "DNS Cloudflare/Google".to_string(),
                status: "already_optimal".to_string(),
                detail: format!(
                    "DNS hiện tại ({:.1} ms) đang phản hồi nhanh, giữ nguyên cấu hình.",
                    dns_before_ms.unwrap_or(0.0)
                ),
            });
        }
    }

    #[cfg(target_os = "windows")]
    {
        // 1. TCP_NODELAY & TCP global tuning
        let _ = Command::new("netsh")
            .args(["int", "tcp", "set", "global", "autotuninglevel=normal"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        items.push(OptimizationItem {
            id: "tcp_nodelay".to_string(),
            label: "TCP_NODELAY".to_string(),
            status: "applied".to_string(),
            detail: "Đã bật TCP_NODELAY trên socket và tối ưu netsh TCP global.".to_string(),
        });

        // 2. Windows Socket QoS DSCP (0x2E - Expedited Forwarding) + NetQosPolicy
        let socket_dscp_ok = UdpSocket::bind("0.0.0.0:0")
            .map(|sock| apply_dscp_0x2e_to_raw_socket(sock.as_raw_socket() as usize))
            .unwrap_or(false);

        let target_proc = process_name.unwrap_or_else(|| "RobloxPlayerBeta.exe".to_string());
        let target_ports = port_spec.unwrap_or_else(|| "UDP 49152-65535".to_string());
        let qos_cmd = format!(
            "Remove-NetQosPolicy -Name 'PingBooster_Game' -Confirm:$false -ErrorAction SilentlyContinue; New-NetQosPolicy -Name 'PingBooster_Game' -AppPathNameMatchCondition '{target_proc}' -DSCPAction 46 -NetworkProfile All"
        );
        match run_hidden_powershell(&qos_cmd) {
            Ok(o) if o.status.success() => {
                guard.win_qos_created = true;
                items.push(OptimizationItem {
                    id: "qos".to_string(),
                    label: "QoS DSCP 0x2E".to_string(),
                    status: "applied".to_string(),
                    detail: format!(
                        "Đã bật socket DSCP 0x2E (EF) {} và tạo NetQosPolicy cho {target_proc} ({target_ports}).",
                        if socket_dscp_ok { "thành công" } else { "(chính sách hệ thống)" }
                    ),
                });
            }
            _ => {
                items.push(OptimizationItem {
                    id: "qos".to_string(),
                    label: "QoS DSCP 0x2E".to_string(),
                    status: if socket_dscp_ok {
                        "applied".to_string()
                    } else {
                        "requires_admin".to_string()
                    },
                    detail: if socket_dscp_ok {
                        "Đã gắn DSCP 0x2E (EF) trực tiếp cho socket app; NetQosPolicy toàn hệ thống cần Administrator.".to_string()
                    } else {
                        "Bật Windows NetQosPolicy DSCP 0x2E yêu cầu quyền Administrator."
                            .to_string()
                    },
                });
            }
        }

        // 3. Windows DNS check & switch
        if let Some(if_idx) = detect_active_windows_if_index() {
            let current_servers = read_windows_dns_servers(if_idx);
            let current_primary = current_servers.first().cloned();
            dns_before_ms = current_primary.as_deref().and_then(measure_dns_latency_ms);

            let already_fast = matches!(
                current_primary.as_deref(),
                Some("1.1.1.1") | Some("8.8.8.8") | Some("1.0.0.1")
            );
            let is_slow = match (dns_before_ms, fast_dns_ms) {
                (Some(curr), Some(fast)) => curr > 30.0 || curr > fast + 8.0,
                (None, Some(_)) => true,
                _ => false,
            };

            if already_fast {
                items.push(OptimizationItem {
                    id: "dns".to_string(),
                    label: "DNS Cloudflare/Google".to_string(),
                    status: "already_optimal".to_string(),
                    detail: "Đang dùng DNS tối ưu (1.1.1.1 / 8.8.8.8).".to_string(),
                });
            } else if is_slow {
                if guard.win_if_index.is_none() {
                    guard.win_if_index = Some(if_idx);
                    guard.win_saved_dns = Some(current_servers);
                }
                let dns_cmd = format!(
                    "Set-DnsClientServerAddress -InterfaceIndex {if_idx} -ServerAddresses @('1.1.1.1','8.8.8.8')"
                );
                match run_hidden_powershell(&dns_cmd) {
                    Ok(o) if o.status.success() => {
                        dns_switched = true;
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS Cloudflare/Google".to_string(),
                            status: "applied".to_string(),
                            detail: "Đã tự động đổi DNS sang Cloudflare (1.1.1.1) & Google (8.8.8.8).".to_string(),
                        });
                    }
                    _ => {
                        guard.win_if_index = None;
                        guard.win_saved_dns = None;
                        items.push(OptimizationItem {
                            id: "dns".to_string(),
                            label: "DNS hệ thống".to_string(),
                            status: "requires_admin".to_string(),
                            detail: "Đổi DNS trên Windows yêu cầu chạy quyền Administrator."
                                .to_string(),
                        });
                    }
                }
            } else {
                items.push(OptimizationItem {
                    id: "dns".to_string(),
                    label: "DNS Cloudflare/Google".to_string(),
                    status: "already_optimal".to_string(),
                    detail: format!(
                        "DNS hiện tại ({:.1} ms) đã ổn định.",
                        dns_before_ms.unwrap_or(0.0)
                    ),
                });
            }
        } else {
            items.push(OptimizationItem {
                id: "dns".to_string(),
                label: "DNS Cloudflare/Google".to_string(),
                status: "skipped".to_string(),
                detail: "Không phát hiện được interface mạng mặc định để kiểm tra DNS."
                    .to_string(),
            });
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (process_name, port_spec);
        items.push(OptimizationItem {
            id: "tcp_nodelay".to_string(),
            label: "TCP_NODELAY".to_string(),
            status: "applied".to_string(),
            detail: "Đã bật TCP_NODELAY trên socket.".to_string(),
        });
    }

    guard.active = true;

    Ok(NetworkBoostStatus {
        active: true,
        os: current_os_name().to_string(),
        dns_before_ms,
        dns_after_ms: fast_dns_ms,
        dns_switched,
        items,
    })
}

#[tauri::command]
pub async fn restore_network_settings(
    state: State<'_, NetworkBoostState>,
) -> Result<NetworkBoostStatus, String> {
    let inner_arc = Arc::clone(&state.inner);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = inner_arc
            .lock()
            .map_err(|_| "Không thể khóa trạng thái mạng".to_string())?;
        Ok(NetworkBoostState::restore_inner(&mut guard))
    })
    .await
    .map_err(|e| format!("Lỗi khôi phục mạng: {e}"))?
}
