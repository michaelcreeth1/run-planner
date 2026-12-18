import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

export function StatusBanner({
  tone,
  icon,
  title,
  detail,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  onDismiss,
  autoDismissMs,
  variant = "inline"
}: {
  tone: "info" | "warning" | "danger" | "success";
  icon: ReactNode;
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  onDismiss?: () => void;
  /** Dismiss after this long, holding while the pointer or keyboard focus is on the banner so its action stays reachable. */
  autoDismissMs?: number;
  /** "toast" floats above the bottom edge so recovery actions stay visible wherever the page is scrolled. */
  variant?: "inline" | "toast";
}) {
  const hasActions = Boolean((actionLabel && onAction) || (secondaryActionLabel && onSecondaryAction) || onDismiss);
  const [isHovered, setIsHovered] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const isHeld = isHovered || hasFocus;

  useEffect(() => {
    if (!autoDismissMs || !onDismiss || isHeld) {
      return;
    }
    const timeout = window.setTimeout(onDismiss, autoDismissMs);
    return () => window.clearTimeout(timeout);
  }, [autoDismissMs, isHeld, onDismiss]);

  return (
    <section
      aria-live="polite"
      className={`status-banner ${tone}${variant === "toast" ? " status-banner--toast" : ""}`}
      role="status"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHasFocus(false);
      }}
      onFocus={() => setHasFocus(true)}
      onPointerEnter={() => setIsHovered(true)}
      onPointerLeave={() => setIsHovered(false)}
    >
      {icon}
      <div>
        <strong>{title}</strong>
        <span>{detail}</span>
      </div>
      {hasActions ? (
        <div className="status-banner-actions">
          {secondaryActionLabel && onSecondaryAction ? (
            <button className="status-banner-action status-banner-action--quiet" type="button" onClick={onSecondaryAction}>
              {secondaryActionLabel}
            </button>
          ) : null}
          {actionLabel && onAction ? (
            <button className="status-banner-action" type="button" onClick={onAction}>
              {actionLabel}
            </button>
          ) : null}
          {onDismiss ? (
            <button aria-label="Dismiss" className="status-banner-dismiss" title="Dismiss" type="button" onClick={onDismiss}>
              <X size={16} />
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
