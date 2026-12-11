import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  format?: (val: number) => string;
  className?: string;
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  durationMs = 540,
  format = (n) => Math.round(n).toLocaleString('en-IN'),
  className,
}) => {
  const [displayVal, setDisplayVal] = useState<number>(value);
  const prevValRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setDisplayVal(value);
      prevValRef.current = value;
      return;
    }

    const startVal = prevValRef.current;
    const delta = value - startVal;
    if (delta === 0) {
      setDisplayVal(value);
      return;
    }

    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Exponential ease-out for crisp editorial settling
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const current = startVal + delta * eased;
      setDisplayVal(current);

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        setDisplayVal(value);
        prevValRef.current = value;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      prevValRef.current = value;
    };
  }, [value, durationMs]);

  return <span className={className}>{format(displayVal)}</span>;
};
