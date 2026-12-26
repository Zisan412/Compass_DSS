import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  format?: (val: number) => string;
  className?: string;
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  durationMs = 800,
  format = (n) => Math.round(n).toLocaleString('en-IN'),
  className,
}) => {
  const [displayVal, setDisplayVal] = useState<number>(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return prefersReduced ? value : 0;
  });
  const currentValRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      currentValRef.current = value;
      setDisplayVal(value);
      return;
    }

    const startVal = currentValRef.current;
    const delta = value - startVal;
    if (delta === 0) {
      setDisplayVal(value);
      return;
    }

    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Exponential ease-out for calm settling with no bounce
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const current = startVal + delta * eased;
      currentValRef.current = current;
      setDisplayVal(current);

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        currentValRef.current = value;
        setDisplayVal(value);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [value, durationMs]);

  return <span className={className}>{format(displayVal)}</span>;
};
