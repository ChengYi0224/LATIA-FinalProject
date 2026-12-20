"use client";

import Link from "next/link";
import { BackIcon } from "@/components/icons";

interface BackButtonProps {
  href?: string;
  onClick?: () => void;
  ariaLabel?: string;
}

export function BackButton({
  href,
  onClick,
  ariaLabel = "上一頁",
}: BackButtonProps) {
  const className =
    "-ml-2 inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--muted)] transition-all duration-150 hover:bg-[var(--control)] hover:text-[var(--text)] active:scale-90";

  if (href && !onClick) {
    return (
      <Link
        href={href}
        transitionTypes={["nav-back"]}
        aria-label={ariaLabel}
        className={className}
      >
        <BackIcon />
      </Link>
    );
  }

  return (
    <button type="button" onClick={onClick} aria-label={ariaLabel} className={className}>
      <BackIcon />
    </button>
  );
}
