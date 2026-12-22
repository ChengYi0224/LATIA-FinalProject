import type { ReactNode } from "react";
import { Mascot } from "@/components/mascot";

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
      <Mascot pose="idle" className="mb-3 w-[92px]" />
      <p className="text-[16px] font-medium text-[var(--muted)]">{title}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
