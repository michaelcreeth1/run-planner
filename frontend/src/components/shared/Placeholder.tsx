import type { ReactNode } from "react";

export function Placeholder({
  title,
  detail,
  icon,
  action,
  compact = false
}: {
  title: string;
  detail?: string;
  icon: ReactNode;
  action?: ReactNode;
  /** For an empty state inside a page section rather than filling the page. */
  compact?: boolean;
}) {
  return (
    <section className={`placeholder-view${compact ? " placeholder-view--compact" : ""}`}>
      <div className="placeholder-content">
        <span className="placeholder-icon">{icon}</span>
        <h2>{title}</h2>
        <p>{detail ?? "This area is coming soon."}</p>
        {action ? <div className="placeholder-action">{action}</div> : null}
      </div>
    </section>
  );
}
