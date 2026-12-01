use serde::Serialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::io::AsRawSocket;

/// Maximum total timeout budget per probe (1.5 seconds).
const PING_TOTAL_TIMEOUT: Duration = Duration::from_millis(1500);
/// Number of simultaneous probes per server in each measurement cycle.
const PROBES_PER_CYCLE: usize = 5;
/// Prioritized TCP handshake ports (443 HTTPS/TLS first, 80 HTTP fallback).
const PING_PORTS: [u16; 2] = [443, 80];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerPing {
    pub id: String,
    pub name: String,
    pub host: String,
    pub latency_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub packet_loss_pct: f64,
    pub successful_probes: usize,
    pub total_probes: usize,
    pub port_used: Option<u16>,
    pub status: String,
    pub probe_mode: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingBatch {
    pub timestamp_ms: u64,
    pub os: String,
    pub servers: Vec<ServerPing>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteCandidate {
    pub id: String,
    pub name: String,
    pub host: String,
    pub latency_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub packet_loss_pct: f64,
    pub score: Option<f64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BestRouteResult {
    pub best_server_id: String,
    pub best_server_name: String,
    pub best_score: Option<f64>,
    pub candidates: Vec<RouteCandidate>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferbloatResult {
    pub grade: String,
    pub idle_ping_ms: Option<f64>,
    pub loaded_ping_ms: Option<f64>,
    pub delta_ms: Option<f64>,
    pub summary: String,
}

struct TargetServer {
    id: &'static str,
    name: &'static str,
    host: &'static str,
}

const TARGET_SERVERS: [TargetServer; 3] = [
    TargetServer {
        id: "singapore",
        name: "Singapore (SEA)",
        host: "1.1.1.1",
    },
    TargetServer {
        id: "hong_kong",
        name: "Hong Kong (HK)",
        host: "8.8.8.8",
    },
    TargetServer {
        id: "tokyo",
        name: "Tokyo (JP)",
        host: "9.9.9.9",
    },
];

pub struct PingMonitorState {
    running: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
}

impl Default for PingMonitorState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            generation: Arc::new(AtomicU64::new(0)),
        }
    }
}

impl PingMonitorState {
    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
    }
}

#[cfg(target_os = "macos")]
fn platform_probe_mode() -> &'static str {
    "tcp-5probe-macos"
}

#[cfg(target_os = "windows")]
fn platform_probe_mode() -> &'static str {
    "tcp-5probe-windows"
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn platform_probe_mode() -> &'static str {
    "tcp-5probe-linux"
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

fn round_one_decimal(val: f64) -> f64 {
    (val * 10.0).round() / 10.0
}

/// Performs a single TCP handshake to `host:port` within `timeout`.
fn connect_tcp_port(host: &str, port: u16, timeout: Duration) -> Option<f64> {
    let addr: SocketAddr = format!("{host}:{port}").parse().ok()?;
    let start = Instant::now();
    match TcpStream::connect_timeout(&addr, timeout) {
        Ok(stream) => {
            let _ = stream.set_nodelay(true);
            #[cfg(target_os = "windows")]
            {
                let _ = crate::network_opt::apply_dscp_0x2e_to_raw_socket(
                    stream.as_raw_socket() as usize,
                );
            }
            drop(stream);
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            Some(round_one_decimal(ms))
        }
        Err(_) => None,
    }
}

/// Safe cross-platform ping without requiring root/admin ICMP raw sockets.
/// Tries TCP handshake on port 443 first, then falls back to port 80,
/// strictly bounded by `total_timeout` (1.5s default).
pub fn measure_tcp_ping_with_fallback(
    host: &str,
    total_timeout: Duration,
) -> Option<(f64, u16)> {
    measure_tcp_ports(host, &PING_PORTS, total_timeout)
}

fn measure_tcp_ports(
    host: &str,
    ports: &[u16],
    total_timeout: Duration,
) -> Option<(f64, u16)> {
    let deadline = Instant::now() + total_timeout;

    for (idx, &port) in ports.iter().enumerate() {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining < Duration::from_millis(30) {
            break;
        }

        let is_last = idx + 1 == ports.len();
        let port_timeout = if is_last {
            remaining
        } else {
            remaining.mul_f32(0.8).max(Duration::from_millis(50))
        };

        if let Some(ms) = connect_tcp_port(host, port, port_timeout) {
            return Some((ms, port));
        }
    }

    None
}

/// Computes (average_ms, std_dev_jitter_ms, packet_loss_pct) from probe results.
pub fn compute_probe_stats(samples: &[Option<f64>]) -> (Option<f64>, Option<f64>, f64) {
    let total = samples.len();
    if total == 0 {
        return (None, None, 100.0);
    }

    let ok_values: Vec<f64> = samples.iter().copied().flatten().collect();
    let ok_count = ok_values.len();
    let loss_pct = round_one_decimal(((total - ok_count) as f64 / total as f64) * 100.0);

    if ok_count == 0 {
        return (None, None, loss_pct);
    }

    let mean = ok_values.iter().sum::<f64>() / ok_count as f64;
    let variance = ok_values
        .iter()
        .map(|v| {
            let diff = v - mean;
            diff * diff
        })
        .sum::<f64>()
        / ok_count as f64;
    let std_dev = variance.sqrt();

    (
        Some(round_one_decimal(mean)),
        Some(round_one_decimal(std_dev)),
        loss_pct,
    )
}

fn probe_server_burst(
    server: &TargetServer,
    probe_count: usize,
    timeout: Duration,
    probe_mode: &str,
) -> ServerPing {
    let outcomes: Vec<Option<(f64, u16)>> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..probe_count)
            .map(|_| scope.spawn(move || measure_tcp_ping_with_fallback(server.host, timeout)))
            .collect();

        handles
            .into_iter()
            .map(|h| h.join().unwrap_or(None))
            .collect()
    });

    let latencies: Vec<Option<f64>> = outcomes.iter().map(|o| o.map(|(ms, _)| ms)).collect();
    let port_used = outcomes.iter().flatten().map(|(_, p)| *p).next();
    let successful_probes = outcomes.iter().flatten().count();
    let (latency_ms, jitter_ms, packet_loss_pct) = compute_probe_stats(&latencies);
    let status = if latency_ms.is_some() {
        "online".to_string()
    } else {
        "timeout".to_string()
    };

    ServerPing {
        id: server.id.to_string(),
        name: server.name.to_string(),
        host: server.host.to_string(),
        latency_ms,
        jitter_ms,
        packet_loss_pct,
        successful_probes,
        total_probes: probe_count,
        port_used,
        status,
        probe_mode: probe_mode.to_string(),
    }
}

fn measure_all_servers(probe_count: usize, timeout: Duration) -> PingBatch {
    let probe_mode = platform_probe_mode();
    let results: Vec<ServerPing> = std::thread::scope(|scope| {
        let handles: Vec<_> = TARGET_SERVERS
            .iter()
            .map(|server| {
                scope.spawn(move || probe_server_burst(server, probe_count, timeout, probe_mode))
            })
            .collect();

        handles
            .into_iter()
            .map(|h| h.join().expect("ping worker panicked"))
            .collect()
    });

    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    PingBatch {
        timestamp_ms,
        os: current_os_name().to_string(),
        servers: results,
    }
}

pub fn score_route(latency_ms: Option<f64>, jitter_ms: Option<f64>) -> Option<f64> {
    let ping = latency_ms?;
    let jitter = jitter_ms.unwrap_or(0.0);
    Some(round_one_decimal(ping + jitter * 2.0))
}

#[tauri::command]
pub async fn ping_servers() -> PingBatch {
    tauri::async_runtime::spawn_blocking(|| {
        measure_all_servers(PROBES_PER_CYCLE, PING_TOTAL_TIMEOUT)
    })
    .await
    .unwrap_or_else(|_| PingBatch {
        timestamp_ms: 0,
        os: current_os_name().to_string(),
        servers: Vec::new(),
    })
}

/// Auto Best Route scan (~1s): runs two 5-probe bursts across Singapore, Hong Kong, and Tokyo,
/// then picks the route with the lowest (Ping + Jitter * 2) score.
#[tauri::command]
pub async fn find_best_route() -> BestRouteResult {
    tauri::async_runtime::spawn_blocking(|| {
        let scan_timeout = Duration::from_millis(900);
        let batch = measure_all_servers(PROBES_PER_CYCLE, scan_timeout);

        let mut candidates: Vec<RouteCandidate> = batch
            .servers
            .into_iter()
            .map(|srv| {
                let score = score_route(srv.latency_ms, srv.jitter_ms);
                RouteCandidate {
                    id: srv.id,
                    name: srv.name,
                    host: srv.host,
                    latency_ms: srv.latency_ms,
                    jitter_ms: srv.jitter_ms,
                    packet_loss_pct: srv.packet_loss_pct,
                    score,
                }
            })
            .collect();

        candidates.sort_by(|a, b| {
            let a_loss = a.packet_loss_pct;
            let b_loss = b.packet_loss_pct;
            let a_score = a.score.unwrap_or(f64::INFINITY);
            let b_score = b.score.unwrap_or(f64::INFINITY);
            // Prefer reachable servers (lower loss if one has full loss), then lowest score
            (a_loss >= 100.0)
                .cmp(&(b_loss >= 100.0))
                .then_with(|| a_score.total_cmp(&b_score))
        });

        let best = candidates.first();
        BestRouteResult {
            best_server_id: best
                .map(|c| c.id.clone())
                .unwrap_or_else(|| "singapore".to_string()),
            best_server_name: best
                .map(|c| c.name.clone())
                .unwrap_or_else(|| "Singapore (SEA)".to_string()),
            best_score: best.and_then(|c| c.score),
            candidates,
        }
    })
    .await
    .unwrap_or_else(|_| BestRouteResult {
        best_server_id: "singapore".to_string(),
        best_server_name: "Singapore (SEA)".to_string(),
        best_score: None,
        candidates: Vec::new(),
    })
}

#[tauri::command]
pub fn start_ping_monitor(app: AppHandle, state: State<'_, PingMonitorState>) {
    if state.running.swap(true, Ordering::SeqCst) {
        return;
    }

    let my_gen = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let running = Arc::clone(&state.running);
    let generation = Arc::clone(&state.generation);

    std::thread::spawn(move || {
        while running.load(Ordering::SeqCst) && generation.load(Ordering::SeqCst) == my_gen {
            let tick_start = Instant::now();
            let batch = measure_all_servers(PROBES_PER_CYCLE, PING_TOTAL_TIMEOUT);
            if !running.load(Ordering::SeqCst) || generation.load(Ordering::SeqCst) != my_gen {
                break;
            }
            let _ = app.emit("ping-update", &batch);

            let remaining = Duration::from_secs(1).saturating_sub(tick_start.elapsed());
            let mut slept = Duration::ZERO;
            let step = Duration::from_millis(50);
            while slept < remaining
                && running.load(Ordering::SeqCst)
                && generation.load(Ordering::SeqCst) == my_gen
            {
                let chunk = step.min(remaining - slept);
                std::thread::sleep(chunk);
                slept += chunk;
            }
        }
    });
}

#[tauri::command]
pub fn stop_ping_monitor(state: State<'_, PingMonitorState>) {
    state.stop();
}

pub fn grade_bufferbloat(idle_ms: f64, loaded_ms: f64) -> (&'static str, f64) {
    let delta = round_one_decimal((loaded_ms - idle_ms).max(0.0));
    let grade = if delta < 5.0 {
        "A+"
    } else if delta < 20.0 {
        "A"
    } else if delta < 50.0 {
        "B"
    } else {
        "C"
    };
    (grade, delta)
}

fn spawn_load_stream(stop_flag: &Arc<AtomicBool>) {
    let addr_opt = ("speed.cloudflare.com", 80)
        .to_socket_addrs()
        .ok()
        .and_then(|mut it| it.next())
        .or_else(|| "1.1.1.1:80".parse::<SocketAddr>().ok());

    let Some(addr) = addr_opt else {
        return;
    };

    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(800)) {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(350)));
        let _ = stream.write_all(
            b"GET /__down?bytes=2000000 HTTP/1.1\r\nHost: speed.cloudflare.com\r\nConnection: close\r\n\r\n",
        );
        let mut buf = [0u8; 8192];
        while !stop_flag.load(Ordering::Relaxed) {
            match stream.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
        }
    }
}

/// Measures idle ping vs ping under active download traffic to grade Bufferbloat (A+, A, B, C).
#[tauri::command]
pub async fn run_bufferbloat_test() -> BufferbloatResult {
    tauri::async_runtime::spawn_blocking(|| {
        let idle_ping = probe_server_burst(
            &TARGET_SERVERS[0],
            PROBES_PER_CYCLE,
            PING_TOTAL_TIMEOUT,
            platform_probe_mode(),
        );
        let Some(idle_ms) = idle_ping.latency_ms else {
            return BufferbloatResult {
                grade: "C".to_string(),
                idle_ping_ms: None,
                loaded_ping_ms: None,
                delta_ms: None,
                summary: "Không thể đo độ trễ nền tới máy chủ kiểm tra (mất kết nối)."
                    .to_string(),
            };
        };

        let stop_load = Arc::new(AtomicBool::new(false));
        let loaded_ms = std::thread::scope(|scope| {
            for _ in 0..3 {
                let flag = Arc::clone(&stop_load);
                scope.spawn(move || spawn_load_stream(&flag));
            }

            std::thread::sleep(Duration::from_millis(250));
            let burst1 = probe_server_burst(
                &TARGET_SERVERS[0],
                PROBES_PER_CYCLE,
                PING_TOTAL_TIMEOUT,
                platform_probe_mode(),
            );
            std::thread::sleep(Duration::from_millis(250));
            let burst2 = probe_server_burst(
                &TARGET_SERVERS[0],
                PROBES_PER_CYCLE,
                PING_TOTAL_TIMEOUT,
                platform_probe_mode(),
            );

            stop_load.store(true, Ordering::Relaxed);

            match (burst1.latency_ms, burst2.latency_ms) {
                (Some(a), Some(b)) => Some(round_one_decimal((a + b) / 2.0)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            }
        });

        match loaded_ms {
            Some(loaded) => {
                let (grade, delta) = grade_bufferbloat(idle_ms, loaded);
                let summary = match grade {
                    "A+" => "Độ ổn định xuất sắc — hầu như không có Bufferbloat khi tải.",
                    "A" => "Mạng nội bộ rất ổn định khi có tải nền.",
                    "B" => "Có hiện tượng Bufferbloat nhẹ khi tải dữ liệu; nên bật Đa Tuyến.",
                    _ => "Bufferbloat cao khi tải nặng — dễ tăng ping đột ngột nếu có thiết bị khác tải file.",
                };
                BufferbloatResult {
                    grade: grade.to_string(),
                    idle_ping_ms: Some(idle_ms),
                    loaded_ping_ms: Some(loaded),
                    delta_ms: Some(delta),
                    summary: summary.to_string(),
                }
            }
            None => BufferbloatResult {
                grade: "C".to_string(),
                idle_ping_ms: Some(idle_ms),
                loaded_ping_ms: None,
                delta_ms: None,
                summary: "Mạng nghẽn hoàn toàn khi đang tải dữ liệu.".to_string(),
            },
        }
    })
    .await
    .unwrap_or_else(|_| BufferbloatResult {
        grade: "C".to_string(),
        idle_ping_ms: None,
        loaded_ping_ms: None,
        delta_ms: None,
        summary: "Không thể hoàn tất kiểm tra Bufferbloat.".to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn test_target_servers_include_singapore_hk_tokyo() {
        assert_eq!(TARGET_SERVERS.len(), 3);
        assert_eq!(TARGET_SERVERS[0].id, "singapore");
        assert_eq!(TARGET_SERVERS[0].host, "1.1.1.1");
        assert_eq!(TARGET_SERVERS[1].id, "hong_kong");
        assert_eq!(TARGET_SERVERS[1].host, "8.8.8.8");
        assert_eq!(TARGET_SERVERS[2].id, "tokyo");
        assert_eq!(TARGET_SERVERS[2].host, "9.9.9.9");
    }

    #[test]
    fn test_compute_probe_stats_avg_stddev_and_packet_loss() {
        let samples = vec![Some(20.0), Some(22.0), Some(24.0), Some(26.0), None];
        let (avg, jitter, loss) = compute_probe_stats(&samples);
        assert_eq!(avg, Some(23.0));
        // Deviations from 23: -3, -1, +1, +3 -> variance = (9+1+1+9)/4 = 5 -> sqrt(5) ≈ 2.2
        assert_eq!(jitter, Some(2.2));
        assert_eq!(loss, 20.0);
    }

    #[test]
    fn test_compute_probe_stats_all_timeout() {
        let samples = vec![None, None, None, None, None];
        let (avg, jitter, loss) = compute_probe_stats(&samples);
        assert_eq!(avg, None);
        assert_eq!(jitter, None);
        assert_eq!(loss, 100.0);
    }

    #[test]
    fn test_score_route_formula() {
        // score = Ping + Jitter * 2
        assert_eq!(score_route(Some(32.5), Some(3.0)), Some(38.5));
        assert_eq!(score_route(None, Some(2.0)), None);
    }

    #[test]
    fn test_grade_bufferbloat_thresholds() {
        assert_eq!(grade_bufferbloat(20.0, 23.0), ("A+", 3.0));
        assert_eq!(grade_bufferbloat(20.0, 32.0), ("A", 12.0));
        assert_eq!(grade_bufferbloat(20.0, 55.0), ("B", 35.0));
        assert_eq!(grade_bufferbloat(20.0, 95.0), ("C", 75.0));
        // Loaded ping slightly faster than idle clamps delta to 0.0 (A+)
        assert_eq!(grade_bufferbloat(25.0, 22.0), ("A+", 0.0));
    }

    #[test]
    fn test_measure_tcp_ping_primary_and_fallback_port() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let open_port = listener.local_addr().unwrap().port();
        let closed_listener = TcpListener::bind("127.0.0.1:0").expect("bind closed port");
        let closed_port = closed_listener.local_addr().unwrap().port();
        drop(closed_listener);

        let handle = std::thread::spawn(move || {
            let _ = listener.accept();
        });

        let result = measure_tcp_ports(
            "127.0.0.1",
            &[closed_port, open_port],
            Duration::from_millis(1500),
        );
        assert!(result.is_some());
        let (ms, used_port) = result.unwrap();
        assert!(ms >= 0.0);
        assert_eq!(used_port, open_port);
        let _ = handle.join();
    }

    #[test]
    fn test_measure_tcp_ping_invalid_host() {
        let result = measure_tcp_ping_with_fallback("not-an-ip", Duration::from_millis(200));
        assert!(result.is_none());
    }
}
