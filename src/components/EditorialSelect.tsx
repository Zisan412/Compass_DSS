import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface EditorialSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface EditorialSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: EditorialSelectOption[];
  ariaLabel?: string;
  id?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'surface' | 'muted';
  icon?: string;
  mono?: boolean;
  align?: 'left' | 'right';
  className?: string;
  menuMinWidth?: number;
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  openUpward: boolean;
}

export const EditorialSelect: React.FC<EditorialSelectProps> = ({
  value,
  onChange,
  options,
  ariaLabel,
  id,
  size = 'md',
  variant = 'surface',
  icon,
  mono = false,
  align = 'left',
  className = '',
  menuMinWidth = 148,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const generatedId = useId();
  const listboxId = `${id || generatedId}-listbox`;

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const selectedOption = options[selectedIndex] ?? options[0];

  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();

    // Close if trigger scrolled completely outside the viewport
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setOpen(false);
      return;
    }

    const width = Math.max(rect.width, menuMinWidth);
    const estimatedHeight = Math.min(options.length * 36 + 14, 260);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < estimatedHeight + 12 && spaceAbove > spaceBelow;

    let left = align === 'right' ? rect.right - width : rect.left;
    const maxLeft = window.innerWidth - width - 10;
    if (left > maxLeft) left = maxLeft;
    if (left < 10) left = 10;

    const top = openUpward ? Math.max(10, rect.top - 6) : rect.bottom + 6;
    setPosition({ top, left, width, openUpward });
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    computePosition();
    setHighlightedIndex(selectedIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length, align, menuMinWidth]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % options.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + options.length) % options.length);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setHighlightedIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setHighlightedIndex(options.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const opt = options[highlightedIndex];
        if (opt) {
          onChange(opt.value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };

    const handleReposition = () => computePosition();

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, highlightedIndex, options, onChange]);

  const sizeStyles =
    size === 'sm'
      ? 'h-8 px-2.5 text-[12px] rounded-md gap-1.5'
      : size === 'lg'
        ? 'h-[38px] px-3 text-[13.5px] rounded-md gap-2'
        : 'h-9 px-3 text-[13px] rounded-md gap-2';

  const variantStyles =
    variant === 'muted'
      ? open
        ? 'bg-surface border-ink ring-1 ring-ink text-ink'
        : 'bg-surface-muted/85 hover:bg-surface border-line hover:border-line-strong text-ink'
      : open
        ? 'bg-surface border-ink ring-1 ring-ink text-ink shadow-[0_1px_2px_rgba(20,20,23,0.06)]'
        : 'bg-surface border-line hover:border-line-strong text-ink shadow-[0_1px_2px_rgba(20,20,23,0.03)]';

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex items-center justify-between border font-medium transition-all duration-150 cursor-pointer focus:outline-none focus-visible:border-ink focus-visible:ring-1 focus-visible:ring-ink select-none ${sizeStyles} ${variantStyles} ${mono ? 'font-mono' : ''} ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {icon && (
            <span
              className="material-symbols-outlined text-[15px] text-ink-subtle shrink-0"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <span className="truncate">{selectedOption?.label}</span>
        </span>
        <span
          className={`material-symbols-outlined text-[16px] text-ink-subtle shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-ink' : ''
          }`}
          aria-hidden="true"
        >
          expand_more
        </span>
      </button>

      {open &&
        position &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              minWidth: position.width,
              maxWidth: 'calc(100vw - 20px)',
              transform: position.openUpward ? 'translateY(-100%)' : undefined,
              zIndex: 9990,
            }}
            className={`bg-surface border border-line-strong/80 rounded-lg shadow-[0_14px_34px_-10px_rgba(20,20,23,0.16),0_3px_10px_-2px_rgba(20,20,23,0.06)] py-1.5 px-1 max-h-[260px] overflow-y-auto ${
              position.openUpward ? 'animate-dropdown-in-up' : 'animate-dropdown-in'
            }`}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-md text-left transition-colors duration-100 cursor-pointer ${
                    size === 'sm' ? 'text-[12px]' : 'text-[13px]'
                  } ${mono ? 'font-mono' : ''} ${
                    isSelected
                      ? 'bg-rail/80 text-ink font-semibold'
                      : isHighlighted
                        ? 'bg-surface-muted text-ink font-medium'
                        : 'text-ink-muted font-medium hover:bg-surface-muted hover:text-ink'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate leading-snug">{opt.label}</span>
                    {opt.hint && (
                      <span className="block text-[11px] text-ink-subtle font-normal mt-0.5 truncate">
                        {opt.hint}
                      </span>
                    )}
                  </span>
                  <span className="w-4 shrink-0 flex items-center justify-center">
                    {isSelected && (
                      <span
                        className="material-symbols-outlined text-[15px] text-accent"
                        style={{ fontVariationSettings: "'wght' 600" }}
                      >
                        check
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};
