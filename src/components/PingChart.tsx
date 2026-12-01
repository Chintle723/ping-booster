import { motion } from "framer-motion";
import { Activity } from "lucide-react";
import { PingPoint } from "../types";

interface PingChartProps {
  points: PingPoint[];
  isConnected: boolean;
  isOptimizing: boolean;
  serverName: string;
}

const CHART_WIDTH = 720;
const CHART_HEIGHT = 210;
const PAD_LEFT = 46;
const PAD_RIGHT = 18;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;

export function PingChart({
  points,
  isConnected,
  isOptimizing,
  serverName,
}: PingChartProps) {
  const validValues = points
    .map((p) => p.latencyMs)
    .filter((v): v is number => v !== null);

  const rawMax = validValues.length > 0 ? Math.max(...validValues) : 60;
  const yMax = Math.max(40, Math.ceil((rawMax * 1.28) / 10) * 10);
  const innerW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const totalSlots = Math.max(points.length, 2);
  const xForIndex = (idx: number) =>
    PAD_LEFT + (idx / (totalSlots - 1)) * innerW;
  const yForValue = (val: number) =>
    PAD_TOP + innerH - (Math.min(val, yMax) / yMax) * innerH;

  const pathSegments: string[] = [];
  const areaSegments: string[] = [];
  let currentCoords: { x: number; y: number }[] = [];
  const validCoords: { x: number; y: number; val: number; label: string }[] = [];

  const flushSegment = () => {
    if (currentCoords.length === 0) return;
    const linePath = currentCoords
      .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(" ");
    pathSegments.push(linePath);
    if (currentCoords.length >= 2) {
      const baseline = (PAD_TOP + innerH).toFixed(1);
      const firstX = currentCoords[0].x.toFixed(1);
      const lastX = currentCoords[currentCoords.length - 1].x.toFixed(1);
      areaSegments.push(
        `${linePath} L ${lastX} ${baseline} L ${firstX} ${baseline} Z`,
      );
    }
    currentCoords = [];
  };

  points.forEach((point, idx) => {
    if (point.latencyMs === null) {
      flushSegment();
      return;
    }
    const x = xForIndex(idx);
    const y = yForValue(point.latencyMs);
    validCoords.push({ x, y, val: point.latencyMs, label: point.timeLabel });
    currentCoords.push({ x, y });
  });
  flushSegment();

  const latest = validCoords[validCoords.length - 1];
  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  const strokeColor = isConnected ? "#10b981" : "#38bdf8";

  return (
    <div className="glass-card rounded-2xl p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-sky-400">
            <Activity className="h-3.5 w-3.5" />
          </span>
          <div>
            <span className="font-semibold text-slate-100">
              Biểu đồ độ trễ thời gian thực — {serverName}
            </span>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              isConnected
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                : "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 animate-pulse rounded-full ${
                isConnected ? "bg-emerald-400" : "bg-sky-400"
              }`}
            />
            Live 1s
          </span>
        </div>

        <div className="flex items-center gap-4 text-slate-400">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                isConnected ? "bg-emerald-400" : "bg-sky-400"
              }`}
            />
            Ping gốc (ms)
          </span>
          {isConnected && (
            <span className="font-medium text-emerald-400">
              Tuyến tối ưu đang hoạt động
            </span>
          )}
        </div>
      </div>

      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="h-52 w-full overflow-visible"
          role="img"
          aria-label="Biểu đồ đường độ trễ ping thời gian thực"
        >
          <defs>
            <linearGradient id="pingAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
              <stop offset="70%" stopColor={strokeColor} stopOpacity="0.08" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
            </linearGradient>
            <filter id="neonStrokeGlow" x="-10%" y="-20%" width="120%" height="140%">
              <feGaussianBlur stdDeviation="2.6" result="coloredBlur" />
              <feMerge>
                <feMergeNode in="coloredBlur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Horizontal Grid Lines */}
          {gridSteps.map((ratio) => {
            const val = Math.round(yMax * (1 - ratio));
            const y = PAD_TOP + innerH * ratio;
            return (
              <g key={ratio}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={CHART_WIDTH - PAD_RIGHT}
                  y2={y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <text
                  x={PAD_LEFT - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[10px]"
                >
                  {val}ms
                </text>
              </g>
            );
          })}

          {/* Gradient Area Fill */}
          {areaSegments.map((d, i) => (
            <motion.path
              key={`area-${i}`}
              d={d}
              fill="url(#pingAreaGrad)"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.45 }}
            />
          ))}

          {/* Animated Line Stroke */}
          {pathSegments.map((d, i) => (
            <motion.path
              key={`line-${i}`}
              d={d}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#neonStrokeGlow)"
              initial={{ pathLength: 0.85, opacity: 0.6 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.4, ease: "easeOut" }}
            />
          ))}

          {/* Timeout markers */}
          {points.map((p, idx) => {
            if (p.latencyMs !== null) return null;
            const x = xForIndex(idx);
            return (
              <line
                key={`to-${idx}`}
                x1={x}
                y1={PAD_TOP}
                x2={x}
                y2={PAD_TOP + innerH}
                stroke="#ef4444"
                strokeOpacity="0.35"
                strokeDasharray="2 3"
              />
            );
          })}

          {/* Data dots */}
          {validCoords.map((coord, idx) => {
            const isLast = idx === validCoords.length - 1;
            return (
              <circle
                key={`${coord.x}-${idx}`}
                cx={coord.x}
                cy={coord.y}
                r={isLast ? 4.5 : 2}
                fill={strokeColor}
                opacity={isLast ? 1 : 0.6}
              />
            );
          })}

          {/* Latest Sample Pulse Beacon */}
          {latest && (
            <motion.circle
              cx={latest.x}
              cy={latest.y}
              fill="none"
              stroke={strokeColor}
              strokeWidth="1.5"
              initial={{ r: 4, opacity: 0.85 }}
              animate={{ r: 15, opacity: 0 }}
              transition={{
                duration: 1.5,
                repeat: Infinity,
                ease: "easeOut",
              }}
            />
          )}

          {/* X-axis timestamps */}
          {points.length > 0 && (
            <>
              <text
                x={PAD_LEFT}
                y={CHART_HEIGHT - 6}
                textAnchor="start"
                className="fill-slate-500 text-[10px]"
              >
                {points[0]?.timeLabel}
              </text>
              {points.length > 2 && (
                <text
                  x={PAD_LEFT + innerW / 2}
                  y={CHART_HEIGHT - 6}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px]"
                >
                  {points[Math.floor(points.length / 2)]?.timeLabel}
                </text>
              )}
              <text
                x={CHART_WIDTH - PAD_RIGHT}
                y={CHART_HEIGHT - 6}
                textAnchor="end"
                className="fill-slate-400 text-[10px]"
              >
                {points[points.length - 1]?.timeLabel}
              </text>
            </>
          )}
        </svg>

        {points.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
            Đang chờ dữ liệu ping thực tế từ Rust backend...
          </div>
        )}

        {isOptimizing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-[#090d16]/55 backdrop-blur-[2px]"
          >
            <div className="flex items-center gap-2.5 rounded-full border border-sky-400/35 bg-slate-900/90 px-4 py-2 text-xs font-semibold text-sky-300 shadow-[0_0_24px_rgba(56,189,248,0.28)]">
              <span className="h-2.5 w-2.5 animate-ping rounded-full bg-sky-400" />
              Đang quét &amp; đo tuyến tối ưu tới {serverName}...
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
