import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Footprints, Play, SlidersHorizontal, Square, Volume2 } from "lucide-react";

interface EqPreset {
  id: string;
  label: string;
  description: string;
  gains: number[];
}

const EQ_BANDS = [
  { freq: 31, label: "31Hz" },
  { freq: 62, label: "62Hz" },
  { freq: 125, label: "125Hz" },
  { freq: 250, label: "250Hz" },
  { freq: 500, label: "500Hz" },
  { freq: 1000, label: "1kHz" },
  { freq: 2000, label: "2kHz" },
  { freq: 4000, label: "4kHz" },
  { freq: 8000, label: "8kHz" },
  { freq: 16000, label: "16kHz" },
];

const PRESETS: EqPreset[] = [
  {
    id: "footsteps",
    label: "Nghe rõ tiếng bước chân",
    description:
      "Cắt nhẹ dải trầm gây ù (31–125Hz) và tăng mạnh dải 2kHz–8kHz để tách bạch tiếng bước chân & nạp đạn.",
    gains: [-5, -4, -3, -1, 1, 3, 6, 8, 6, 3],
  },
  {
    id: "fps_combat",
    label: "FPS Combat",
    description: "Cân bằng giữa tiếng súng, định hướng không gian và bước chân.",
    gains: [-2, -1, 0, 1, 2, 3, 4, 5, 3, 1],
  },
  {
    id: "flat",
    label: "Cân bằng (Flat)",
    description: "Đưa tất cả 10 dải tần về mức mặc định 0 dB.",
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
];

interface AudioTabProps {
  gains: number[];
  onGainsChange: (next: number[]) => void;
  activePreset: string;
  onActivePresetChange: (presetId: string) => void;
}

export function AudioTab({
  gains,
  onGainsChange,
  activePreset,
  onActivePresetChange,
}: AudioTabProps) {
  const [isTestingAudio, setIsTestingAudio] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const testTimerRef = useRef<number | null>(null);

  useEffect(() => {
    filtersRef.current.forEach((filter, idx) => {
      if (audioCtxRef.current) {
        filter.gain.setTargetAtTime(
          gains[idx] ?? 0,
          audioCtxRef.current.currentTime,
          0.03,
        );
      }
    });
  }, [gains]);

  useEffect(() => {
    return () => {
      stopAudioTest();
    };
  }, []);

  function applyPreset(preset: EqPreset) {
    onGainsChange([...preset.gains]);
    onActivePresetChange(preset.id);
  }

  function handleBandChange(index: number, value: number) {
    const next = [...gains];
    next[index] = value;
    onGainsChange(next);
    onActivePresetChange("custom");
  }

  function stopAudioTest() {
    if (testTimerRef.current !== null) {
      window.clearInterval(testTimerRef.current);
      testTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    filtersRef.current = [];
    setIsTestingAudio(false);
  }

  function toggleAudioTest() {
    if (isTestingAudio) {
      stopAudioTest();
      return;
    }

    const ctx = new AudioContext();
    audioCtxRef.current = ctx;

    const filters = EQ_BANDS.map((band, idx) => {
      const filter = ctx.createBiquadFilter();
      filter.type = "peaking";
      filter.frequency.value = band.freq;
      filter.Q.value = 1.4;
      filter.gain.value = gains[idx] ?? 0;
      return filter;
    });

    for (let i = 0; i < filters.length - 1; i++) {
      filters[i].connect(filters[i + 1]);
    }
    filters[filters.length - 1].connect(ctx.destination);
    filtersRef.current = filters;

    const playStepPulse = () => {
      if (!audioCtxRef.current || filtersRef.current.length === 0) return;
      const now = audioCtxRef.current.currentTime;

      const bassOsc = audioCtxRef.current.createOscillator();
      const bassGain = audioCtxRef.current.createGain();
      bassOsc.type = "sine";
      bassOsc.frequency.setValueAtTime(95, now);
      bassOsc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
      bassGain.gain.setValueAtTime(0.18, now);
      bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      bassOsc.connect(bassGain);
      bassGain.connect(filtersRef.current[0]);
      bassOsc.start(now);
      bassOsc.stop(now + 0.17);

      const stepOsc = audioCtxRef.current.createOscillator();
      const stepGain = audioCtxRef.current.createGain();
      stepOsc.type = "triangle";
      stepOsc.frequency.setValueAtTime(3400, now + 0.04);
      stepOsc.frequency.exponentialRampToValueAtTime(1200, now + 0.11);
      stepGain.gain.setValueAtTime(0.08, now + 0.04);
      stepGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      stepOsc.connect(stepGain);
      stepGain.connect(filtersRef.current[0]);
      stepOsc.start(now + 0.04);
      stepOsc.stop(now + 0.13);
    };

    playStepPulse();
    testTimerRef.current = window.setInterval(playStepPulse, 650);
    setIsTestingAudio(true);
  }

  const svgW = 700;
  const svgH = 92;
  const eqPoints = gains.map((g, i) => {
    const x = 32 + (i / (EQ_BANDS.length - 1)) * (svgW - 64);
    const y = svgH / 2 - (g / 12) * (svgH / 2 - 12);
    return { x, y };
  });
  const curvePath = eqPoints
    .map(
      (p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
    )
    .join(" ");

  const currentPresetInfo = PRESETS.find((p) => p.id === activePreset);
  const eqStroke = activePreset === "footsteps" ? "#10b981" : "#38bdf8";

  return (
    <div className="space-y-5">
      {/* Presets Header */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
              <h2 className="text-lg font-bold text-white">
                Bộ cân bằng âm thanh (10-Band EQ)
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {currentPresetInfo
                ? currentPresetInfo.description
                : "Đang sử dụng cấu hình EQ tùy chỉnh của bạn."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PRESETS.map((preset) => {
              const isFootstep = preset.id === "footsteps";
              const isSelected = activePreset === preset.id;
              return (
                <motion.button
                  key={preset.id}
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => applyPreset(preset)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                    isSelected
                      ? isFootstep
                        ? "bg-emerald-500 text-slate-950 shadow-[0_0_20px_rgba(16,185,129,0.4)]"
                        : "bg-sky-500 text-slate-950 shadow-[0_0_16px_rgba(56,189,248,0.35)]"
                      : isFootstep
                        ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                        : "border border-white/10 bg-white/5 text-slate-300 hover:border-white/20 hover:text-white"
                  }`}
                >
                  {isFootstep && <Footprints className="h-3.5 w-3.5" />}
                  {preset.label}
                </motion.button>
              );
            })}

            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              onClick={toggleAudioTest}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                isTestingAudio
                  ? "border border-amber-500/40 bg-amber-500/20 text-amber-300"
                  : "border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
              }`}
            >
              {isTestingAudio ? (
                <>
                  <Square className="h-3 w-3" />
                  Dừng nghe thử
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  Nghe thử EQ
                </>
              )}
            </motion.button>
          </div>
        </div>
      </div>

      {/* Frequency Curve + 10-band vertical sliders */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-4 rounded-xl border border-white/10 bg-[#090d16]/75 px-3 py-2">
          <div className="mb-1 flex items-center justify-between px-1 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <Volume2 className="h-3.5 w-3.5 text-sky-400" />
              Đường cong đáp ứng tần số
            </span>
            <span className="font-mono text-slate-500">-12 dB .. +12 dB</span>
          </div>
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="h-20 w-full"
            role="img"
            aria-label="Đường cong đáp ứng tần số EQ"
          >
            <line
              x1="20"
              y1={svgH / 2}
              x2={svgW - 20}
              y2={svgH / 2}
              stroke="rgba(255,255,255,0.12)"
              strokeDasharray="4 4"
            />
            <motion.path
              d={curvePath}
              fill="none"
              stroke={eqStroke}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              animate={{ d: curvePath }}
              transition={{ type: "spring", stiffness: 260, damping: 26 }}
            />
            {eqPoints.map((pt, i) => (
              <motion.circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r="4"
                fill={eqStroke}
                animate={{ cy: pt.y }}
                transition={{ type: "spring", stiffness: 260, damping: 26 }}
              />
            ))}
          </svg>
        </div>

        {/* 10 Vertical Sliders */}
        <div className="grid grid-cols-5 gap-3 sm:grid-cols-10">
          {EQ_BANDS.map((band, idx) => {
            const val = gains[idx];
            return (
              <div
                key={band.freq}
                className="flex flex-col items-center rounded-xl border border-white/10 bg-[#090d16]/70 py-3 px-1.5"
              >
                <span
                  className={`mb-2 font-mono text-xs font-semibold ${
                    val > 0
                      ? "text-emerald-400"
                      : val < 0
                        ? "text-amber-400"
                        : "text-slate-400"
                  }`}
                >
                  {val > 0 ? `+${val}` : val} dB
                </span>

                <div className="relative flex h-40 w-8 items-center justify-center">
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={val}
                    aria-label={`Dải tần ${band.label}`}
                    onChange={(e) =>
                      handleBandChange(idx, Number(e.target.value))
                    }
                    className="h-2 w-36 -rotate-90 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-emerald-400"
                  />
                </div>

                <span className="mt-2 text-[11px] font-medium text-slate-300">
                  {band.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
