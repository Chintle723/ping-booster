import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Cpu,
  Crosshair,
  Gamepad2,
  Gauge,
  Globe,
  Network,
  Power,
  Radar,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Split,
  Swords,
  Trophy,
  Zap,
} from "lucide-react";
import {
  BestRouteResult,
  BufferbloatResult,
  ConnectionState,
  GAME_OPTIONS,
  GameId,
  GameProcessStatus,
  NetworkBoostStatus,
  PingPoint,
  SERVER_OPTIONS,
  ServerId,
  ServerPing,
  ToastItem,
} from "../types";
import { AnimatedPingValue } from "./AnimatedPingValue";
import { PingChart } from "./PingChart";

interface PingTabProps {
  platformOs: string;
  selectedGame: GameId;
  onSelectGame: (id: GameId) => void;
  selectedServer: ServerId;
  onSelectServer: (id: ServerId) => void;
  latestServers: Record<ServerId, ServerPing | undefined>;
  history: Record<ServerId, PingPoint[]>;
  connState: ConnectionState;
  onConnStateChange: (state: ConnectionState) => void;
  connectedSeconds: number;
  onResetConnectedSeconds: () => void;
  bestRoute: BestRouteResult | null;
  onBestRouteChange: (route: BestRouteResult | null) => void;
  networkBoost: NetworkBoostStatus | null;
  onNetworkBoostChange: (status: NetworkBoostStatus | null) => void;
  multiPathEnabled: boolean;
  onToggleMultiPath: () => void;
  backupServer: ServerId;
  onBackupServerChange: (id: ServerId) => void;
  failoverCount: number;
  lastFailoverMsg: string | null;
  bufferbloat: BufferbloatResult | null;
  onBufferbloatChange: (res: BufferbloatResult | null) => void;
  onPushToast: (toast: Omit<ToastItem, "id">) => void;
}

const OPTIMIZE_STEPS = [
  "Đang gửi 5 probe/server quét Singapore, Hong Kong, Tokyo...",
  "Đang chấm điểm tuyến tối ưu (Ping + Jitter × 2)...",
  "Đang bật TCP_NODELAY, QoS DSCP & kiểm tra DNS...",
];

function RobloxIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4 text-rose-500"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M5.4 2.2 21.8 6.4 18.6 21.8 2.2 17.6 5.4 2.2Zm5.2 7.5-.8 3.6 3.6.8.8-3.6-3.6-.8Z" />
    </svg>
  );
}

function GameIcon({ id }: { id: GameId }) {
  switch (id) {
    case "roblox":
      return <RobloxIcon />;
    case "valorant":
      return <Crosshair className="h-4 w-4 text-rose-400" />;
    case "lol":
      return <Swords className="h-4 w-4 text-sky-400" />;
    case "cs2":
      return <Shield className="h-4 w-4 text-amber-400" />;
    case "apex":
      return <Zap className="h-4 w-4 text-pink-400" />;
    case "pubg":
      return <Trophy className="h-4 w-4 text-emerald-400" />;
    case "genshin":
      return <Sparkles className="h-4 w-4 text-indigo-400" />;
  }
}

export function PingTab({
  platformOs,
  selectedGame,
  onSelectGame,
  selectedServer,
  onSelectServer,
  latestServers,
  history,
  connState,
  onConnStateChange,
  connectedSeconds,
  onResetConnectedSeconds,
  bestRoute,
  onBestRouteChange,
  networkBoost,
  onNetworkBoostChange,
  multiPathEnabled,
  onToggleMultiPath,
  backupServer,
  onBackupServerChange,
  failoverCount,
  lastFailoverMsg,
  bufferbloat,
  onBufferbloatChange,
  onPushToast,
}: PingTabProps) {
  const [optStepIdx, setOptStepIdx] = useState(0);
  const [processStatus, setProcessStatus] = useState<GameProcessStatus | null>(
    null,
  );
  const [restoring, setRestoring] = useState(false);
  const [bufferbloatLoading, setBufferbloatLoading] = useState(false);

  const optTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  const currentServerMeta =
    SERVER_OPTIONS.find((s) => s.id === selectedServer) ?? SERVER_OPTIONS[0];
  const currentGameMeta =
    GAME_OPTIONS.find((g) => g.id === selectedGame) ?? GAME_OPTIONS[0];
  const currentPing = latestServers[selectedServer];
  const serverHistory = history[selectedServer] ?? [];

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (optTimerRef.current !== null) {
        window.clearTimeout(optTimerRef.current);
        optTimerRef.current = null;
      }
    };
  }, []);

  // Poll Rust process detector for selected game
  useEffect(() => {
    let cancelled = false;
    const checkProcess = () => {
      invoke<GameProcessStatus>("detect_running_game", {
        gameId: selectedGame,
      })
        .then((res) => {
          if (!cancelled) setProcessStatus(res);
        })
        .catch(() => {});
    };

    checkProcess();
    const timer = window.setInterval(checkProcess, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedGame]);

  async function handleRunBufferbloatTest() {
    if (bufferbloatLoading) return;
    setBufferbloatLoading(true);
    try {
      const res = await invoke<BufferbloatResult>("run_bufferbloat_test");
      if (isMountedRef.current) {
        onBufferbloatChange(res);
      }
    } catch (err) {
      onPushToast({
        title: "Không thể đo Bufferbloat",
        description: String(err),
        variant: "warning",
      });
    } finally {
      if (isMountedRef.current) {
        setBufferbloatLoading(false);
      }
    }
  }

  async function handleConnectToggle() {
    if (connState === "idle") {
      onConnStateChange("optimizing");
      setOptStepIdx(0);

      if (optTimerRef.current !== null) {
        window.clearTimeout(optTimerRef.current);
      }
      optTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setOptStepIdx(1);
      }, 450);

      try {
        const routeResult = await invoke<BestRouteResult>("find_best_route");
        if (optTimerRef.current !== null) {
          window.clearTimeout(optTimerRef.current);
          optTimerRef.current = null;
        }
        onBestRouteChange(routeResult);
        onSelectServer(routeResult.bestServerId);

        if (isMountedRef.current) setOptStepIdx(2);
        const targetProc =
          processStatus?.processName ??
          (platformOs === "windows"
            ? currentGameMeta.windowsProcess
            : currentGameMeta.macosProcess);

        const boostResult = await invoke<NetworkBoostStatus>(
          "apply_network_boost",
          {
            processName: targetProc,
            portSpec: currentGameMeta.portSpec,
          },
        );
        onNetworkBoostChange(boostResult);
        onResetConnectedSeconds();
        onConnStateChange("connected");

        const adminItems = boostResult.items.filter(
          (it) => it.status === "requires_admin",
        );
        if (adminItems.length > 0) {
          const isMac = boostResult.os === "macos";
          onPushToast({
            title: isMac
              ? "Một số tối ưu macOS cần quyền sudo"
              : "Một số tối ưu Windows cần quyền Administrator",
            description: isMac
              ? "Auto Best Route & TCP_NODELAY đã bật. Để tạm tắt AirDrop (awdl0) hoặc đổi DNS hệ thống, hãy cấp quyền trong Terminal:"
              : "Auto Best Route & socket DSCP 0x2E đã bật. Hãy mở ứng dụng với Run as administrator để áp dụng NetQosPolicy/DNS toàn hệ thống.",
            commandHint: isMac ? "sudo ifconfig awdl0 down" : undefined,
            variant: "warning",
          });
        }
      } catch (err) {
        if (optTimerRef.current !== null) {
          window.clearTimeout(optTimerRef.current);
          optTimerRef.current = null;
        }
        onConnStateChange("idle");
        onPushToast({
          title: "Kết nối tối ưu gặp lỗi",
          description: String(err),
          variant: "warning",
        });
      }
    } else if (connState === "connected") {
      await handleRestoreNetwork(true);
    }
  }

  async function handleRestoreNetwork(disconnectToo: boolean) {
    if (restoring) return;
    setRestoring(true);
    try {
      const restored = await invoke<NetworkBoostStatus>(
        "restore_network_settings",
      );
      onNetworkBoostChange(restored);
      if (disconnectToo) {
        onConnStateChange("idle");
        onBestRouteChange(null);
      }
      const needsAdmin = restored.items.some(
        (it) => it.status === "requires_admin",
      );
      if (needsAdmin) {
        onPushToast({
          title: "Cần quyền quản trị khi khôi phục",
          description:
            platformOs === "macos"
              ? "Một số cài đặt cấp hệ thống cần chạy lại với sudo để khôi phục."
              : "Khôi phục DNS hệ thống yêu cầu quyền Administrator.",
          variant: "warning",
        });
      } else {
        onPushToast({
          title: "Đã khôi phục mạng gốc",
          description:
            "Đã bật lại cấu hình mạng mặc định và ngắt tuyến tối ưu an toàn.",
          variant: "success",
        });
      }
    } catch (err) {
      onPushToast({
        title: "Không thể khôi phục mạng",
        description: String(err),
        variant: "warning",
      });
    } finally {
      if (isMountedRef.current) {
        setRestoring(false);
      }
    }
  }

  function handleSelectGame(gameId: GameId, recommendedServer: ServerId) {
    onSelectGame(gameId);
    if (connState !== "connected") {
      onSelectServer(recommendedServer);
    }
  }

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60)
      .toString()
      .padStart(2, "0");
    const secs = (sec % 60).toString().padStart(2, "0");
    return `${mins}:${secs}`;
  };

  const latencyColor =
    currentPing?.latencyMs == null
      ? "text-slate-400"
      : currentPing.latencyMs <= 50
        ? "text-emerald-400"
        : currentPing.latencyMs <= 110
          ? "text-amber-400"
          : "text-rose-400";

  const jitterColor =
    currentPing?.jitterMs == null
      ? "text-slate-400"
      : currentPing.jitterMs <= 5
        ? "text-emerald-400"
        : currentPing.jitterMs <= 15
          ? "text-amber-400"
          : "text-rose-400";

  const lossPct = currentPing?.packetLossPct ?? 0;
  const lossColor =
    currentPing == null
      ? "text-slate-400"
      : lossPct === 0
        ? "text-emerald-400"
        : lossPct <= 20
          ? "text-amber-400"
          : "text-rose-400";

  const clusterOptions = currentGameMeta.supportedServers
    .map((id) => SERVER_OPTIONS.find((s) => s.id === id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
      {/* Left Sidebar Column: Supported Game List */}
      <aside className="glass-card flex flex-col rounded-2xl p-4 md:col-span-4 lg:col-span-3">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gamepad2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Danh sách Game
            </h2>
          </div>
          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
            {GAME_OPTIONS.length}
          </span>
        </div>

        <div className="flex flex-col gap-2">
          {GAME_OPTIONS.map((game) => {
            const isSelected = game.id === selectedGame;
            const isRoblox = game.id === "roblox";
            return (
              <motion.button
                key={game.id}
                type="button"
                onClick={() =>
                  handleSelectGame(game.id, game.recommendedServer)
                }
                whileHover={{ x: 3, scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ type: "spring", stiffness: 420, damping: 26 }}
                className={`relative flex items-center gap-3 overflow-hidden rounded-xl border p-2.5 text-left transition cursor-pointer ${
                  isSelected
                    ? isRoblox
                      ? "border-rose-500/50 bg-white/[0.06] shadow-[0_0_22px_rgba(244,63,94,0.2)]"
                      : "border-emerald-400/50 bg-white/[0.06] shadow-[0_0_22px_rgba(16,185,129,0.16)]"
                    : "border-white/10 bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.04]"
                }`}
              >
                {isSelected && (
                  <motion.div
                    layoutId="activeGameHighlight"
                    className={`pointer-events-none absolute inset-0 bg-gradient-to-r ${game.glowColor}`}
                    transition={{ type: "spring", stiffness: 360, damping: 30 }}
                  />
                )}
                <span
                  className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                    isRoblox
                      ? "border-rose-500/35 bg-rose-500/10"
                      : "border-white/10 bg-slate-950/80"
                  }`}
                >
                  <GameIcon id={game.id} />
                </span>
                <div className="relative z-10 min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-xs font-bold text-white">
                      {game.name}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                        isRoblox
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-white/5 text-slate-400"
                      }`}
                    >
                      {game.tag}
                    </span>
                  </div>
                  <span className="mt-0.5 block truncate text-[10px] text-slate-400">
                    {game.genre}
                  </span>
                </div>
              </motion.button>
            );
          })}
        </div>
      </aside>

      {/* Right Main Area */}
      <div className="space-y-4 md:col-span-8 lg:col-span-9">
        {/* Top Row: Central Connect Radar Hub + Server/Metrics */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Central Connect Radar Button Card */}
          <div className="glass-card relative flex flex-col items-center justify-between overflow-hidden rounded-2xl p-5 lg:col-span-5">
            <motion.div
              animate={{
                opacity: connState === "connected" ? 0.35 : 0.22,
                scale: connState === "optimizing" ? [1, 1.08, 1] : 1,
              }}
              transition={{
                duration: connState === "optimizing" ? 1.4 : 0.6,
                repeat: connState === "optimizing" ? Infinity : 0,
              }}
              className="pointer-events-none absolute -top-12 h-52 w-52 rounded-full blur-3xl"
              style={{
                background:
                  connState === "connected"
                    ? "radial-gradient(circle, #10b981 0%, transparent 70%)"
                    : "radial-gradient(circle, #3b82f6 0%, transparent 70%)",
              }}
            />

            <div className="relative z-10 flex w-full items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <GameIcon id={currentGameMeta.id} />
                <span>{currentGameMeta.name}</span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  connState === "connected"
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                    : connState === "optimizing"
                      ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35"
                      : "bg-white/5 text-slate-400 ring-1 ring-white/10"
                }`}
              >
                {connState === "connected" && (
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                )}
                {connState === "idle" && "Chưa tối ưu"}
                {connState === "optimizing" && "Auto Best Route"}
                {connState === "connected" && "Đã khóa tuyến"}
              </span>
            </div>

            {/* Radar Pulse Rings + Central Connect Button */}
            <div className="relative my-4 flex h-38 w-38 items-center justify-center">
              <AnimatePresence>
                {connState === "optimizing" &&
                  [0, 0.45, 0.9].map((delay) => (
                    <motion.span
                      key={`radar-${delay}`}
                      initial={{ scale: 0.85, opacity: 0.75 }}
                      animate={{ scale: 2.05, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{
                        duration: 1.5,
                        repeat: Infinity,
                        delay,
                        ease: "easeOut",
                      }}
                      className="pointer-events-none absolute h-28 w-28 rounded-full border-2 border-sky-400/70 shadow-[0_0_20px_rgba(56,189,248,0.4)]"
                    />
                  ))}
              </AnimatePresence>

              {connState === "connected" && (
                <motion.span
                  initial={{ scale: 0.95, opacity: 0.4 }}
                  animate={{
                    scale: [1, 1.18, 1],
                    opacity: [0.45, 0.15, 0.45],
                  }}
                  transition={{
                    duration: 2.4,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                  className="pointer-events-none absolute h-32 w-32 rounded-full border border-emerald-400/50 bg-emerald-500/10"
                />
              )}

              <motion.button
                type="button"
                onClick={handleConnectToggle}
                disabled={connState === "optimizing"}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                animate={{
                  backgroundColor:
                    connState === "connected"
                      ? "#10b981"
                      : connState === "optimizing"
                        ? "#0284c7"
                        : "#2563eb",
                  boxShadow:
                    connState === "connected"
                      ? "0 0 38px rgba(16, 185, 129, 0.55)"
                      : connState === "optimizing"
                        ? "0 0 38px rgba(56, 189, 248, 0.55)"
                        : "0 0 28px rgba(37, 99, 235, 0.42)",
                }}
                transition={{ duration: 0.5, ease: "easeInOut" }}
                className="relative z-10 flex h-28 w-28 flex-col items-center justify-center rounded-full border border-white/25 text-white cursor-pointer disabled:cursor-wait"
              >
                {connState === "optimizing" ? (
                  <Radar className="mb-1 h-6 w-6 animate-spin" />
                ) : (
                  <Power className="mb-1 h-6 w-6" />
                )}
                <span className="text-xs font-extrabold tracking-wider">
                  {connState === "idle" && "KẾT NỐI"}
                  {connState === "optimizing" && "ĐANG QUÉT"}
                  {connState === "connected" && "ĐÃ BẬT"}
                </span>
                {connState === "connected" && (
                  <span className="mt-0.5 text-[10px] font-medium text-emerald-950">
                    Bấm để ngắt
                  </span>
                )}
              </motion.button>
            </div>

            <div className="relative z-10 w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-center text-[11px]">
              {connState === "idle" && (
                <span className="text-slate-400">
                  Bấm <strong className="text-white">KẾT NỐI</strong> để tự động
                  chọn tuyến tốt nhất &amp; bật Boost
                </span>
              )}
              {connState === "optimizing" && (
                <span className="block font-medium text-sky-300">
                  {OPTIMIZE_STEPS[optStepIdx]}
                </span>
              )}
              {connState === "connected" && (
                <div className="flex items-center justify-between text-emerald-300">
                  <span className="font-semibold">
                    Đã khóa: {currentServerMeta.shortLabel}
                    {bestRoute?.bestScore != null
                      ? ` (${bestRoute.bestScore} đ)`
                      : ""}
                  </span>
                  <span className="font-mono text-slate-200">
                    {formatDuration(connectedSeconds)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Server Selector + 3-Stat Telemetry */}
          <div className="flex flex-col justify-between gap-3.5 lg:col-span-7">
            <div className="glass-card rounded-2xl p-4">
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="server-select"
                  className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400"
                >
                  <Globe className="h-3.5 w-3.5 text-sky-400" />
                  Cụm máy chủ ({currentGameMeta.name})
                </label>
                <span className="text-[11px] text-slate-400">
                  {currentServerMeta.regionLabel}
                </span>
              </div>

              <select
                id="server-select"
                value={selectedServer}
                onChange={(e) => onSelectServer(e.target.value as ServerId)}
                className="w-full rounded-xl border border-white/10 bg-[#090d16]/90 px-3.5 py-2 text-sm font-medium text-white focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400"
              >
                {clusterOptions.map((server) => {
                  const live = latestServers[server.id]?.latencyMs;
                  return (
                    <option key={server.id} value={server.id}>
                      {server.name} ({server.host}) —{" "}
                      {live != null ? `${live.toFixed(1)} ms` : "Đang đo..."}
                    </option>
                  );
                })}
              </select>

              <div className="mt-2.5 grid grid-cols-3 gap-2">
                {clusterOptions.map((s) => {
                  const p = latestServers[s.id];
                  const active = s.id === selectedServer;
                  const routeScore = bestRoute?.candidates.find(
                    (c) => c.id === s.id,
                  )?.score;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onSelectServer(s.id)}
                      className={`flex flex-col rounded-xl px-2.5 py-2 text-left transition cursor-pointer ${
                        active
                          ? "border border-emerald-400/40 bg-emerald-500/10"
                          : "border border-white/10 bg-white/[0.02] hover:bg-white/5"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[11px] font-semibold text-slate-200">
                          {s.name}
                        </span>
                        {routeScore != null &&
                          active &&
                          connState === "connected" && (
                            <span className="rounded bg-emerald-500/20 px-1 text-[9px] font-bold text-emerald-300">
                              Best
                            </span>
                          )}
                      </div>
                      <span className="mt-0.5 font-mono text-xs font-bold text-emerald-400">
                        {p?.latencyMs != null
                          ? `${p.latencyMs.toFixed(1)} ms`
                          : "Timeout"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3 Real-time Probe Metrics: Ping | Jitter | Packet Loss */}
            <div className="grid grid-cols-3 gap-3">
              <div className="glass-card rounded-2xl p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">
                    {connState === "connected" ? "Ping tối ưu" : "Ping gốc"}
                  </span>
                  <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    :{currentPing?.portUsed ?? "443"}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <AnimatedPingValue
                    value={currentPing?.latencyMs}
                    className={`text-2xl font-extrabold tracking-tight ${latencyColor}`}
                  />
                  <span className="text-xs font-medium text-slate-400">ms</span>
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  TB 5 probe ({currentPing?.successfulProbes ?? 0}/
                  {currentPing?.totalProbes ?? 5})
                </p>
              </div>

              <div className="glass-card rounded-2xl p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">
                    Jitter
                  </span>
                  <Activity className="h-3.5 w-3.5 text-sky-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <AnimatedPingValue
                    value={currentPing?.jitterMs}
                    className={`text-2xl font-extrabold tracking-tight ${jitterColor}`}
                  />
                  <span className="text-xs font-medium text-slate-400">ms</span>
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  Độ lệch chuẩn 5 mẫu
                </p>
              </div>

              <div className="glass-card rounded-2xl p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">
                    Packet Loss
                  </span>
                  <AlertTriangle
                    className={`h-3.5 w-3.5 ${
                      lossPct === 0 ? "text-emerald-400" : "text-amber-400"
                    }`}
                  />
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span
                    className={`font-mono text-2xl font-extrabold tracking-tight ${lossColor}`}
                  >
                    {currentPing != null ? lossPct.toFixed(0) : "--"}
                  </span>
                  <span className="text-xs font-medium text-slate-400">%</span>
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  Tỷ lệ rớt / timeout
                </p>
              </div>
            </div>

            {/* Process Recognition & Port Range Profile Card */}
            <div className="glass-card flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-sky-400" />
                <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white">
                  {processStatus?.processName ??
                    (platformOs === "windows"
                      ? currentGameMeta.windowsProcess
                      : currentGameMeta.macosProcess)}
                </code>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    processStatus?.running
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                      : "bg-white/5 text-slate-400 ring-1 ring-white/10"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      processStatus?.running
                        ? "animate-pulse bg-emerald-400"
                        : "bg-slate-500"
                    }`}
                  />
                  {processStatus?.running ? "Đang chạy" : "Chưa mở"}
                </span>
              </div>

              <div className="flex items-center gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] text-sky-300">
                <Network className="h-3.5 w-3.5" />
                <span>{currentGameMeta.portSpec}</span>
              </div>
            </div>
          </div>
        </div>

        {/* OS Network Boost Panel + Khôi phục button */}
        {networkBoost && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card rounded-2xl p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className={`h-4 w-4 ${
                    networkBoost.active ? "text-emerald-400" : "text-slate-400"
                  }`}
                />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Tối ưu mạng tầng OS ({networkBoost.os.toUpperCase()})
                </span>
                {networkBoost.dnsAfterMs != null && (
                  <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                    DNS tối ưu: {networkBoost.dnsAfterMs.toFixed(1)} ms
                  </span>
                )}
              </div>

              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => handleRestoreNetwork(true)}
                disabled={restoring}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-200 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {restoring ? "Đang khôi phục..." : "Khôi phục"}
              </motion.button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {networkBoost.items.map((item) => {
                const badgeStyle =
                  item.status === "applied"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : item.status === "already_optimal"
                      ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                      : item.status === "restored"
                        ? "bg-white/10 text-slate-300 border-white/15"
                        : "bg-amber-500/15 text-amber-300 border-amber-500/30";
                const badgeText =
                  item.status === "applied"
                    ? "Đã bật"
                    : item.status === "already_optimal"
                      ? "Tối ưu"
                      : item.status === "restored"
                        ? "Đã khôi phục"
                        : "Cần quyền Admin";
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-white/10 bg-[#090d16]/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {item.label}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeStyle}`}
                      >
                        {badgeText}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {item.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* Multi-Path Failover & Bufferbloat Diagnostics Row */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Multi-Path Card */}
          <div className="glass-card flex flex-col justify-between rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Split className="h-4 w-4 text-sky-400" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                    Chế độ Đa Tuyến (Chống rớt gói)
                  </h3>
                </div>
                <p className="text-[11px] text-slate-400">
                  Duy trì 1 tuyến chính + 1 tuyến dự phòng; tự chuyển nóng nếu
                  Packet Loss &gt; 1% hoặc Jitter &gt; 15ms.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={multiPathEnabled}
                onClick={onToggleMultiPath}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
                  multiPathEnabled
                    ? "border-emerald-400/50 bg-emerald-500"
                    : "border-white/15 bg-slate-800"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                    multiPathEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-emerald-500/25 bg-[#090d16]/75 px-3 py-2 text-xs">
                <span className="text-[10px] font-semibold uppercase text-emerald-400">
                  Tuyến chính
                </span>
                <div className="mt-0.5 flex items-center justify-between">
                  <span className="font-semibold text-white">
                    {currentServerMeta.shortLabel}
                  </span>
                  <span className="font-mono text-emerald-400">
                    {currentPing?.latencyMs != null
                      ? `${currentPing.latencyMs.toFixed(1)} ms`
                      : "--"}
                  </span>
                </div>
              </div>

              <div
                className={`rounded-xl border px-3 py-2 text-xs ${
                  multiPathEnabled
                    ? "border-sky-500/30 bg-[#090d16]/75"
                    : "border-white/10 bg-[#090d16]/40 opacity-65"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase text-sky-400">
                    Dự phòng
                  </span>
                  <ArrowRightLeft className="h-3 w-3 text-sky-400" />
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1">
                  <select
                    aria-label="Chọn tuyến dự phòng"
                    value={backupServer}
                    onChange={(e) =>
                      onBackupServerChange(e.target.value as ServerId)
                    }
                    className="bg-transparent font-semibold text-white focus:outline-none"
                  >
                    {SERVER_OPTIONS.filter((s) => s.id !== selectedServer).map(
                      (s) => (
                        <option
                          key={s.id}
                          value={s.id}
                          className="bg-slate-900 text-white"
                        >
                          {s.shortLabel}
                        </option>
                      ),
                    )}
                  </select>
                  <span className="font-mono text-sky-300">
                    {latestServers[backupServer]?.latencyMs != null
                      ? `${latestServers[backupServer]?.latencyMs?.toFixed(1)} ms`
                      : "--"}
                  </span>
                </div>
              </div>
            </div>

            {lastFailoverMsg && (
              <div className="mt-2.5 flex items-center justify-between rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <span>{lastFailoverMsg}</span>
                <span className="font-mono text-[10px] text-amber-300">
                  #{failoverCount}
                </span>
              </div>
            )}
          </div>

          {/* Bufferbloat Test Card */}
          <div className="glass-card flex flex-col justify-between rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Gauge className="h-4 w-4 text-emerald-400" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                    Kiểm tra Bufferbloat (Độ ổn định nội bộ)
                  </h3>
                </div>
                <p className="text-[11px] text-slate-400">
                  {bufferbloat?.summary ??
                    "Đo chênh lệch giữa Ping lúc rảnh và Ping lúc đang tải dữ liệu."}
                </p>
              </div>

              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                onClick={handleRunBufferbloatTest}
                disabled={bufferbloatLoading}
                className="shrink-0 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25 cursor-pointer disabled:opacity-60"
              >
                {bufferbloatLoading ? "Đang đo..." : "Kiểm tra"}
              </motion.button>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <div
                className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border text-xl font-black ${
                  bufferbloat?.grade === "A+" || bufferbloat?.grade === "A"
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.2)]"
                    : bufferbloat?.grade === "B"
                      ? "border-amber-400/40 bg-amber-500/15 text-amber-300"
                      : bufferbloat?.grade === "C"
                        ? "border-rose-400/40 bg-rose-500/15 text-rose-300"
                        : "border-white/10 bg-white/5 text-slate-400"
                }`}
              >
                {bufferbloat?.grade ?? "--"}
              </div>

              <div className="grid flex-1 grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl border border-white/10 bg-[#090d16]/75 px-2.5 py-2">
                  <span className="block text-[10px] text-slate-400">
                    Lúc rảnh
                  </span>
                  <span className="font-mono font-bold text-white">
                    {bufferbloat?.idlePingMs != null
                      ? `${bufferbloat.idlePingMs.toFixed(1)} ms`
                      : "--"}
                  </span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#090d16]/75 px-2.5 py-2">
                  <span className="block text-[10px] text-slate-400">
                    Đang tải
                  </span>
                  <span className="font-mono font-bold text-sky-300">
                    {bufferbloat?.loadedPingMs != null
                      ? `${bufferbloat.loadedPingMs.toFixed(1)} ms`
                      : "--"}
                  </span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#090d16]/75 px-2.5 py-2">
                  <span className="block text-[10px] text-slate-400">
                    Chênh lệch
                  </span>
                  <span className="font-mono font-bold text-emerald-400">
                    {bufferbloat?.deltaMs != null
                      ? `+${bufferbloat.deltaMs.toFixed(1)} ms`
                      : "--"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Real-time Line Chart */}
        <PingChart
          points={serverHistory}
          isConnected={connState === "connected"}
          isOptimizing={connState === "optimizing"}
          serverName={`${currentServerMeta.name} (${currentServerMeta.host})`}
        />
      </div>
    </div>
  );
}
