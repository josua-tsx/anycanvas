import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';

export interface OcSelectOption {
  value: string;
  label: string;
}

export interface OcSelectProps {
  id?: string;
  value: string;
  options: readonly OcSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  testId?: string;
  variant?: 'default' | 'compact' | 'ghost';
  disabled?: boolean;
  className?: string;
}

export function OcSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  testId,
  variant = 'default',
  disabled = false,
  className = '',
}: OcSelectProps) {
  const [open, setOpen] = useState(false);
  const presence = useAnimatedPresence(open, 140);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    left?: number;
    right?: number;
    top: number;
    minWidth: number;
    maxWidth: number;
    openUp: boolean;
  } | null>(null);

  const selectedOption = options.find((opt) => opt.value === value) ?? options[0];

  const updatePos = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const maxWidth = Math.min(320, Math.max(148, window.innerWidth - 24));
    const minWidth = Math.min(maxWidth, Math.max(rect.width, 148));
    const estHeight = Math.min(248, options.length * 32 + 14);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const openUp = spaceBelow < estHeight && rect.top > estHeight;
    const alignRight = rect.left + maxWidth > window.innerWidth - 12;
    const left = alignRight ? undefined : Math.max(12, Math.round(rect.left));
    const right = alignRight ? Math.max(12, Math.round(window.innerWidth - rect.right)) : undefined;
    const top = openUp
      ? Math.max(12, Math.round(rect.top - estHeight - 6))
      : Math.min(Math.round(rect.bottom + 6), window.innerHeight - estHeight - 12);
    setPos({
      left,
      right,
      top,
      minWidth: Math.round(minWidth),
      maxWidth: Math.round(maxWidth),
      openUp,
    });
  }, [options.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    updatePos();
    window.addEventListener('resize', updatePos);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
        );
        if (items.length === 0) {
          return;
        }
        e.preventDefault();
        const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = (currentIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, updatePos]);

  const isGhost = variant === 'ghost';
  const isCompact = variant === 'compact';

  const triggerClasses = isGhost
    ? 'h-7 px-2 rounded-full inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)] outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]'
    : isCompact
      ? 'h-7 px-2.5 rounded-lg border inline-flex items-center justify-between gap-1.5 text-[11.5px] font-medium cursor-pointer transition-colors outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]'
      : 'w-full h-8 px-2.5 rounded-xl border flex items-center justify-between gap-2 text-[12px] font-medium cursor-pointer transition-colors outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

  const portal =
    presence.mounted && pos
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            data-state={presence.state}
            data-origin={
              pos.openUp
                ? pos.right !== undefined
                  ? 'bottom-right'
                  : 'bottom-left'
                : pos.right !== undefined
                  ? 'top-right'
                  : 'top-left'
            }
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade fixed z-[110] rounded-2xl p-1.5 border max-h-[248px] overflow-y-auto oc-thin-scroll flex flex-col gap-0.5 select-none"
            style={{
              left: pos.left !== undefined ? `${pos.left}px` : undefined,
              right: pos.right !== undefined ? `${pos.right}px` : undefined,
              top: `${pos.top}px`,
              minWidth: `${pos.minWidth}px`,
              maxWidth: `${pos.maxWidth}px`,
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-value={opt.value}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12px] flex items-center justify-between gap-2.5 cursor-pointer shrink-0 transition-colors hover:bg-[var(--oc-active)]"
                  style={{
                    background: selected ? 'var(--oc-active-row-bg)' : undefined,
                    color: selected ? 'var(--oc-accent)' : 'var(--oc-text)',
                    fontWeight: selected ? 600 : 500,
                  }}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && (
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`${triggerClasses} ${className}`.trim()}
        style={
          isGhost
            ? {
                color: open ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                background: open ? 'var(--oc-active)' : undefined,
              }
            : {
                background: 'var(--oc-surface)',
                borderColor: open ? 'var(--oc-accent)' : 'var(--oc-border)',
                color: 'var(--oc-text)',
              }
        }
      >
        <span className="truncate">{selectedOption?.label ?? value}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          style={{ color: 'var(--oc-text-muted)' }}
        />
      </button>
      {portal}
    </>
  );
}
