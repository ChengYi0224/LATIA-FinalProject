import type { ReactNode } from "react";

interface EmptyStateProps {
  title: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)]/70 px-6 py-10 text-center ${className}`}
    >
      <div
        aria-hidden="true"
        className="mb-4 h-10 w-10 rounded-full border border-[var(--line-bright)] bg-[var(--control)]/60"
      />
      <p className="text-[16px] font-medium text-[var(--muted)]">{title}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
