import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { ToastItem } from "../types";

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const isWarn = toast.variant === "warning";
          const isSuccess = toast.variant === "success";

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className={`pointer-events-auto rounded-2xl border p-3.5 shadow-2xl backdrop-blur-xl ${
                isWarn
                  ? "border-amber-400/35 bg-[#121623]/95"
                  : isSuccess
                    ? "border-emerald-400/35 bg-[#0f191e]/95"
                    : "border-sky-400/35 bg-[#101624]/95"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 shrink-0">
                  {isWarn ? (
                    <AlertTriangle className="h-4 w-4 text-amber-400" />
                  ) : isSuccess ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Info className="h-4 w-4 text-sky-400" />
                  )}
                </span>

                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-bold text-white">{toast.title}</p>
                  <p className="mt-0.5 leading-relaxed text-slate-300">
                    {toast.description}
                  </p>
                  {toast.commandHint && (
                    <code className="mt-1.5 block truncate rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 font-mono text-[11px] text-amber-300 select-text">
                      {toast.commandHint}
                    </code>
                  )}
                </div>

                <button
                  type="button"
                  aria-label="Đóng thông báo"
                  onClick={() => onDismiss(toast.id)}
                  className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
