import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

type Props = {
  anchor: RefObject<HTMLDivElement | null>;
  label: string;
  compact?: boolean;
  onClose: () => void;
  children: ReactNode;
};

export default function MarketFilterPopover({ anchor, label, compact, onClose, children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0, right: 0, maxHeight: 0 });

  useLayoutEffect(() => {
    const opener = document.activeElement;
    const updatePosition = () => {
      const row = anchor.current?.getBoundingClientRect();
      if (!row) return;
      const top = Math.max(8, Math.min(row.bottom + 8, window.innerHeight - 64));
      setPosition({
        top,
        left: row.left,
        right: window.innerWidth - row.right,
        maxHeight: window.innerHeight - top - 8,
      });
    };
    updatePosition();
    panel.current?.focus({ preventScroll: true });
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [anchor]);

  return createPortal(
    <div className="fixed inset-0 z-[60]" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭筛选"
        onClick={onClose}
        className="absolute inset-0 h-full w-full touch-none bg-transparent"
      />
      <div
        className={`pointer-events-none absolute flex ${compact ? "justify-end" : ""}`}
        style={{ top: position.top, left: position.left, right: position.right }}
      >
        <div
          id="market-filter-panel"
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className={`pointer-events-auto text-center pf-pop-in ${compact ? "origin-top-right" : "origin-top-left"} max-w-full overflow-y-auto overscroll-contain rounded-2xl bg-[var(--pf-card)] p-2.5 pf-card-border outline-none ${compact ? "" : "w-full"}`}
          style={{ maxHeight: position.maxHeight, boxShadow: "var(--pf-popover-shadow)" }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            } else if (event.key === "Tab") {
              const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
              const first = buttons[0];
              const last = buttons[buttons.length - 1];
              const focused = document.activeElement;
              if (first && last && (
                focused === event.currentTarget || (event.shiftKey ? focused === first : focused === last)
              )) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
              }
            }
          }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
