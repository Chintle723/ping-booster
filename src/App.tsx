import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import { Activity, Cpu, SlidersHorizontal, Zap } from "lucide-react";
import { AnimatedPingValue } from "./components/AnimatedPingValue";
import { AudioTab } from "./components/AudioTab";
import { PingTab } from "./components/PingTab";
import { SystemTab } from "./components/SystemTab";
import { ToastContainer } from "./components/ToastContainer";
import {
  BestRouteResult,
  BufferbloatResult,
  ConnectionState,
  GAME_OPTIONS,
  GameId,
  NetworkBoostStatus,
  PingBatch,
  PingPoint,
  SERVER_OPTIONS,
  ServerId,
  ServerPing,
  TabId,
  ToastItem,
} from "./types";

const MAX_HISTORY_POINTS = 30;
const DEFAULT_EQ_GAINS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

const TABS: {
  id: TabId;
  label: string;
  icon: typeof Activity;
}[] = [
  { id: "ping", label: "Giảm Ping", icon: Activity },
  { id: "system", label: "Tối ưu hệ thống", icon: Cpu },
  { id: "audio", label: "Âm thanh", icon: SlidersHorizontal },
];

function formatTimeLabel(timestampMs: number): string {
  const d = new Date(timestampMs);
  return d.toLocaleTimeString("vi-VN", {
    hour12: false,
    minute: "2-digit",
    second: "2-digit",
  });
}

function App() {
  const [activeTab, setActiveTab] = useState<TabId>("ping");
  const [platformOs, setPlatformOs] = useState<string>(() =>
    navigator.userAgent.toLowerCase().includes("mac") ? "macos" : "windows",
  );

  // Persistent ping & telemetry state
  const [selectedGame, setSelectedGame] = useState<GameId>("roblox");
  const [selectedServer, setSelectedServer] = useState<ServerId>("singapore");
  const [latestServers, setLatestServers] = useState<
    Record<ServerId, ServerPing | undefined>
  >({
    singapore: undefined,
    hong_kong: undefined,
    tokyo: undefined,
  });
  const [history, setHistory] = useState<Record<ServerId, PingPoint[]>>({
    singapore: [],
    hong_kong: [],
    tokyo: [],
  });

  // Persistent boost & multi-path state (survives tab switching)
  const [connState, setConnState] = useState<ConnectionState>("idle");
  const [connectedSeconds, setConnectedSeconds] = useState(0);
  const [bestRoute, setBestRoute] = useState<BestRouteResult | null>(null);
  const [networkBoost, setNetworkBoost] = useState<NetworkBoostStatus | null>(
    null,
  );
  const [multiPathEnabled, setMultiPathEnabled] = useState(false);
  const [backupServer, setBackupServer] = useState<ServerId>("hong_kong");
  const [failoverCount, setFailoverCount] = useState(0);
  const [lastFailoverMsg, setLastFailoverMsg] = useState<string | null>(null);
  const [bufferbloat, setBufferbloat] = useState<BufferbloatResult | null>(null);

  // Persistent EQ state
  const [eqGains, setEqGains] = useState<number[]>(DEFAULT_EQ_GAINS);
  const [eqPreset, setEqPreset] = useState<string>("flat");

  // Toast notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const lastFailoverAtRef = useRef<number>(0);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 7500);
      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  // Clear all toast timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, []);

  // Safe Tauri ping monitor lifecycle (StrictMode-safe async unlisten)
  useEffect(() => {
    let isDisposed = false;
    let unlisten: (() => void) | undefined;

    const applyBatch = (batch: PingBatch) => {
      if (isDisposed) return;
      const label = formatTimeLabel(batch.timestampMs || Date.now());
      setLatestServers((prev) => {
        const next = { ...prev };
        for (const srv of batch.servers) {
          next[srv.id] = srv;
        }
        return next;
      });

      setHistory((prev) => {
        const next = { ...prev };
        for (const srv of batch.servers) {
          const currentList = prev[srv.id] ?? [];
          const updated = [
            ...currentList,
            {
              timestampMs: batch.timestampMs,
              timeLabel: label,
              latencyMs: srv.latencyMs,
            },
          ];
          next[srv.id] = updated.slice(-MAX_HISTORY_POINTS);
        }
        return next;
      });
    };

    listen<PingBatch>("ping-update", (event) => {
      applyBatch(event.payload);
    }).then((fn) => {
      if (isDisposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    invoke<string>("get_platform_os")
      .then((os) => {
        if (!isDisposed) setPlatformOs(os);
      })
      .catch(() => {});
    invoke<PingBatch>("ping_servers")
      .then(applyBatch)
      .catch(() => {});
    invoke("start_ping_monitor").catch(() => {});

    return () => {
      isDisposed = true;
      if (unlisten) unlisten();
      invoke("stop_ping_monitor").catch(() => {});
    };
  }, []);

  // Connected duration counter (single global interval)
  useEffect(() => {
    if (connState !== "connected") return;
    const timer = window.setInterval(() => {
      setConnectedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [connState]);

  // Ensure backupServer stays distinct from selectedServer
  useEffect(() => {
    if (backupServer === selectedServer) {
      const nextBackup =
        SERVER_OPTIONS.find((s) => s.id !== selectedServer)?.id ?? "hong_kong";
      setBackupServer(nextBackup);
    }
  }, [selectedServer, backupServer]);

  // Multi-Path hot-failover runs continuously even when user switches tabs
  useEffect(() => {
    if (!multiPathEnabled || connState === "optimizing") return;
    const primary = latestServers[selectedServer];
    const backup = latestServers[backupServer];
    if (!primary || !backup || backup.latencyMs == null) return;

    const primaryDegraded =
      primary.packetLossPct > 1 ||
      (primary.jitterMs != null && primary.jitterMs > 15);
    if (!primaryDegraded) return;

    const backupHealthy =
      backup.packetLossPct <= primary.packetLossPct &&
      (backup.packetLossPct <= 1 ||
        (backup.jitterMs ?? 999) < (primary.jitterMs ?? 999));

    const now = Date.now();
    if (backupHealthy && now - lastFailoverAtRef.current > 3000) {
      lastFailoverAtRef.current = now;
      const reason =
        primary.packetLossPct > 1
          ? `Loss ${primary.packetLossPct.toFixed(0)}%`
          : `Jitter ${primary.jitterMs?.toFixed(1)}ms`;
      const prevMeta = SERVER_OPTIONS.find((s) => s.id === selectedServer);
      const nextMeta = SERVER_OPTIONS.find((s) => s.id === backupServer);
      const msg = `Chuyển nóng ${prevMeta?.shortLabel ?? selectedServer} → ${nextMeta?.shortLabel ?? backupServer} (${reason})`;

      setFailoverCount((c) => c + 1);
      setLastFailoverMsg(msg);
      setSelectedServer(backupServer);
      const nextStandby =
        SERVER_OPTIONS.find(
          (s) => s.id !== backupServer && s.id !== selectedServer,
        )?.id ?? selectedServer;
      setBackupServer(nextStandby);

      pushToast({
        title: "Đa tuyến tự động chuyển mạch",
        description: msg,
        variant: "info",
      });
    }
  }, [
    multiPathEnabled,
    connState,
    latestServers,
    selectedServer,
    backupServer,
    pushToast,
  ]);

  const activeLatency = latestServers[selectedServer]?.latencyMs;
  const currentGameName =
    GAME_OPTIONS.find((g) => g.id === selectedGame)?.name ?? "Game";

  return (
    <div className="neon-grid-bg min-h-screen bg-[#090d16] text-slate-100 select-none">
      {/* Custom Overlay Titlebar + Glassmorphic Navigation */}
      <header
        data-tauri-drag-region
        className="sticky top-0 z-30 border-b border-white/10 bg-[#090d16]/75 backdrop-blur-xl"
      >
        <div
          data-tauri-drag-region
          className={`mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 py-3 pr-5 ${
            platformOs === "macos" ? "pl-20" : "pl-5"
          }`}
        >
          {/* Brand Logo */}
          <div data-tauri-drag-region className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-400/30 bg-gradient-to-br from-emerald-400/20 to-sky-500/20 text-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.2)]">
              <Zap className="h-4.5 w-4.5" />
            </div>
            <div data-tauri-drag-region>
              <h1 className="text-sm font-bold tracking-tight text-white">
                Ping Booster
              </h1>
              <p className="text-[11px] text-slate-400">
                {connState === "connected"
                  ? `Đang tối ưu • ${currentGameName}`
                  : "Gaming Network Optimizer"}
              </p>
            </div>
          </div>

          {/* 3 Tabs with smooth sliding layoutId underline */}
          <nav
            aria-label="Chức năng chính"
            className="flex items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.03] p-1 backdrop-blur-md"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                    isActive
                      ? "text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="activeTabPill"
                      transition={{
                        type: "spring",
                        stiffness: 420,
                        damping: 32,
                      }}
                      className="absolute inset-0 rounded-xl border border-white/10 bg-white/[0.08] shadow-inner"
                    />
                  )}
                  <Icon
                    className={`relative z-10 h-3.5 w-3.5 ${
                      isActive ? "text-emerald-400" : "text-slate-400"
                    }`}
                  />
                  <span className="relative z-10">{tab.label}</span>
                  {isActive && (
                    <motion.span
                      layoutId="activeTabUnderline"
                      transition={{
                        type: "spring",
                        stiffness: 420,
                        damping: 32,
                      }}
                      className="absolute bottom-0.5 left-3 right-3 h-0.5 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.7)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Live Ping Pill */}
          <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs backdrop-blur-md sm:flex">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]" />
            <span className="text-slate-400">
              {connState === "connected" ? "Ping tối ưu:" : "Ping gốc:"}
            </span>
            <AnimatedPingValue
              value={activeLatency}
              className="font-mono font-bold text-emerald-400"
            />
            <span className="text-slate-500">ms</span>
          </div>
        </div>
      </header>

      {/* Main Content with AnimatePresence tab transitions */}
      <main className="mx-auto max-w-6xl p-5 sm:p-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {activeTab === "ping" && (
              <PingTab
                platformOs={platformOs}
                selectedGame={selectedGame}
                onSelectGame={setSelectedGame}
                selectedServer={selectedServer}
                onSelectServer={setSelectedServer}
                latestServers={latestServers}
                history={history}
                connState={connState}
                onConnStateChange={setConnState}
                connectedSeconds={connectedSeconds}
                onResetConnectedSeconds={() => setConnectedSeconds(0)}
                bestRoute={bestRoute}
                onBestRouteChange={setBestRoute}
                networkBoost={networkBoost}
                onNetworkBoostChange={setNetworkBoost}
                multiPathEnabled={multiPathEnabled}
                onToggleMultiPath={() => setMultiPathEnabled((v) => !v)}
                backupServer={backupServer}
                onBackupServerChange={setBackupServer}
                failoverCount={failoverCount}
                lastFailoverMsg={lastFailoverMsg}
                bufferbloat={bufferbloat}
                onBufferbloatChange={setBufferbloat}
                onPushToast={pushToast}
              />
            )}
            {activeTab === "system" && <SystemTab onPushToast={pushToast} />}
            {activeTab === "audio" && (
              <AudioTab
                gains={eqGains}
                onGainsChange={setEqGains}
                activePreset={eqPreset}
                onActivePresetChange={setEqPreset}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
