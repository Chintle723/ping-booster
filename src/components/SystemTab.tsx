import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { motion } from "framer-motion";
import {
  Cpu,
  Flame,
  MemoryStick,
  Monitor,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { GamingModeStatus, MemoryOptimizeResult, ToastItem } from "../types";

interface SystemTabProps {
  onPushToast: (toast: Omit<ToastItem, "id">) => void;
}

function formatGb(mb: number | null | undefined): string {
  if (mb == null) return "--";
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function SystemTab({ onPushToast }: SystemTabProps) {
  const [status, setStatus] = useState<GamingModeStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [memInfo, setMemInfo] = useState<MemoryOptimizeResult | null>(null);
  const [memLoading, setMemLoading] = useState(false);

  useEffect(() => {
    invoke<GamingModeStatus>("get_gaming_mode_status")
      .then(setStatus)
      .catch((err) => setError(String(err)));

    invoke<MemoryOptimizeResult>("get_memory_status")
      .then(setMemInfo)
      .catch(() => {});
  }, []);

  async function handleToggleGamingMode() {
    if (loading) return;
    const targetState = !(status?.enabled ?? false);
    setLoading(true);
    setError(null);
    try {
      const next = await invoke<GamingModeStatus>("set_gaming_mode", {
        enable: targetState,
      });
      setStatus(next);
    } catch (err) {
      const msg = String(err);
      setError(msg);
      onPushToast({
        title: "Không thể chuyển Gaming Mode",
        description: msg,
        variant: "warning",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleOptimizeMemory() {
    if (memLoading) return;
    setMemLoading(true);
    try {
      const res = await invoke<MemoryOptimizeResult>("optimize_memory");
      setMemInfo(res);
      if (res.requiresElevation) {
        onPushToast({
          title: "Dọn cache cấp hệ thống cần quyền quản trị",
          description: res.detail,
          commandHint: res.os === "macos" ? "sudo purge" : undefined,
          variant: "warning",
        });
      } else {
        onPushToast({
          title: "Đã cập nhật & tối ưu bộ nhớ",
          description: res.detail,
          variant: "success",
        });
      }
    } catch (err) {
      onPushToast({
        title: "Lỗi khi tối ưu RAM",
        description: String(err),
        variant: "warning",
      });
    } finally {
      setMemLoading(false);
    }
  }

  const enabled = status?.enabled ?? false;
  const osLabel =
    status?.os === "macos"
      ? "macOS"
      : status?.os === "windows"
        ? "Windows"
        : status?.os ?? "Desktop";

  const availableMb = memInfo?.availableAfterMb ?? memInfo?.availableBeforeMb;
  const totalMb = memInfo?.totalMb;
  const usedRatio =
    totalMb && availableMb != null && totalMb > 0
      ? Math.max(0, Math.min(100, Math.round(((totalMb - availableMb) / totalMb) * 100)))
      : null;

  return (
    <div className="space-y-5">
      {/* Main Gaming Mode Control Card */}
      <div className="glass-card relative overflow-hidden rounded-2xl p-6">
        <motion.div
          animate={{ opacity: enabled ? 0.28 : 0.1 }}
          className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full blur-3xl"
          style={{
            background: enabled
              ? "radial-gradient(circle, #10b981 0%, transparent 70%)"
              : "radial-gradient(circle, #3b82f6 0%, transparent 70%)",
          }}
        />

        <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  enabled
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                    : "bg-white/5 text-slate-400 ring-1 ring-white/10"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    enabled ? "animate-pulse bg-emerald-400" : "bg-slate-500"
                  }`}
                />
                {enabled ? "ĐANG BẬT" : "ĐANG TẮT"}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs font-medium text-slate-300">
                <Monitor className="h-3 w-3 text-sky-400" />
                {osLabel}
              </span>
              {status?.pid != null && (
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-xs text-cyan-300">
                  PID: {status.pid}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <Flame
                className={`h-5 w-5 ${
                  enabled ? "text-emerald-400" : "text-sky-400"
                }`}
              />
              <h2 className="text-xl font-bold text-white">
                Chế độ Gaming Mode
              </h2>
            </div>
            <p className="max-w-xl text-sm text-slate-400">
              {status?.os === "windows"
                ? "Kích hoạt cấu hình năng lượng High Performance (powercfg) để giữ xung nhịp CPU tối đa khi chơi game."
                : "Chạy tiến trình caffeinate -disu ngầm trên macOS để ngăn hệ thống ngủ, hạ xung hoặc tiết kiệm năng lượng làm tăng độ trễ."}
            </p>
          </div>

          <motion.button
            type="button"
            onClick={handleToggleGamingMode}
            disabled={loading}
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            className={`min-w-[180px] rounded-xl px-6 py-3.5 text-sm font-bold transition cursor-pointer disabled:opacity-60 ${
              enabled
                ? "border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                : "bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950 shadow-[0_0_25px_rgba(16,185,129,0.35)] hover:brightness-110"
            }`}
          >
            {loading
              ? "Đang xử lý..."
              : enabled
                ? "Tắt Gaming Mode"
                : "Bật Gaming Mode"}
          </motion.button>
        </div>

        {/* Live backend execution feedback */}
        <div className="relative z-10 mt-5 rounded-xl border border-white/10 bg-[#090d16]/75 px-4 py-3 text-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5 text-sky-400" />
              Trạng thái lệnh hệ thống thực tế:
            </span>
            <span className="font-mono text-slate-500">
              {status?.os === "windows"
                ? "powercfg /setactive"
                : "caffeinate -d -i -s -u"}
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-200">
            {status?.detail ?? "Đang kiểm tra trạng thái hệ thống..."}
          </p>
          {error && (
            <p className="mt-2 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              Lỗi: {error}
            </p>
          )}
        </div>
      </div>

      {/* Cross-platform RAM Optimization Card */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <MemoryStick className="h-5 w-5 text-sky-400" />
              <h3 className="text-lg font-bold text-white">
                Dọn RAM &amp; Giải phóng bộ nhớ
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              {memInfo?.detail ??
                "Kiểm tra bộ nhớ khả dụng và tối ưu tiến trình nền theo hệ điều hành."}
            </p>
          </div>

          <motion.button
            type="button"
            onClick={handleOptimizeMemory}
            disabled={memLoading}
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            className="inline-flex min-w-[180px] items-center justify-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-5 py-3 text-sm font-semibold text-sky-300 transition hover:bg-sky-500/25 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            {memLoading ? "Đang tối ưu..." : "Dọn RAM ngay"}
          </motion.button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-white/10 bg-[#090d16]/70 px-4 py-3">
            <span className="text-[11px] text-slate-400">Tổng dung lượng RAM</span>
            <p className="mt-1 font-mono text-lg font-bold text-white">
              {formatGb(totalMb)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#090d16]/70 px-4 py-3">
            <span className="text-[11px] text-slate-400">RAM khả dụng</span>
            <p className="mt-1 font-mono text-lg font-bold text-emerald-400">
              {formatGb(availableMb)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#090d16]/70 px-4 py-3">
            <span className="text-[11px] text-slate-400">Mức sử dụng RAM</span>
            <p className="mt-1 font-mono text-lg font-bold text-sky-400">
              {usedRatio != null ? `${usedRatio}%` : "--"}
            </p>
          </div>
        </div>
      </div>

      {/* Platform behavior details */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <motion.div
          whileHover={{ y: -2 }}
          className="glass-card rounded-2xl p-5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                macOS Optimization
              </h3>
            </div>
            <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              caffeinate / vm_stat
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
            Khởi chạy tiến trình con{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-emerald-300">
              caffeinate -d -i -s -u
            </code>{" "}
            và đọc thông số RAM qua{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-emerald-300">
              sysctl / vm_stat
            </code>
            . Tự động dừng tiến trình con khi tắt hoặc thoát ứng dụng.
          </p>
        </motion.div>

        <motion.div
          whileHover={{ y: -2 }}
          className="glass-card rounded-2xl p-5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Windows Optimization
              </h3>
            </div>
            <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              powercfg / Win32
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
            Chuyển sang Power Plan{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-sky-300">
              High Performance
            </code>{" "}
            với cờ{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-sky-300">
              CREATE_NO_WINDOW
            </code>{" "}
            để không nháy cửa sổ CMD, đồng thời dọn idle tasks khi tối ưu RAM.
          </p>
        </motion.div>
      </div>
    </div>
  );
}
