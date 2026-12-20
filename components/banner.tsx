import type { ReactNode } from "react";
import { AlertIcon } from "@/components/icons";

type BannerTone = "warning" | "neutral" | "error";

interface BannerProps {
  tone?: BannerTone;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BannerTone, string> = {
  warning:
    "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)]",
  neutral:
    "border-[var(--line-bright)] bg-[var(--surface)] text-[var(--muted)]",
  error:
    "border-[rgba(201,162,157,0.3)] bg-[var(--bad-bg)] text-[var(--bad)]",
};

export function Banner({
  tone = "warning",
  children,
  action,
  className = "",
}: BannerProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-center gap-2.5 rounded-[var(--r-control)] border px-3.5 py-2.5 text-[14px] leading-[1.45] ${TONE_CLASSES[tone]} ${className}`}
    >
      <AlertIcon className="h-[18px] w-[18px] shrink-0 opacity-90" />
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
