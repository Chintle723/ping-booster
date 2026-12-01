import { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";

interface AnimatedPingValueProps {
  value: number | null | undefined;
  className?: string;
}

export function AnimatedPingValue({
  value,
  className = "",
}: AnimatedPingValueProps) {
  const [displayValue, setDisplayValue] = useState<number | null>(
    value ?? null,
  );
  const prevRef = useRef<number>(value ?? 0);

  useEffect(() => {
    if (value == null) {
      setDisplayValue(null);
      return;
    }

    const from = prevRef.current || value;
    const controls = animate(from, value, {
      duration: 0.45,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        setDisplayValue(Math.round(latest * 10) / 10);
      },
    });

    prevRef.current = value;
    return () => controls.stop();
  }, [value]);

  return (
    <span className={`tabular-nums ${className}`}>
      {displayValue != null ? displayValue.toFixed(1) : "--"}
    </span>
  );
}
